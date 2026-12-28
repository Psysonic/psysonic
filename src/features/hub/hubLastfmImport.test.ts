import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbledTrack, ScrobbledTrackMatch } from '@/lib/api/library';

const inLibrary: ScrobbledTrackMatch = {
  title: 'Song', artist: 'Band • Guest', album: 'Album', albumArtist: 'Band', mainArtist: 'Band', durationSec: 200, genre: 'Rock', year: 1999, coverArtId: 'c1',
};
vi.mock('@/lib/api/library', async original => ({
  ...(await original<object>()),
  libraryMatchScrobbles: async (scrobbles: ScrobbledTrack[]) => scrobbles.map(s => (s.title === 'Song' ? inLibrary : null)),
}));

import { useAuthStore } from '@/store/authStore';
import { useScrobbleExclusionStore } from '@/store/scrobbleExclusionStore';
import { initMusicNetworkRuntime, type PersistedAccount } from '@/music-network';
import { __setMusicNetworkRuntime } from '@/music-network/runtime/getMusicNetworkRuntime';
import { runHistoryImport } from './hubHistoryImport';
import { useHubStatsStore } from './hubStatsStore';
import { useHubStore } from './hubStore';

const T0 = 1_700_000_000;
const lastfm = { id: 'a1', presetId: 'lastfm', wireId: 'audioscrobbler_v2', username: 'listener', sessionKey: 'sk', capabilities: {} };

/** Last.fm with a history of `count` entries, one per minute, newest first; the Song is every tenth. */
const history = { count: 0, fail: [] as string[], asked: [] as Record<string, string>[] };
function lastfmAnswer(params: Record<string, string>) {
  history.asked.push(params);
  const failure = history.fail.shift();
  if (failure) throw failure;
  const all = Array.from({ length: history.count }, (_, n) => T0 - n * 60).filter(uts => uts < Number(params.to));
  const limit = Number(params.limit);
  const from = (Number(params.page) - 1) * limit;
  const track = all.slice(from, from + limit).map(uts => ({
    name: (T0 - uts) % 600 ? `Other ${uts}` : 'Song',
    artist: { '#text': 'Band' }, album: { '#text': (T0 - uts) % 1200 ? 'Another album' : '' }, date: { uts: String(uts) },
  }));
  const playing = { name: 'Now', artist: { '#text': 'Band' }, album: { '#text': '' }, '@attr': { nowplaying: 'true' } };
  return {
    recenttracks: { track: [playing, ...track], '@attr': { total: String(all.length), totalPages: String(Math.ceil(all.length / limit)) } },
  };
}

type Sent = { id: string; startedAt: number } & Record<string, unknown>;
/** A hub that keeps each entry once, like the real one. */
const hub = { run: 'r1', claimed: false, before: null as number | null, stored: new Map<string, Sent>(), complete: false, failed: '', loseAnswers: 0 };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.useFakeTimers({ now: (T0 + 10) * 1000 });
  Object.assign(history, { count: 450, fail: [], asked: [] });
  Object.assign(hub, { run: 'r1', claimed: false, before: null, stored: new Map(), complete: false, failed: '', loseAnswers: 0 });
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args) => {
    if (command !== 'audioscrobbler_request') throw new Error(command);
    return lastfmAnswer(Object.fromEntries((args as { params: [string, string][] }).params));
  });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { id: string; plays: Sent[]; last: boolean; reason: string };
    if (body.id !== hub.run || (url.endsWith('/claim') && hub.claimed)) return answer(409, { error: 'import_gone' });
    if (url.endsWith('/claim')) {
      hub.claimed = true;
      return answer(200, { ok: true, before: hub.before });
    }
    if (url.endsWith('/failed')) hub.failed = body.reason;
    else {
      for (const p of body.plays) hub.stored.set(p.id, p);
      hub.complete = body.last;
      if (hub.loseAnswers-- > 0) throw new TypeError('offline');
    }
    return answer(200, { ok: true });
  });
  useHubStore.setState({ enabled: true, url: 'http://hub.local:5533', token: 'token', deviceName: 'PC' });
  useAuthStore.setState({ scrobblingMasterEnabled: true });
  useHubStatsStore.setState({ enabled: true });
  useScrobbleExclusionStore.setState({ artists: [] });
  signIn([lastfm as unknown as PersistedAccount]);
});
afterEach(() => {
  __setMusicNetworkRuntime(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function signIn(accounts: PersistedAccount[]) {
  const state = { accounts, enrichmentPrimaryId: null, scrobblingMasterEnabled: false, scrobbleQueue: [] };
  initMusicNetworkRuntime(
    { getState: () => state, setAccounts: (a: PersistedAccount[]) => void (state.accounts = a), setEnrichmentPrimaryId() {}, setScrobbleQueue() {} } as never,
    { openExternal: async () => {}, newId: () => 'x' } as never,
  );
  return state;
}

const run = async (id = 'r1') => {
  const done = runHistoryImport(id, 'lastfm', 'desk-1');
  await vi.runAllTimersAsync();
  await done;
};

describe('Last.fm import for the hub', () => {
  it('hands over the whole history once, page by page', async () => {
    await run();
    expect(hub.complete).toBe(true);
    expect(hub.stored.size).toBe(450);
    expect(history.asked.map(a => a.page)).toEqual(['1', '2', '3']);
    expect(new Set(history.asked.map(a => a.to)).size).toBe(1);
  });

  it('adds what the library knows and leaves the rest open', async () => {
    await run();
    const [song, other, , , , , , , , , onAnotherAlbum] = [...hub.stored.values()];
    expect(song).toMatchObject({
      title: 'Song', artist: 'Band • Guest', album: 'Album', year: 1999, listenedSec: 200, durationSec: 200, startedAt: T0 * 1000,
    });
    expect(other).toMatchObject({ artist: 'Band', album: 'Another album', listenedSec: 0 });
    expect(other.durationSec).toBeUndefined();
    expect(onAnotherAlbum).toMatchObject({ title: 'Song', album: 'Another album', listenedSec: 200 });
    expect(onAnotherAlbum.year).toBeUndefined();
  });

  it('goes on behind the oldest entry the hub has', async () => {
    hub.before = (T0 - 300 * 60) * 1000;
    await run();
    expect(hub.stored.size).toBe(150);
    expect(Math.max(...[...hub.stored.values()].map(p => p.startedAt))).toBe(hub.before);
  });

  it('rides out errors of Last.fm and lost answers of the hub without doubling anything', async () => {
    history.fail = ['Audioscrobbler 8 Operation failed', 'Audioscrobbler 11 Service offline'];
    hub.loseAnswers = 1;
    await run();
    expect(hub.complete).toBe(true);
    expect(hub.stored.size).toBe(450);
  });

  it('says why it stopped', async () => {
    history.fail = Array.from({ length: 9 }, () => 'Audioscrobbler 8 Operation failed');
    await run();
    expect(hub.failed).toBe('source_down');

    Object.assign(hub, { run: 'r2', claimed: false });
    history.fail = ['Audioscrobbler 9 Invalid session key'];
    const state = signIn([lastfm as unknown as PersistedAccount]);
    await run('r2');
    expect(hub.failed).toBe('sign_in');
    expect(state.accounts[0].sessionError).toBe(true);
    expect(hub.complete).toBe(false);
  });

  it('stops when the user cancels in the hub', async () => {
    const done = runHistoryImport('r1', 'lastfm', 'desk-1');
    await vi.advanceTimersByTimeAsync(100);
    hub.run = 'cancelled';
    await vi.runAllTimersAsync();
    await done;
    expect(hub.stored.size).toBe(200);
    expect(hub.failed).toBe('');
  });

  it.each([
    ['"Scrobble here" is off', () => useHubStatsStore.setState({ enabled: false })],
    ['scrobbling is off', () => useAuthStore.setState({ scrobblingMasterEnabled: false })],
  ])('sends nothing, not even the user name, while %s', async (_, turnOff) => {
    turnOff();
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    await run();
    expect(send).not.toHaveBeenCalled();
    expect(history.asked).toEqual([]);
  });

  it.each([
    ['"Scrobble here" is turned off', () => useHubStatsStore.setState({ enabled: false })],
    ['scrobbling is turned off', () => useAuthStore.setState({ scrobblingMasterEnabled: false })],
    ['another hub is set up', () => useHubStore.setState({ url: 'http://other.local:5533' })],
    ['the token changes', () => useHubStore.setState({ token: 'another' })],
  ])('ends when %s', async (_, change) => {
    const done = runHistoryImport('r1', 'lastfm', 'desk-1');
    await vi.advanceTimersByTimeAsync(100);
    expect(hub.stored.size).toBe(200);
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    change();
    await vi.runAllTimersAsync();
    await done;
    expect(send).not.toHaveBeenCalled();
  });

  it('leaves out excluded artists', async () => {
    useScrobbleExclusionStore.setState({ artists: ['Band'] });
    await run();
    expect([hub.complete, hub.stored.size]).toEqual([true, 0]);
  });

  it('leaves the job to others without a Last.fm sign-in, or when another device was faster', async () => {
    signIn([{ ...lastfm, presetId: 'librefm' } as unknown as PersistedAccount]);
    await run();
    expect(hub.claimed).toBe(false);
    signIn([lastfm as unknown as PersistedAccount]);
    hub.claimed = true;
    await run();
    expect(history.asked).toEqual([]);
  });
});
