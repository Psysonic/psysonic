// Retry queue for plays a destination still has to receive.
//
// Shared by the Music Network scrobble queue and the media-server play queue.
// What an entry holds, where it goes and how a failure is judged belongs to the
// caller; ceilings, backoff, pacing and persistence order live here once.

export interface OwedEntry {
  /** Delivery attempts so far; drives the backoff. */
  attempts: number;
  /** Epoch ms before which no retry is made. */
  nextAttemptAt: number;
}

export interface OwedQueueSpec<E extends OwedEntry> {
  /** Epoch ms of the play itself; expiry and eviction key off it. */
  playedAt(entry: E): number;
  /** Stable key of the destination; one refusal pauses all of its entries. */
  targetKey(entry: E): string;
  /** Identity of an owed play: one destination, one moment of listening. */
  identityOf(entry: E): string;
  maxAgeMs: number;
  maxEntries: number;
  /**
   * Deliver strictly in order per destination: a failed entry keeps its place and
   * everything behind it for that destination waits. Without it a failed entry
   * moves to the back, so one undeliverable play cannot block the rest.
   */
  keepOrder?: boolean;
}

const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 60 * 60_000;

/** Doubling backoff, capped — 1, 2, 4 … 60 minutes. */
export function backoffFor(attempts: number): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1), BACKOFF_MAX_MS);
}

/**
 * Applies the two ceilings that keep a queue finite: expiry, then the entry cap
 * with the oldest play evicted first.
 */
export function boundedOwed<E extends OwedEntry>(
  queue: readonly E[],
  spec: OwedQueueSpec<E>,
  now: number,
): E[] {
  const live = queue.filter(e => now - spec.playedAt(e) <= spec.maxAgeMs);
  if (live.length <= spec.maxEntries) return live;
  return [...live]
    .sort((a, b) => spec.playedAt(a) - spec.playedAt(b))
    .slice(live.length - spec.maxEntries);
}

/** `settled` — delivered or never deliverable; `retry` — keep it, optionally changed. */
export type OwedAttempt<E> = { settled: true } | { settled: false; entry: E };

/**
 * What to do with an entry right now. `hold` keeps it without counting an
 * attempt, `drop` discards it, a function delivers it.
 */
export type OwedPlan<E> = 'hold' | 'drop' | (() => Promise<OwedAttempt<E>>);

/**
 * Attempts every entry that is due, sequentially — a queue that built up over an
 * offline stretch must not turn into a burst of parallel requests at one
 * destination. Returns the queue as it should be persisted.
 *
 * `onProgress` fires only when what has to survive a crash changed, not for
 * skipped entries: each call is a storage write.
 */
export async function flushOwed<E extends OwedEntry>(
  queue: readonly E[],
  spec: OwedQueueSpec<E>,
  plan: (entry: E) => OwedPlan<E>,
  clock: () => number = Date.now,
  onProgress?: (remaining: E[]) => void,
): Promise<E[]> {
  const settled: E[] = [];
  const pending = [...queue];
  const deferred: E[] = [];
  const report = () => onProgress?.([...settled, ...pending, ...deferred]);
  // Destinations that already refused during this pass. Whatever the cause, it
  // applies to every entry for that destination, so trying the rest would only
  // add failed requests across the backlog.
  const paused = new Set<string>();

  for (const entry of queue) {
    pending.shift();
    // Re-read per entry: a backlog against a slow destination can span many
    // minutes, and one timestamp taken up front would make every retry due at once.
    const now = clock();

    if (now - spec.playedAt(entry) > spec.maxAgeMs) {
      report();
      continue;
    }

    const key = spec.targetKey(entry);
    if (paused.has(key)) {
      settled.push(entry);
      continue;
    }

    const next = plan(entry);
    if (next === 'drop') {
      report();
      continue;
    }
    if (next === 'hold' || entry.nextAttemptAt > now) {
      settled.push(entry);
      if (spec.keepOrder) paused.add(key);
      continue;
    }

    const attempt = await next();
    if (attempt.settled) {
      report();
      continue;
    }
    paused.add(key);
    // No attempt ceiling: an offline machine produces the same failures, so
    // counting them would delete plays after a day offline. Expiry bounds the
    // lifetime and the pause bounds the request rate to one per destination.
    const attempts = entry.attempts + 1;
    (spec.keepOrder ? settled : deferred).push({
      ...attempt.entry,
      attempts,
      nextAttemptAt: clock() + backoffFor(attempts),
    });
    report();
  }
  return [...settled, ...deferred];
}

/** Where a queue is kept between runs. */
export interface OwedQueueStorage<E> {
  read(): readonly E[];
  write(queue: E[]): void;
}

/**
 * Storage-bound flush: reads, delivers, persists.
 *
 * Persists after a delivery rather than once at the end. Delivery can span many
 * minutes, and a quit mid-loop would otherwise leave every already-sent play in
 * the queue, to be sent a second time on the next launch. Each write is merged
 * against a fresh read, because the live path keeps enqueueing throughout.
 */
export async function flushOwedStorage<E extends OwedEntry>(
  storage: OwedQueueStorage<E>,
  spec: OwedQueueSpec<E>,
  plan: (entry: E) => OwedPlan<E>,
  clock: () => number = Date.now,
): Promise<void> {
  const before = storage.read();
  if (before.length === 0) return;
  const seen = new Set(before.map(spec.identityOf));

  const persist = (remaining: readonly E[]) => {
    const live = storage.read();
    const arrivedDuringFlush = live.filter(e => !seen.has(spec.identityOf(e)));
    const merged = boundedOwed([...remaining, ...arrivedDuringFlush], spec, clock());
    const unchanged =
      merged.length === live.length && merged.every((e, i) => e === live[i]);
    if (!unchanged) storage.write(merged);
  };

  persist(await flushOwed(before, spec, plan, clock, persist));
}
