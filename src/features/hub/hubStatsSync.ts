import {
  libraryGetPlaySessionOutbox,
  libraryGetPlaySessionOutboxBounds,
  type PlaySessionOutboxRow,
} from '@/lib/api/library';
import { useAuthStore } from '@/store/authStore';
import { isScrobbleExcluded } from '@/store/scrobbleExclusionStore';
import { toHubHttpUrl } from './hubAddress';
import { type HubStatsReply, hubStatsSend, hubStatsStatus, type HubStatsTarget } from './hubStatsApi';
import { type HubStatsProgress, useHubStatsStore } from './hubStatsStore';
import { useHubStore } from './hubStore';

/**
 * Sends this device's listens to the hub's shared statistics. Every listen is stored locally first; the local
 * table is also the queue, and `progress` remembers how far it was sent. Sending something twice is harmless,
 * the hub keeps each listen once.
 */

const BATCH = 200;
const RETRY_FIRST_MS = 30_000;
const RETRY_MAX_MS = 15 * 60_000;

const store = useHubStatsStore;

/** The hub to send to, or null while the hub integration is off or incomplete. */
function currentTarget(): (HubStatsTarget & { address: string }) | null {
  const { enabled, url, token } = useHubStore.getState();
  const address = toHubHttpUrl(url, '/');
  return enabled && token.trim() && address ? { url, token, address } : null;
}

const wanted = () => store.getState().enabled && useAuthStore.getState().scrobblingMasterEnabled;

const sameTarget = (a: HubStatsTarget) => {
  const now = currentTarget();
  return !!now && now.url === a.url && now.token === a.token;
};

const freshProgress = (address: string, epoch: string): HubStatsProgress => ({
  address, epoch, doneId: 0, doneStartedAt: 0, leftOut: [],
});

/**
 * Brings `progress` in line with the hub that answered. Another hub: start over, and ask again before anything goes
 * there. The same hub with a new or restored database: send again what the user already agreed to.
 */
function adoptHub(address: string, epoch: string) {
  const { progress } = store.getState();
  if (progress?.epoch === epoch) {
    if (progress.address !== address) store.setState({ progress: { ...progress, address } });
  } else if (progress?.address === address) {
    store.setState({ progress: { ...freshProgress(address, epoch), leftOut: progress.leftOut } });
  } else {
    store.setState({ progress: freshProgress(address, epoch), active: false, question: null });
  }
}

/**
 * What waits behind `progress`. When the library database was built anew or restored from a backup, its ids were
 * given out again; the place is then found by time.
 */
async function outboxBounds() {
  const progress = store.getState().progress!;
  const bounds = await libraryGetPlaySessionOutboxBounds(progress.doneId, progress.doneStartedAt);
  if (bounds.idAtStart >= progress.doneId) return bounds;
  store.setState({ progress: { ...progress, doneId: bounds.idAtStart } });
  return libraryGetPlaySessionOutboxBounds(bounds.idAtStart, progress.doneStartedAt);
}

/** Notes what a refused or failed request means. True = try again later. */
function noteFailure(reply: HubStatsReply): boolean {
  const problem = reply.kind === 'outdated' || reply.kind === 'noDataDir' ? reply.kind : null;
  store.setState({ problem });
  // A wrong token counts towards the hub's lockout: wait until the user corrects the settings.
  return reply.kind !== 'unauthorized';
}

const isExcluded = ({ artist, albumArtist, mainArtist }: PlaySessionOutboxRow) =>
  isScrobbleExcluded({ artist: artist || albumArtist || '', artists: mainArtist ? [mainArtist] : undefined });

type Outcome = 'done' | 'retry' | 'stop';

/** Sends batch by batch until nothing waits, the user switches it off, or the hub fails. */
async function sendAll(target: HubStatsTarget & { address: string }): Promise<Outcome> {
  while (wanted() && store.getState().active && sameTarget(target)) {
    const progress = store.getState().progress!;
    const rows = await libraryGetPlaySessionOutbox(progress.doneId, BATCH);
    if (!rows.length) return 'done';
    const agreed = rows.filter(r => !isExcluded(r)
      && !progress.leftOut.some(([after, until]) => r.startedAtMs > after && r.startedAtMs <= until));
    if (agreed.length) {
      const { deviceId, deviceName } = useHubStore.getState();
      const reply = await hubStatsSend(target, { id: deviceId, name: deviceName }, progress.epoch, agreed);
      if (reply.kind === 'epochChanged') {
        adoptHub(target.address, reply.epoch);
        continue;
      }
      if (reply.kind !== 'ok') return noteFailure(reply) ? 'retry' : 'stop';
    }
    const last = rows[rows.length - 1];
    const now = store.getState().progress!;
    store.setState({
      progress: { ...now, doneId: last.id, doneStartedAt: Math.max(now.doneStartedAt, last.startedAtMs) },
      waiting: 0,
      problem: null,
    });
  }
  return 'done';
}

async function runOnce(): Promise<Outcome> {
  if (!wanted()) {
    const { active, question } = store.getState();
    // Switched on again later, the listens in between need a yes of their own.
    if (active || question) store.setState({ active: false, question: null });
    store.setState({ waiting: 0, problem: null });
    return 'done';
  }
  const target = currentTarget();
  if (!target) return 'done';

  const { progress } = store.getState();
  if (!progress || progress.address !== target.address || !store.getState().active) {
    const reply = await hubStatsStatus(target);
    if (reply.kind !== 'ok') return noteFailure(reply) ? 'retry' : 'stop';
    if (!wanted() || !sameTarget(target)) return 'done';
    adoptHub(target.address, reply.epoch);
    store.setState({ problem: null });
  }

  const bounds = await outboxBounds();
  if (!store.getState().active) {
    if (store.getState().question) return 'done';
    if (bounds.waiting) {
      store.setState({
        question: { count: bounds.waiting, untilId: bounds.maxId, untilStartedAt: bounds.maxStartedAtMs },
      });
      return 'done';
    }
    store.setState({ active: true });
  }

  const outcome = await sendAll(target);
  if (outcome !== 'done') store.setState({ waiting: (await outboxBounds()).waiting });
  return outcome;
}

let running = false;
let again = false;
let stopped = true;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** Sends what is due. Calls while it runs are folded into one more run. */
export async function syncHubStats(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  running = true;
  clearTimeout(retryTimer);
  let outcome: Outcome;
  try {
    do {
      again = false;
      outcome = await runOnce().catch((): Outcome => 'retry');
    } while (again && outcome === 'done');
  } finally {
    running = false;
  }
  failures = outcome === 'retry' ? failures + 1 : 0;
  if (outcome === 'retry' && !stopped) {
    retryTimer = setTimeout(() => void syncHubStats(), Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (failures - 1)));
  }
}

/** Runs the sync whenever something it depends on changes. Returns the stop function. */
export function startHubStatsSync(onListenRecorded: (listener: () => void) => () => void): () => void {
  stopped = false;
  const run = () => void syncHubStats();
  const stops = [
    onListenRecorded(run),
    useHubStore.subscribe((s, before) => {
      const connected = s.status === 'connected' && before.status !== 'connected';
      if (connected || s.enabled !== before.enabled || s.url !== before.url || s.token !== before.token) run();
    }),
    useHubStatsStore.subscribe((s, before) => {
      if (s.enabled !== before.enabled || (before.question && !s.question)) run();
    }),
    useAuthStore.subscribe((s, before) => {
      if (s.scrobblingMasterEnabled !== before.scrobblingMasterEnabled) run();
    }),
  ];
  run();
  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    stops.forEach(stop => stop());
  };
}
