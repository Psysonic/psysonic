/**
 * The path a listener takes: play while the server is away, come back online.
 * The server is a fake that counts like Navidrome — every submission counts, the
 * last-played time is the newest submitted one. Only HTTP and the index are mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTrack } from '@/test/helpers/factories';
import { resetAllStores } from '@/test/helpers/storeReset';
import { SubsonicApiError } from '@/lib/api/subsonicApiError';

const apiForServer = vi.hoisted(() => vi.fn());
const patchTrack = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/subsonicClient', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/subsonicClient')>(),
  apiForServer,
}));
vi.mock('@/lib/library/patchOnUse', () => ({
  patchLibraryTrackOnUse: patchTrack,
  libraryPatchReachesIndex: () => true,
}));

import { submitTrackScrobble } from '@/features/playback/store/submitTrackScrobble';
import {
  _forgetLiveSubmissionsForTest,
  flushOwedServerPlays,
  setupOwedServerPlays,
} from '@/features/playback/store/owedServerPlays';
import {
  OWED_SERVER_PLAYS_SPEC,
  sanitizeOwedServerPlays,
  useOwedServerPlaysStore,
  type OwedServerPlay,
} from '@/features/playback/store/owedServerPlaysStore';
import { setActiveServerReachable } from '@/lib/network/activeServerReachability';
import { useAuthStore } from '@/store/authStore';
import { useScrobbleExclusionStore } from '@/store/scrobbleExclusionStore';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const STORAGE_KEY = 'psysonic_owed_server_plays';

type Fault = 'unreachable' | 'lostAnswer' | SubsonicApiError | null;

/** Plays each fake server counted, as `server/track@time`. */
let counted: string[] = [];
let fault: Record<string, Fault> = {};

const settle = () => vi.advanceTimersByTimeAsync(0);
const queued = () => useOwedServerPlaysStore.getState().plays;
const submissions = () => apiForServer.mock.calls.filter(([, endpoint]) => endpoint === 'scrobble.view');

function play(id: string, playedAt: number, serverId = 'a'): Promise<unknown> {
  submitTrackScrobble(makeTrack({ id, serverId }), serverId, playedAt);
  return settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetAllStores();
  _forgetLiveSubmissionsForTest();
  counted = [];
  fault = {};
  patchTrack.mockClear();
  apiForServer.mockReset();
  apiForServer.mockImplementation(async (
    serverId: string,
    endpoint: string,
    params: { id: string; time?: number },
  ) => {
    const current = fault[serverId];
    if (current === 'unreachable') throw new Error('Network Error');
    if (current instanceof Error) throw current;
    if (endpoint === 'scrobble.view') {
      counted.push(`${serverId}/${params.id}@${params.time}`);
      if (current === 'lostAnswer') throw new Error('timeout of 15000ms exceeded');
      return {};
    }
    const times = counted
      .filter(entry => entry.startsWith(`${serverId}/${params.id}@`))
      .map(entry => Number(entry.split('@')[1]));
    return {
      song: times.length === 0
        ? {}
        : { playCount: times.length, played: new Date(Math.max(...times)).toISOString() },
    };
  });
  useAuthStore.setState({
    servers: [
      { id: 'a', name: 'A', url: 'http://a.test', username: 'user', password: 'p' },
      { id: 'b', name: 'B', url: 'http://b.test', username: 'user', password: 'p' },
    ],
    activeServerId: 'a',
    isLoggedIn: true,
  });
  setActiveServerReachable(true);
});

afterEach(() => {
  setActiveServerReachable(null);
  vi.useRealTimers();
});

describe('plays the server missed', () => {
  it('reach it in order, with their original times, once the connection returns', async () => {
    setActiveServerReachable(false);
    const stop = setupOwedServerPlays();
    await play('t1', NOW - 30 * MINUTE);
    await play('t2', NOW - 20 * MINUTE);
    await play('t1', NOW - 10 * MINUTE);
    expect(submissions()).toEqual([]);

    setActiveServerReachable(true);
    await settle();

    expect(counted).toEqual([
      `a/t1@${NOW - 30 * MINUTE}`,
      `a/t2@${NOW - 20 * MINUTE}`,
      `a/t1@${NOW - 10 * MINUTE}`,
    ]);
    expect(queued()).toEqual([]);
    // The index ends up with the server's tally, as after a live play.
    expect(patchTrack).toHaveBeenLastCalledWith('a', 't1', { playCount: 2, playedAt: NOW - 10 * MINUTE });
    stop();
  });

  it('survive a restart', async () => {
    setActiveServerReachable(false);
    await play('t1', NOW - MINUTE);
    const saved = localStorage.getItem(STORAGE_KEY);

    useOwedServerPlaysStore.setState({ plays: [] });
    localStorage.setItem(STORAGE_KEY, saved!);
    await useOwedServerPlaysStore.persist.rehydrate();
    setActiveServerReachable(true);
    await flushOwedServerPlays();

    expect(counted).toEqual([`a/t1@${NOW - MINUTE}`]);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).state.plays).toEqual([]);
  });

  it('go to the server they were played from, and one being down does not hold up the other', async () => {
    fault = { a: 'unreachable', b: 'unreachable' };
    await play('t1', NOW - 2 * MINUTE, 'a');
    await play('t1', NOW - MINUTE, 'b');

    fault = { a: 'unreachable' };
    vi.setSystemTime(NOW + 5 * MINUTE);
    await flushOwedServerPlays();

    expect(counted).toEqual([`b/t1@${NOW - MINUTE}`]);
    expect(queued().map(p => p.serverId)).toEqual(['a']);
  });

  it('keep their order after a failed attempt', async () => {
    useOwedServerPlaysStore.setState({
      plays: [owed({ playedAt: NOW - 2 * MINUTE }), owed({ playedAt: NOW - MINUTE })],
    });
    fault = { a: 'unreachable' };
    await flushOwedServerPlays();
    expect(submissions()).toHaveLength(1);

    fault = {};
    // Not due yet: the newer play must not overtake the waiting one.
    await flushOwedServerPlays();
    expect(counted).toEqual([]);

    vi.setSystemTime(NOW + 2 * MINUTE);
    await flushOwedServerPlays();
    expect(counted).toEqual([`a/t1@${NOW - 2 * MINUTE}`, `a/t1@${NOW - MINUTE}`]);
  });

  it('are not attempted while the server is known to be away', async () => {
    setActiveServerReachable(false);
    await play('t1', NOW);
    await flushOwedServerPlays();

    expect(apiForServer).not.toHaveBeenCalled();
    expect(queued()[0].attempts).toBe(0);
  });

  it('do not wait out a long backoff once the server is back', async () => {
    const stop = setupOwedServerPlays();
    useOwedServerPlaysStore.setState({ plays: [owed({ attempts: 9, nextAttemptAt: NOW + 60 * MINUTE })] });
    setActiveServerReachable(false);
    setActiveServerReachable(true);
    await settle();
    expect(counted).toHaveLength(1);
    stop();
  });
});

describe('counting a play only once', () => {
  it('does not repeat a play that was counted although its answer got lost', async () => {
    fault = { a: 'lostAnswer' };
    await play('t1', NOW - MINUTE);
    expect(queued()[0].uncertain).toBe(true);

    fault = {};
    vi.setSystemTime(NOW + 2 * MINUTE);
    await flushOwedServerPlays();

    expect(counted).toEqual([`a/t1@${NOW - MINUTE}`]);
    expect(queued()).toEqual([]);
  });

  it('repeats an unanswered play the server never counted, despite an older play', async () => {
    counted = [`a/t1@${NOW - 60 * MINUTE}`];
    fault = { a: 'unreachable' };
    await play('t1', NOW - MINUTE);

    fault = {};
    vi.setSystemTime(NOW + 2 * MINUTE);
    await flushOwedServerPlays();

    expect(counted).toEqual([`a/t1@${NOW - 60 * MINUTE}`, `a/t1@${NOW - MINUTE}`]);
  });

  it('lets a new play of the same track queue up behind an unanswered one', async () => {
    fault = { a: 'unreachable' };
    await play('t1', NOW - 5 * MINUTE);
    fault = {};
    await play('t1', NOW);
    expect(counted).toEqual([]);

    vi.setSystemTime(NOW + 2 * MINUTE);
    await flushOwedServerPlays();

    expect(counted).toEqual([`a/t1@${NOW - 5 * MINUTE}`, `a/t1@${NOW}`]);
  });

  it('sends an offline play even if the track was played elsewhere since', async () => {
    counted = [`a/t1@${NOW}`];
    useOwedServerPlaysStore.setState({ plays: [owed({ playedAt: NOW - 5 * MINUTE })] });
    await flushOwedServerPlays();
    expect(counted).toHaveLength(2);
  });

  it('drops an unanswered play when a newer one hides whether it was counted', async () => {
    counted = [`a/t1@${NOW}`];
    useOwedServerPlaysStore.setState({
      plays: [owed({ playedAt: NOW - 5 * MINUTE, uncertain: true })],
    });
    await flushOwedServerPlays();
    expect(counted).toHaveLength(1);
    expect(queued()).toEqual([]);
  });

  it('keeps an unanswered play while the check itself fails', async () => {
    fault = { a: 'unreachable' };
    useOwedServerPlaysStore.setState({ plays: [owed({ uncertain: true })] });
    await flushOwedServerPlays();
    expect(submissions()).toEqual([]);
    expect(queued()).toHaveLength(1);
  });

  it('marks a play as sent before sending it, so quitting mid-request is safe', async () => {
    let savedDuringRequest: OwedServerPlay[] = [];
    apiForServer.mockImplementationOnce(async () => {
      savedDuringRequest = JSON.parse(localStorage.getItem(STORAGE_KEY)!).state.plays;
      return {};
    });
    useOwedServerPlaysStore.setState({ plays: [owed()] });
    await flushOwedServerPlays();
    expect(savedDuringRequest).toEqual([expect.objectContaining({ trackId: 't1', uncertain: true })]);
  });

  it('counts a play once when the app is closed while it is first being sent', async () => {
    let saved = '';
    // The server counts it, the answer never gets back to this run of the app.
    apiForServer.mockImplementationOnce((serverId: string, _endpoint: string, params: { id: string; time: number }) => {
      counted.push(`${serverId}/${params.id}@${params.time}`);
      saved = localStorage.getItem(STORAGE_KEY) ?? '';
      return new Promise(() => {});
    });
    await play('t1', NOW - MINUTE);

    await restartWith(saved);
    vi.setSystemTime(NOW + 2 * MINUTE);
    await flushOwedServerPlays();

    expect(counted).toEqual([`a/t1@${NOW - MINUTE}`]);
    expect(queued()).toEqual([]);
  });

  it('sends it after the restart when that first attempt never arrived', async () => {
    let saved = '';
    apiForServer.mockImplementationOnce(() => {
      saved = localStorage.getItem(STORAGE_KEY) ?? '';
      return new Promise(() => {});
    });
    await play('t1', NOW - MINUTE);

    await restartWith(saved);
    vi.setSystemTime(NOW + 2 * MINUTE);
    await flushOwedServerPlays();

    expect(counted).toEqual([`a/t1@${NOW - MINUTE}`]);
  });

  it('leaves a play alone while its first attempt is still running', async () => {
    let answer: () => void = () => {};
    apiForServer.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve({}); }));
    await play('t1', NOW - MINUTE);
    vi.setSystemTime(NOW + 30 * MINUTE);
    await flushOwedServerPlays();
    expect(apiForServer).toHaveBeenCalledTimes(1);

    answer();
    await settle();
    expect(queued()).toEqual([]);
  });

  it('does not bring back a play that was delivered while a flush was running', async () => {
    const answers: Array<() => void> = [];
    const pending = () => new Promise(resolve => { answers.push(() => resolve({})); });
    apiForServer.mockImplementationOnce(pending).mockImplementationOnce(pending);
    await play('t1', NOW - MINUTE);
    useOwedServerPlaysStore.setState(state => ({
      plays: [...state.plays, owed({ serverId: 'b', trackId: 't9' })],
    }));
    const flush = flushOwedServerPlays();
    answers[0]();
    await settle();
    answers[1]();
    await flush;
    expect(queued()).toEqual([]);
  });

  it('sends a second play of a delivered track right away', async () => {
    await play('t1', NOW - MINUTE);
    await play('t1', NOW);
    expect(counted).toEqual([`a/t1@${NOW - MINUTE}`, `a/t1@${NOW}`]);
    expect(queued()).toEqual([]);
  });

  it('keeps a second play that ends while the first is still being sent', async () => {
    let answer: () => void = () => {};
    apiForServer.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve({}); }));
    await play('t1', NOW - MINUTE);
    await play('t1', NOW);
    await flushOwedServerPlays();
    expect(submissions()).toHaveLength(1);

    answer();
    await settle();
    await flushOwedServerPlays();
    expect(counted).toEqual([`a/t1@${NOW}`]);
    expect(queued()).toEqual([]);
  });

  it('shares one run between overlapping flushes', async () => {
    // Still on its way: the server has not counted it when the second flush starts.
    let arrive: () => void = () => {};
    apiForServer.mockImplementationOnce(() => new Promise(resolve => {
      arrive = () => resolve({});
    }));
    useOwedServerPlaysStore.setState({ plays: [owed()] });
    const first = flushOwedServerPlays();
    const second = flushOwedServerPlays();
    await settle();
    arrive();
    await Promise.all([first, second]);
    expect(submissions()).toHaveLength(1);
  });

  it('keeps plays that arrive while a flush is running', async () => {
    useOwedServerPlaysStore.setState({ plays: [owed()] });
    const late = owed({ trackId: 't2' });
    apiForServer.mockImplementationOnce(async () => {
      useOwedServerPlaysStore.setState(state => ({ plays: [...state.plays, late] }));
      return {};
    });
    await flushOwedServerPlays();
    expect(queued()).toEqual([late]);
  });
});

describe('plays that cannot be delivered', () => {
  it('are dropped when their server was removed or belongs to another user now', async () => {
    useOwedServerPlaysStore.setState({
      plays: [owed({ serverId: 'removed' }), owed({ username: 'someone-else' })],
    });
    await flushOwedServerPlays();
    expect(apiForServer).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
  });

  it('are dropped when the track no longer exists, without blocking the next one', async () => {
    apiForServer.mockRejectedValueOnce(new SubsonicApiError('not found', 70));
    useOwedServerPlaysStore.setState({ plays: [owed({ trackId: 'deleted' }), owed({ trackId: 't2' })] });
    await flushOwedServerPlays();
    expect(counted).toEqual([`a/t2@${NOW - MINUTE}`]);
    expect(queued()).toEqual([]);
  });

  it('are kept while the server rejects the credentials', async () => {
    fault = { a: new SubsonicApiError('wrong password', 40) };
    await play('t1', NOW);
    for (let i = 1; i <= 8; i += 1) {
      vi.setSystemTime(NOW + i * 120 * MINUTE);
      await flushOwedServerPlays();
    }
    expect(queued()).toEqual([expect.objectContaining({ trackId: 't1', uncertain: false })]);
  });

  it('are given up after repeated errors of the server itself', async () => {
    fault = { a: new SubsonicApiError('broken', 0) };
    useOwedServerPlaysStore.setState({ plays: [owed()] });
    for (let i = 1; i <= 5; i += 1) {
      expect(queued()).toHaveLength(1);
      vi.setSystemTime(NOW + i * 120 * MINUTE);
      await flushOwedServerPlays();
    }
    expect(queued()).toEqual([]);
  });
});

describe('the stored queue', () => {
  it('drops malformed and outdated entries', () => {
    const good = owed();
    expect(sanitizeOwedServerPlays([
      good,
      null,
      { ...good, playedAt: 'soon' },
      { ...good, trackId: '' },
      { ...good, uncertain: undefined },
      owed({ playedAt: NOW - OWED_SERVER_PLAYS_SPEC.maxAgeMs - 1 }),
    ], NOW)).toEqual([good]);
    expect(sanitizeOwedServerPlays('[]', NOW)).toEqual([]);
  });

  it('evicts the oldest play first when it is full', () => {
    const plays = Array.from({ length: OWED_SERVER_PLAYS_SPEC.maxEntries + 1 }, (_, i) =>
      owed({ playedAt: NOW - i }));
    const kept = sanitizeOwedServerPlays(plays, NOW);
    expect(kept).toHaveLength(OWED_SERVER_PLAYS_SPEC.maxEntries);
    expect(kept).not.toContainEqual(expect.objectContaining({
      playedAt: NOW - OWED_SERVER_PLAYS_SPEC.maxEntries,
    }));
  });
});

/** A fresh start of the app: nothing in memory, only what was saved. */
async function restartWith(saved: string): Promise<void> {
  _forgetLiveSubmissionsForTest();
  useOwedServerPlaysStore.setState({ plays: [] });
  if (saved) localStorage.setItem(STORAGE_KEY, saved);
  await useOwedServerPlaysStore.persist.rehydrate();
}

function owed(over: Partial<OwedServerPlay> = {}): OwedServerPlay {
  return {
    serverId: 'a',
    username: 'user',
    trackId: 't1',
    playedAt: NOW - MINUTE,
    uncertain: false,
    refusals: 0,
    attempts: 0,
    nextAttemptAt: 0,
    ...over,
  };
}

describe('an artist excluded while plays wait', () => {
  afterEach(() => useScrobbleExclusionStore.setState({ artists: [], alsoOnServer: false }));

  it('has its waiting plays dropped, the others arrive', async () => {
    fault.a = 'unreachable';
    submitTrackScrobble(makeTrack({ id: 'out', artist: 'Band', serverId: 'a' }), 'a', NOW - 2 * MINUTE);
    submitTrackScrobble(makeTrack({ id: 'in', artist: 'Other', serverId: 'a' }), 'a', NOW - MINUTE);
    await settle();
    expect(queued()).toHaveLength(2);

    fault.a = null;
    useScrobbleExclusionStore.setState({ artists: ['Band'], alsoOnServer: true });
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    await flushOwedServerPlays();
    expect(counted).toEqual([`a/in@${NOW - MINUTE}`]);
    expect(queued()).toEqual([]);
  });
});
