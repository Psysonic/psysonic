// Owed-scrobble queue.
//
// A play that fails on a recoverable error is kept and retried. Unlike the star
// override in `pendingStarSync`, which this is modelled on, the queue is
// persisted: a star click can be repeated by the user, a play cannot — the user
// never sees the failure and cannot listen to the track again to produce it.
//
// Entries are keyed on the *destination* (preset + host + user), not the account
// id, so they survive the disconnect-and-reconnect that repairs a rejected
// session. One entry per (play, destination) pair: a play that reached two of
// three destinations only retries the third.
//
// The retry mechanics live in `lib/util/owedQueue`; this module decides which
// account an entry belongs to and how a delivery is judged.

import type { MusicNetworkStore } from './store';
import {
  isSameScrobbleTarget,
  scrobbleTargetRef,
  type PersistedAccount,
  type QueuedScrobble,
  type ScrobbleTargetRef,
} from '../core/accounts';
import type { ScrobbleEvent } from '../core/types';
import { deliver, type OrchestratorDeps } from './ScrobbleOrchestrator';
import {
  backoffFor,
  boundedOwed,
  flushOwed,
  flushOwedStorage,
  type OwedPlan,
  type OwedQueueSpec,
} from '@/lib/util/owedQueue';

export { backoffFor };

/**
 * Last.fm rejects scrobbles older than 14 days and other providers are no more
 * generous, so an older entry is undeliverable rather than merely late.
 */
export const SCROBBLE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/** Ceiling on stored entries; the oldest play is dropped first. */
export const SCROBBLE_QUEUE_MAX = 500;

/**
 * Stable key for a destination. JSON rather than a separator character: account
 * ids, hosts and usernames are user data, and any literal separator could occur
 * inside them — a NUL byte would additionally make this file binary to git.
 */
function targetKey(target: ScrobbleTargetRef): string {
  return JSON.stringify([target.presetId, target.baseUrl, target.username]);
}

/** Identity of an owed play: one destination, one moment of listening. */
function identityOf(entry: QueuedScrobble): string {
  return JSON.stringify([
    entry.target.presetId,
    entry.target.baseUrl,
    entry.target.username,
    entry.event.timestamp,
  ]);
}

/** Same play, same destination — a wire that timed out twice owes one scrobble. */
function isSameEntry(a: QueuedScrobble, account: PersistedAccount, event: ScrobbleEvent): boolean {
  return isSameScrobbleTarget(a.target, scrobbleTargetRef(account))
    && a.event.timestamp === event.timestamp;
}

const SPEC: OwedQueueSpec<QueuedScrobble> = {
  playedAt: entry => entry.event.timestamp,
  targetKey: entry => targetKey(entry.target),
  identityOf,
  maxAgeMs: SCROBBLE_MAX_AGE_MS,
  maxEntries: SCROBBLE_QUEUE_MAX,
};

/**
 * Expiry and entry cap. Every write goes through here, including the rehydration
 * sanitizer, or a stored queue could come back oversized or full of plays no
 * provider would still accept.
 */
export function bounded(queue: readonly QueuedScrobble[], now: number): QueuedScrobble[] {
  return boundedOwed(queue, SPEC, now);
}

/**
 * Adds one owed play. Pure over the current queue so it can be unit-tested and so
 * the caller decides when to persist.
 */
export function withEnqueued(
  queue: QueuedScrobble[],
  account: PersistedAccount,
  event: ScrobbleEvent,
  now: number = Date.now(),
): QueuedScrobble[] {
  // Same array back on a no-op, so callers can skip a persist write: a wire
  // failing repeatedly on one play must not rewrite the auth blob each time.
  if (queue.some(e => isSameEntry(e, account, event))) return queue;
  return bounded(
    [
      ...queue,
      {
        target: scrobbleTargetRef(account),
        event,
        attempts: 1,
        nextAttemptAt: now + backoffFor(1),
      },
    ],
    now,
  );
}

export interface FlushDeps extends OrchestratorDeps {
  /**
   * Destinations eligible for a scrobble right now — the same filter the live
   * path applies. An entry matching none of them is left alone rather than
   * dropped: the account may be mid-reconnect, and expiry is what bounds the
   * wait. (The master toggle is handled one level up.)
   *
   * A function, not an array: delivery mutates accounts (the session-error flag),
   * and a snapshot taken before the loop would still report the old value for
   * every remaining entry.
   */
  targets(): readonly PersistedAccount[];
  /** Plays the user has excluded meanwhile; they are dropped, whether or not they are due. */
  isExcluded?(event: ScrobbleEvent): boolean;
}

function planDelivery(entry: QueuedScrobble, deps: FlushDeps): OwedPlan<QueuedScrobble> {
  if (deps.isExcluded?.(entry.event)) return 'drop';
  // A destination can hold more than one account: self-hosted presets stay in
  // the add-list after connecting, and with no reconnect button a user facing
  // "Reconnect needed" plausibly just connects the same host again. Connect
  // appends, so the stale flagged account comes first — prefer a healthy one,
  // or the backlog would wait behind a dead account until it expired.
  const matches = deps
    .targets()
    .filter(a => isSameScrobbleTarget(scrobbleTargetRef(a), entry.target));
  const account = matches.find(a => !a.sessionError) ?? matches[0];
  // No eligible destination right now: disconnected, switched off, or being
  // reconnected. Keep the play — that is the whole point of keying on the
  // destination instead of the account id — and let expiry bound the wait.
  // A rejected session is held too: every entry would fail identically, and the
  // reconnect can take the user days.
  if (!account || account.sessionError) return 'hold';
  return async () => {
    const outcome = await deliver(account, 'scrobble', entry.event, deps);
    return outcome === 'retry' ? { settled: false, entry } : { settled: true };
  };
}

/** Attempts every entry that is due and returns the queue as it should be persisted. */
export function flushQueue(
  queue: readonly QueuedScrobble[],
  deps: FlushDeps,
  clock: () => number = Date.now,
  onProgress?: (remaining: QueuedScrobble[]) => void,
): Promise<QueuedScrobble[]> {
  return flushOwed(queue, SPEC, entry => planDelivery(entry, deps), clock, onProgress);
}

/** Store-bound wrapper: reads, delivers, persists after every delivery. */
export function flushScrobbleQueue(
  store: MusicNetworkStore,
  deps: FlushDeps,
  clock: () => number = Date.now,
): Promise<void> {
  return flushOwedStorage(
    {
      read: () => store.getState().scrobbleQueue,
      write: queue => store.setScrobbleQueue(queue),
    },
    SPEC,
    entry => planDelivery(entry, deps),
    clock,
  );
}
