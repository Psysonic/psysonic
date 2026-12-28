// Plays the media server missed: kept, then submitted with their original time.
//
// The retry mechanics are shared with the Music Network scrobble queue
// (`lib/util/owedQueue`). What differs is the double-count guard: media servers
// count every submission, so one that went unanswered is checked before it is
// repeated.

import {
  checkPlayCounted,
  refreshPlayStats,
  submitPlay,
  type PlaySubmission,
} from '@/lib/api/subsonicScrobble';
import type { TrackPlayStats } from '@/lib/media/trackPlayStats';
import { onActiveServerBecameReachable } from '@/lib/network/activeServerReachability';
import { shouldAttemptSubsonicForServer } from '@/lib/network/subsonicNetworkGuard';
import { canonicalNavidromeId } from '@/lib/server/navidromeCanonicalId';
import { navidromeCanonicalCheckpointStatus } from '@/lib/server/navidromeCanonicalCheckpointStatus';
import { serverIndexKeyForProfile } from '@/lib/server/serverIndexKey';
import { findServerByIdOrIndexKey } from '@/lib/server/serverLookup';
import {
  backoffFor,
  boundedOwed,
  flushOwedStorage,
  type OwedAttempt,
  type OwedPlan,
} from '@/lib/util/owedQueue';
import { useAuthStore } from '@/store/authStore';
import { isServerPlayExcluded } from '@/store/scrobbleExclusionStore';
import {
  OWED_SERVER_PLAYS_SPEC,
  useOwedServerPlaysStore,
  type OwedServerPlay,
} from '@/features/playback/store/owedServerPlaysStore';

/** A queue without due entries costs a comparison per tick and no request. */
const FLUSH_INTERVAL_MS = 60_000;

/** After this many errors of its own, the server is not going to take the play. */
const MAX_REFUSALS = 5;

const { identityOf } = OWED_SERVER_PLAYS_SPEC;

const stored = () => useOwedServerPlaysStore.getState().plays;
const store = (plays: OwedServerPlay[]) => useOwedServerPlaysStore.setState({ plays });

/** Plays whose first submission is still running; their outcome is settled there. */
const live = new Set<string>();

/**
 * The queue as a flush sees it. Live submissions stay out of it: a flush that
 * carried them along would write back what the live path has settled meanwhile.
 */
const flushStorage = {
  read: () => stored().filter(p => !live.has(identityOf(p))),
  write: (plays: OwedServerPlay[]) => store(
    [...plays, ...stored().filter(p => live.has(identityOf(p)))]
      .sort((a, b) => a.playedAt - b.playedAt),
  ),
};

function updateStored(
  identity: string,
  change: (play: OwedServerPlay) => OwedServerPlay | null,
): void {
  store(stored().flatMap(p => (identityOf(p) === identity ? change(p) ?? [] : p)));
}

type Credit = OwedServerPlay['credit'];

function add(
  serverId: string, trackId: string, playedAt: number, uncertain: boolean, credit: Credit,
): string | null {
  const server = findServerByIdOrIndexKey(serverId);
  if (!server) return null;
  const now = Date.now();
  const play: OwedServerPlay = {
    serverId: server.id,
    username: server.username,
    trackId,
    ...(credit ? { credit } : {}),
    playedAt,
    uncertain,
    refusals: 0,
    attempts: 0,
    // An unanswered submission may still be on its way; give it time to land
    // before asking whether it did.
    nextAttemptAt: uncertain ? now + backoffFor(1) : now,
  };
  const identity = identityOf(play);
  if (!stored().some(p => identityOf(p) === identity)) {
    store(boundedOwed([...stored(), play], OWED_SERVER_PLAYS_SPEC, now));
  }
  return identity;
}

/** Keep a play for later. Ignored for a server that is not configured any more. */
export function oweServerPlay(serverId: string, trackId: string, playedAt: number, credit?: Credit): void {
  add(serverId, trackId, playedAt, false, credit);
}

/**
 * Keep a play while it is first being submitted, so closing the app before the
 * answer arrives does not lose it. Call the returned function with the outcome.
 */
export function beginLiveServerPlay(
  serverId: string,
  trackId: string,
  playedAt: number,
  credit?: Credit,
): (submission: PlaySubmission) => void {
  const identity = add(serverId, trackId, playedAt, true, credit);
  if (!identity) return () => {};
  live.add(identity);
  return submission => {
    live.delete(identity);
    const now = Date.now();
    updateStored(identity, play => {
      if (submission === 'delivered' || submission === 'gone') return null;
      if (submission === 'uncertain') {
        return { ...play, attempts: 1, nextAttemptAt: now + backoffFor(1) };
      }
      return { ...play, uncertain: false, nextAttemptAt: now };
    });
  };
}

/**
 * Whether an earlier play of this track is still waiting. A newer one then has to
 * queue up behind it, or it would hide whether the earlier one was counted.
 */
export function hasOwedServerPlay(serverId: string, trackId: string): boolean {
  const id = findServerByIdOrIndexKey(serverId)?.id;
  return stored().some(p => p.serverId === id && p.trackId === trackId);
}

type OnDelivered = (play: OwedServerPlay, stats: TrackPlayStats) => void;

async function attempt(
  play: OwedServerPlay,
  trackId: string,
  onDelivered?: OnDelivered,
): Promise<OwedAttempt<OwedServerPlay>> {
  const { serverId, playedAt } = play;

  if (play.uncertain) {
    const check = await checkPlayCounted(serverId, trackId, playedAt);
    if (check === 'unknown') return { settled: false, entry: play };
    if (check !== 'missing') return { settled: true };
  } else {
    // Written before the request: quitting between the server's count and the
    // answer must not leave an entry that looks unsent.
    updateStored(identityOf(play), p => ({ ...p, uncertain: true }));
  }

  const submission = await submitPlay(serverId, trackId, playedAt);
  switch (submission) {
    case 'delivered': {
      const stats = await refreshPlayStats(serverId, trackId);
      if (stats) onDelivered?.(play, stats);
      return { settled: true };
    }
    case 'gone':
      return { settled: true };
    case 'refused': {
      const refusals = play.refusals + 1;
      if (refusals >= MAX_REFUSALS) return { settled: true };
      return { settled: false, entry: { ...play, uncertain: false, refusals } };
    }
    case 'undelivered':
      return { settled: false, entry: { ...play, uncertain: false } };
    case 'uncertain':
      return { settled: false, entry: { ...play, uncertain: true } };
  }
}

function plan(play: OwedServerPlay, onDelivered?: OnDelivered): OwedPlan<OwedServerPlay> {
  const { servers } = useAuthStore.getState();
  const server = servers.find(s => s.id === play.serverId);
  // Removed, or now signed in as someone else: nobody to deliver this play for.
  if (!server || server.username !== play.username) return 'drop';
  if (isServerPlayExcluded(play.credit)) return 'drop';
  if (!shouldAttemptSubsonicForServer(server.id)) return 'hold';
  // An older play is still being submitted: nothing for this account may overtake it.
  const ahead = stored().some(p => live.has(identityOf(p))
    && p.playedAt <= play.playedAt
    && OWED_SERVER_PLAYS_SPEC.targetKey(p) === OWED_SERVER_PLAYS_SPEC.targetKey(play));
  if (ahead) return 'hold';
  // The server may have moved to canonical ids since the play was queued.
  const trackId = navidromeCanonicalCheckpointStatus(serverIndexKeyForProfile(server)) === 'ready'
    ? canonicalNavidromeId(play.trackId)
    : play.trackId;
  return () => attempt(play, trackId, onDelivered);
}

let running: Promise<void> | null = null;

/**
 * Submits every owed play that is due. Safe to call often; concurrent calls share
 * one run, since a second one would submit what the first is still delivering.
 */
export function flushOwedServerPlays(onDelivered?: OnDelivered): Promise<void> {
  running ??= flushOwedStorage(flushStorage, OWED_SERVER_PLAYS_SPEC, play => plan(play, onDelivered))
    .finally(() => { running = null; });
  return running;
}

/** The server is back, so the waiting time its absence earned no longer applies. */
function makeActiveServerPlaysDue(): void {
  const { activeServerId } = useAuthStore.getState();
  const now = Date.now();
  const plays = stored();
  // An unanswered submission keeps a short wait: it may only just have gone out.
  const dueAt = (play: OwedServerPlay) => Math.min(
    play.nextAttemptAt,
    play.uncertain ? now + backoffFor(1) : now,
  );
  if (!plays.some(p => p.serverId === activeServerId && dueAt(p) !== p.nextAttemptAt)) return;
  store(plays.map(p => (
    p.serverId === activeServerId ? { ...p, nextAttemptAt: dueAt(p) } : p
  )));
}

/**
 * Submit owed plays at start, when the connection returns and periodically.
 * Main window only: a second window would submit the same persisted queue again.
 */
export function setupOwedServerPlays(onDelivered?: OnDelivered): () => void {
  const flush = () => { void flushOwedServerPlays(onDelivered).catch(() => {}); };
  const stopReachable = onActiveServerBecameReachable(() => {
    // A run that started while the server was away writes its own waiting times
    // when it ends, so it has to finish first.
    void (running ?? Promise.resolve()).catch(() => {}).then(() => {
      makeActiveServerPlaysDue();
      flush();
    });
  });
  window.addEventListener('online', flush);
  const timer = window.setInterval(flush, FLUSH_INTERVAL_MS);
  flush();
  return () => {
    stopReachable();
    window.removeEventListener('online', flush);
    window.clearInterval(timer);
  };
}

/** Test-only: what a restart of the app forgets. */
export function _forgetLiveSubmissionsForTest(): void {
  live.clear();
  running = null;
}
