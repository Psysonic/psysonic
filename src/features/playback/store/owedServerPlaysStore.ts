import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { boundedOwed, type OwedEntry, type OwedQueueSpec } from '@/lib/util/owedQueue';
import { createSafeJSONStorage } from '@/lib/util/safeStorage';

/** One play a media server still has to receive. */
export interface OwedServerPlay extends OwedEntry {
  /** Saved server profile. */
  serverId: string;
  /** The account that listened; a profile switched to another user must not inherit it. */
  username: string;
  trackId: string;
  /** Who played, to honour an artist excluded meanwhile. Missing in entries of older versions. */
  credit?: { artist: string; artists?: string[] };
  /** Epoch ms the play started, submitted as the play's own time. */
  playedAt: number;
  /** A submission went out without an answer, so the server may have counted it. */
  uncertain: boolean;
  /** How often the server answered with an error of its own. */
  refusals: number;
}

const targetKey = (play: OwedServerPlay) => JSON.stringify([play.serverId, play.username]);

/**
 * Strictly in order: whether an unanswered play was counted is read off the
 * track's last-played time, which a later play of the same track overwrites.
 *
 * Media servers accept old plays, so the age limit only keeps forgotten entries
 * from living forever. It covers a long trip offline.
 */
export const OWED_SERVER_PLAYS_SPEC: OwedQueueSpec<OwedServerPlay> = {
  playedAt: play => play.playedAt,
  targetKey,
  identityOf: play => JSON.stringify([play.serverId, play.username, play.trackId, play.playedAt]),
  maxAgeMs: 90 * 24 * 60 * 60 * 1000,
  maxEntries: 1000,
  keepOrder: true,
};

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function isCredit(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object') return false;
  const { artist, artists } = value as Record<string, unknown>;
  return typeof artist === 'string'
    && (artists === undefined || (Array.isArray(artists) && artists.every(a => typeof a === 'string')));
}

/** Drops malformed entries: one bad entry would otherwise stop every flush. */
export function sanitizeOwedServerPlays(raw: unknown, now: number = Date.now()): OwedServerPlay[] {
  if (!Array.isArray(raw)) return [];
  const kept = raw.filter((value): value is OwedServerPlay => {
    if (!value || typeof value !== 'object') return false;
    const play = value as Record<string, unknown>;
    return typeof play.serverId === 'string' && play.serverId !== ''
      && typeof play.username === 'string'
      && typeof play.trackId === 'string' && play.trackId !== ''
      && isCredit(play.credit)
      && typeof play.uncertain === 'boolean'
      && isNumber(play.playedAt)
      && isNumber(play.attempts)
      && isNumber(play.nextAttemptAt)
      && isNumber(play.refusals);
  });
  return boundedOwed(kept, OWED_SERVER_PLAYS_SPEC, now);
}

interface OwedServerPlaysState {
  plays: OwedServerPlay[];
}

/**
 * Persisted, because a play cannot be repeated the way a star click can: the
 * listener never sees the failure. Written on its own key so a backlog does not
 * rewrite the whole auth blob per delivery.
 */
export const useOwedServerPlaysStore = create<OwedServerPlaysState>()(
  persist(
    (): OwedServerPlaysState => ({ plays: [] }),
    {
      name: 'psysonic_owed_server_plays',
      version: 1,
      storage: createSafeJSONStorage<OwedServerPlaysState>(),
      merge: (persisted, current) => ({
        ...current,
        plays: sanitizeOwedServerPlays((persisted as { plays?: unknown } | undefined)?.plays),
      }),
    },
  ),
);

/** Test-only reset. */
export function _resetOwedServerPlaysForTest(): void {
  useOwedServerPlaysStore.setState({ plays: [] });
}
