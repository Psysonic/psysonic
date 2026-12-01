import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HUB_ARGS_BUDGET,
  chunkIds,
  chunkPositions,
  MAX_IDS_PER_ADD,
  MAX_IDS_PER_COMMAND,
  createAddCollector,
  pickQueueRefs,
  positionsStillMatch,
  readPositions,
  toRuns,
  fromRuns,
} from './hubQueueEdits';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `track-id-${String(i).padStart(6, '0')}`);
const refs = (...trackIds: string[]) => trackIds.map(trackId => ({ serverId: 'srv', trackId }));

describe('chunkIds', () => {
  it('keeps a short list in one part', () => {
    expect(chunkIds(['a', 'b'], { mode: 'end' })).toEqual([['a', 'b']]);
  });

  it('splits a long list so every part fits the hub and nothing is lost', () => {
    const all = ids(500);
    const base = { batch: 'b-1', part: 999, parts: 999, mode: 'end', at: 0 };
    const parts = chunkIds(all, base);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flat()).toEqual(all);
    for (const part of parts) expect(JSON.stringify({ ...base, ids: part }).length).toBeLessThanOrEqual(HUB_ARGS_BUDGET);
  });
});

describe('chunkPositions', () => {
  it('splits many positions into parts that fit', () => {
    const positions = ids(300).map((id, i) => ({ i, id }));
    const parts = chunkPositions(positions);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flatMap(p => p.id)).toEqual(positions.map(p => p.id));
    for (const part of parts) expect(JSON.stringify(part).length).toBeLessThanOrEqual(HUB_ARGS_BUDGET);
  });
});

describe('readPositions', () => {
  it('rejects malformed arguments', () => {
    expect(readPositions(null)).toBeNull();
    expect(readPositions({ i: [0, 1], id: ['a'] })).toBeNull();
    expect(readPositions({ i: [-1], id: ['a'] })).toBeNull();
    expect(readPositions({ i: [0], id: [1] })).toBeNull();
    expect(readPositions({ i: [2], id: ['a'] })).toEqual({ i: [2], id: ['a'] });
  });
});

describe('pickQueueRefs', () => {
  it('takes the position when it still holds the track', () => {
    const items = refs('a', 'b', 'a');
    expect(pickQueueRefs(items, { i: [2], id: ['a'] })).toEqual([items[2]]);
  });

  it('finds a track that moved and skips one that is gone', () => {
    const items = refs('x', 'b', 'c');
    expect(pickQueueRefs(items, { i: [0, 1], id: ['c', 'gone'] })).toEqual([items[2]]);
  });

  it('never picks the same entry twice', () => {
    const items = refs('a', 'a');
    expect(pickQueueRefs(items, { i: [0, 0], id: ['a', 'a'] })).toEqual([items[0], items[1]]);
  });
});

describe('positionsStillMatch', () => {
  it('is false once a position holds another track', () => {
    const items = refs('a', 'b');
    expect(positionsStillMatch(items, { i: [0, 1], id: ['a', 'b'] })).toBe(true);
    expect(positionsStillMatch(items, { i: [0], id: ['b'] })).toBe(false);
  });
});

describe('createAddCollector', () => {
  afterEach(() => vi.useRealTimers());

  it('returns the add once all parts are in, in part order', () => {
    const c = createAddCollector();
    expect(c.take({ batch: 'b', part: 1, parts: 2, mode: 'at', at: 3, ids: ['c'] })).toBeNull();
    expect(c.take({ batch: 'b', part: 0, parts: 2, mode: 'at', at: 3, ids: ['a', 'b'] }))
      .toEqual({ mode: 'at', at: 3, ids: ['a', 'b', 'c'] });
  });

  it('ignores malformed parts', () => {
    const c = createAddCollector();
    expect(c.take({ batch: 'b', part: 0, parts: 1, mode: 'sideways', ids: ['a'] })).toBeNull();
    expect(c.take({ batch: 'b', part: 1, parts: 1, mode: 'end', ids: ['a'] })).toBeNull();
    expect(c.take({ batch: '', part: 0, parts: 1, mode: 'end', ids: ['a'] })).toBeNull();
  });

  it('drops an add whose remaining parts never come', () => {
    vi.useFakeTimers();
    const c = createAddCollector();
    c.take({ batch: 'b', part: 0, parts: 2, mode: 'end', ids: ['a'] });
    vi.advanceTimersByTime(20_000);
    // The late part starts a new, incomplete add instead of completing the old one.
    expect(c.take({ batch: 'b', part: 1, parts: 2, mode: 'end', ids: ['b'] })).toBeNull();
  });
});

describe('toRuns / fromRuns', () => {
  it('packs a large contiguous selection into a few runs and back', () => {
    const indices = [...Array.from({ length: 500 }, (_, i) => i + 10), 700, 702, 703];
    const runs = toRuns(indices);
    expect(runs).toEqual([[10, 500], [700, 1], [702, 2]]);
    expect(JSON.stringify({ r: runs, gap: 0 }).length).toBeLessThan(HUB_ARGS_BUDGET);
    expect(fromRuns(runs)).toEqual(indices);
  });

  it('rejects malformed runs', () => {
    expect(fromRuns(null)).toBeNull();
    expect(fromRuns([[1]])).toBeNull();
    expect(fromRuns([[-1, 2]])).toBeNull();
    expect(fromRuns([[0, 0]])).toBeNull();
    expect(fromRuns([[0, 10]], 5)).toBeNull();
  });
});

describe('limits on what a command may carry', () => {
  const part = (batch: string, ids: string[], parts = 2) => ({ batch, part: 0, parts, mode: 'end', ids });

  it('refuses an add part or a position list longer than any sender produces', () => {
    const tooMany = Array.from({ length: MAX_IDS_PER_COMMAND + 1 }, (_, i) => `t${i}`);
    expect(createAddCollector().take({ batch: 'b', part: 0, parts: 1, mode: 'end', ids: tooMany })).toBeNull();
    expect(readPositions({ i: tooMany.map((_, i) => i), id: tooMany })).toBeNull();

    const fits = tooMany.slice(0, MAX_IDS_PER_COMMAND);
    expect(createAddCollector().take({ batch: 'b', part: 0, parts: 1, mode: 'end', ids: fits })?.ids.length)
      .toBe(MAX_IDS_PER_COMMAND);
  });

  it('refuses ids that are empty or longer than any track id', () => {
    const add = (ids: unknown[]) => createAddCollector().take({ batch: 'b', part: 0, parts: 1, mode: 'end', ids });
    expect(add(['t1', 't2'])?.ids).toEqual(['t1', 't2']);
    expect(add(['x'.repeat(201)])).toBeNull();
    expect(add([''])).toBeNull();
    expect(readPositions({ i: [0], id: ['x'.repeat(201)] })).toBeNull();
  });

  it('never completes an add that grows beyond what a remote would send', () => {
    const collector = createAddCollector();
    const ids = Array.from({ length: MAX_IDS_PER_COMMAND }, (_, i) => `t${i}`);
    const parts = Math.ceil(MAX_IDS_PER_ADD / MAX_IDS_PER_COMMAND) + 1;
    for (let part = 0; part < parts; part++) {
      expect(collector.take({ batch: 'big', part, parts, mode: 'end', ids })).toBeNull();
    }
    collector.clear();

    // The same number of parts with few ids each is an ordinary add and completes.
    const small = createAddCollector();
    let done: ReturnType<typeof small.take> = null;
    for (let part = 0; part < parts; part++) {
      done = small.take({ batch: 'ok', part, parts, mode: 'end', ids: [`t${part}`] });
    }
    expect(done?.ids.length).toBe(parts);
  });

  it('keeps only a handful of unfinished adds at once', () => {
    vi.useFakeTimers();
    try {
      const collector = createAddCollector();
      for (let n = 0; n < 16; n++) collector.take(part(`batch-${n}`, ['a']));
      // The seventeenth unfinished add is not taken up at all, so its last part completes nothing.
      collector.take(part('batch-over', ['a']));
      expect(collector.take({ ...part('batch-over', ['b']), part: 1 })).toBeNull();
      // An add that was taken up still completes.
      expect(collector.take({ ...part('batch-0', ['b']), part: 1 })).toEqual({ mode: 'end', at: 0, ids: ['a', 'b'] });
      collector.clear();
    } finally {
      vi.useRealTimers();
    }
  });
});
