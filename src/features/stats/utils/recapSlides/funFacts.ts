/**
 * "Fun fact" comparisons for the listening-time slide. Each opening takes the
 * next one from a shuffled round (`nextFunFact`). Every label is a number-free sentence; the number
 * itself is shown above it, so no comparison needs per-language plural forms.
 */

export type FunFactDef =
  /** How often something of this length fits into the listening time. */
  | { id: string; kind: 'times'; durationSec: number }
  /** Something that happens at a steady rate while you listen. */
  | { id: string; kind: 'rate'; perSecond: number }
  /** Distance covered at a steady speed. */
  | { id: string; kind: 'distance'; kmPerHour: number };

const MIN = 60;
const HOUR = 60 * MIN;

/**
 * Reference values (checked 04.12.2026): marathon = men's world record 1:59:30
 * (London 2026), Lord of the Rings = extended editions, Friends = 236 × 22 min,
 * births = UN WPP 2024 (~132 million a year).
 */
export const FUN_FACTS: readonly FunFactDef[] = [
  { id: 'Terminator2', kind: 'times', durationSec: 137 * MIN },
  { id: 'LordOfTheRings', kind: 'times', durationSec: 726 * MIN },
  { id: 'FootballMatches', kind: 'times', durationSec: 90 * MIN },
  { id: 'VinylSides', kind: 'times', durationSec: 22 * MIN },
  { id: 'FlightsToNewYork', kind: 'times', durationSec: 8.5 * HOUR },
  { id: 'MoonTrips', kind: 'times', durationSec: 76 * HOUR },
  { id: 'IssOrbits', kind: 'times', durationSec: 93 * MIN },
  { id: 'Heartbeats', kind: 'rate', perSecond: 70 / MIN },
  { id: 'Walking', kind: 'distance', kmPerHour: 5 },
  { id: 'Births', kind: 'rate', perSecond: 4.2 },
  { id: 'HarryPotter', kind: 'times', durationSec: 1179 * MIN },
  { id: 'StarWars', kind: 'times', durationSec: 1226 * MIN },
  { id: 'GameOfThrones', kind: 'times', durationSec: 70 * HOUR },
  { id: 'Friends', kind: 'times', durationSec: 236 * 22 * MIN },
  { id: 'BohemianRhapsody', kind: 'times', durationSec: 5 * MIN + 55 },
  { id: 'WagnerRing', kind: 'times', durationSec: 15 * HOUR },
  { id: 'Marathons', kind: 'times', durationSec: 1 * HOUR + 59 * MIN + 30 },
  { id: 'NightsOfSleep', kind: 'times', durationSec: 8 * HOUR },
  { id: 'TrainBerlinMunich', kind: 'times', durationSec: 4 * HOUR },
  { id: 'Sunlight', kind: 'times', durationSec: 8 * MIN + 20 },
  { id: 'Blinks', kind: 'rate', perSecond: 15 / MIN },
  { id: 'SoftBoiledEggs', kind: 'times', durationSec: 6.5 * MIN },
];

/** Raw amount for one comparison; `times` is floored to whole repetitions. */
export function funFactAmount(fact: FunFactDef, listenedSec: number): number {
  const sec = Math.max(0, listenedSec);
  switch (fact.kind) {
    case 'times':
      return Math.floor(sec / fact.durationSec);
    case 'rate':
      return sec * fact.perSecond;
    case 'distance':
      return Math.floor((sec / HOUR) * fact.kmPerHour);
  }
}

/** Display value: "180×", "1.7M" (compact), "2,061 km". */
export function formatFunFactValue(fact: FunFactDef, amount: number, locale: string): string {
  switch (fact.kind) {
    case 'times':
      return `${Math.floor(amount).toLocaleString(locale)}×`;
    case 'rate':
      return amount >= 10_000
        ? new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(amount)
        : Math.round(amount).toLocaleString(locale);
    case 'distance':
      return `${Math.floor(amount).toLocaleString(locale)} km`;
  }
}

/** Comparisons that yield at least one whole unit for this listening time. */
export function eligibleFunFacts(listenedSec: number): FunFactDef[] {
  return FUN_FACTS.filter(f => funFactAmount(f, listenedSec) >= 1);
}

const QUEUE_KEY = 'psysonic_rewind_fun_fact_queue';

export interface FunFactQueueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Next comparison from a shuffled queue kept across openings: every eligible
 * comparison shows once before any repeats, and a fresh round never starts
 * with the one shown last.
 */
export function nextFunFact(
  listenedSec: number,
  store: FunFactQueueStore | null = typeof localStorage === 'undefined' ? null : localStorage,
  random: () => number = Math.random,
): FunFactDef | null {
  const pool = eligibleFunFacts(listenedSec);
  if (pool.length === 0) return null;
  const byId = new Map(pool.map(f => [f.id, f]));
  let saved: { queue: string[]; last: string | null } = { queue: [], last: null };
  try {
    const raw = store?.getItem(QUEUE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { queue?: unknown; last?: unknown };
      saved = {
        queue: Array.isArray(parsed.queue) ? parsed.queue.filter((id): id is string => typeof id === 'string') : [],
        last: typeof parsed.last === 'string' ? parsed.last : null,
      };
    }
  } catch {
    // Corrupt or blocked storage: start a new round.
  }
  let queue = saved.queue.filter(id => byId.has(id));
  if (queue.length === 0) {
    queue = shuffle(pool.map(f => f.id), random);
    if (queue.length > 1 && queue[0] === saved.last) queue.push(queue.shift() as string);
  }
  const [id, ...rest] = queue;
  try {
    store?.setItem(QUEUE_KEY, JSON.stringify({ queue: rest, last: id }));
  } catch {
    // Storage full or blocked: the pick still works, only the round is not kept.
  }
  return byId.get(id) ?? null;
}
