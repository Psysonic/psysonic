import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryTrackDto, TrackRefDto } from '@/lib/api/library';
import { SubsonicApiError } from '@/lib/api/subsonicApiError';

const askSong = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/library', async original => ({
  ...(await original<object>()),
  // the library knows the even tracks
  libraryGetTracksBatchChunked: async (refs: TrackRefDto[]) => refs.filter(r => Number(r.trackId) % 2 === 0).map(r => ({
    id: r.trackId, title: `Song ${r.trackId}`, artist: 'Band • Guest', album: 'Album', albumArtist: 'Band', durationSec: 200, year: 1999, albumId: 'al1', coverArtId: r.trackId === '2' ? 'mf-2' : null, rawJson: { artists: [{ name: 'Band' }, { name: 'Guest' }] },
  }) as LibraryTrackDto),
}));
vi.mock('@/lib/api/subsonicClient', async original => ({ ...(await original<object>()), apiForServer: askSong }));

import { useAuthStore } from '@/store/authStore';
import { useScrobbleExclusionStore } from '@/store/scrobbleExclusionStore';
import { runHistoryImport } from './hubHistoryImport';
import { activeServerHasPlayHistory } from './hubNavidromeImport';
import { currentServerKeys } from './hubServerKeys';
import { useHubStatsStore } from './hubStatsStore';
import { useHubStore } from './hubStore';

const T0 = 1_700_000_000;

/** Navidrome with its entries, newest first. */
const navidrome = { entries: [] as { mediaFileId: string; submissionTime: number }[], asked: [] as Record<string, unknown>[], fail: [] as string[], logins: 0 };

type Sent = { id: string; startedAt: number } & Record<string, unknown>;
const hub = { stored: new Map<string, Sent>(), before: null as number | null, user: '', serverKeys: [] as string[], unusable: 0, totals: new Set<number>(), complete: false, failed: '' };

const useServer = (type: string, serverVersion: string, url = 'http://music.local') => {
  const id = useAuthStore.getState().addServer({ name: 'Music', url, username: 'listener', password: 'x' });
  useAuthStore.setState({ activeServerId: id, subsonicServerIdentityByServer: { [id]: { type, serverVersion, openSubsonic: true } } });
};

beforeEach(() => {
  vi.useFakeTimers({ now: (T0 + 10) * 1000 });
  Object.assign(navidrome, {
    entries: Array.from({ length: 450 }, (_, n) => ({ mediaFileId: String(n % 7), submissionTime: T0 - n * 60 })), asked: [], fail: [], logins: 0,
  });
  Object.assign(hub, { stored: new Map(), before: null, user: '', serverKeys: [], unusable: 0, totals: new Set(), complete: false, failed: '' });
  askSong.mockReset().mockImplementation(async (_server: string, _endpoint: string, { id }: { id: string }) => {
    if (id === '5') throw new SubsonicApiError('not found', 70);
    return { song: { id, title: `Song ${id}`, artist: 'Band', album: 'Album', albumId: 'al2', coverArt: id === '3' ? 'mf-3' : undefined, duration: 100 } };
  });
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args) => {
    if (command === 'navidrome_login') return { token: `t${++navidrome.logins}`, userId: 'u', isAdmin: false };
    if (command !== 'nd_list_scrobbles') throw new Error(command);
    const { until, start, end } = args as { until: number; start: number; end: number };
    navidrome.asked.push({ until, start });
    const failure = navidrome.fail.shift();
    if (failure) throw failure;
    const all = navidrome.entries.filter(e => e.submissionTime <= until);
    return { items: all.slice(start, end), total: all.length };
  });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toContain('/stats/import/navidrome/');
    const body = JSON.parse(String(init.body)) as { user: string; serverKeys: string[]; plays: Sent[]; total: number; last: boolean; reason: string };
    if (url.endsWith('/claim')) Object.assign(hub, { user: body.user, serverKeys: body.serverKeys });
    else if (url.endsWith('/failed')) hub.failed = body.reason;
    else {
      for (const p of body.plays) {
        if (p.title) hub.stored.set(p.id, p);
        else hub.unusable++;
      }
      hub.totals.add(body.total);
      hub.complete = body.last;
    }
    return new Response(JSON.stringify({ ok: true, before: hub.before }));
  });
  useHubStore.setState({ enabled: true, url: 'http://hub.local:5533', token: 'token', deviceName: 'PC' });
  useAuthStore.setState({ scrobblingMasterEnabled: true });
  useHubStatsStore.setState({ enabled: true });
  useScrobbleExclusionStore.setState({ artists: [] });
  useServer('navidrome', '0.64.0');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const run = async () => {
  await currentServerKeys(); // real cryptography, which fake timers do not wait for; the import then finds the keys ready
  const done = runHistoryImport('r1', 'navidrome', 'desk-1');
  await vi.runAllTimersAsync();
  await done;
};

describe('Navidrome import for the hub', () => {
  it('hands over every play with its time, from the library or the server', async () => {
    await run();
    // track 5 is gone from the server: 64 of the 450 plays have no name any more
    expect([hub.complete, hub.stored.size, hub.unusable, [...hub.totals], hub.user]).toEqual([true, 386, 64, [450], 'listener']);
    const [first, second] = [...hub.stored.values()];
    expect(first).toMatchObject({ startedAt: T0 * 1000, title: 'Song 0', artist: 'Band • Guest', albumArtist: 'Band', year: 1999, listenedSec: 200 });
    expect(second).toMatchObject({ startedAt: (T0 - 60) * 1000, title: 'Song 1', artist: 'Band', listenedSec: 100 });
    expect(askSong).toHaveBeenCalledTimes(3); // each unknown track once
  });

  it('names the album cover for tracks without a cover of their own', async () => {
    await run();
    expect([...hub.stored.values()].slice(0, 4).map(p => p.coverArt)).toEqual(['al1', 'al2', 'mf-2', 'mf-3']);
  });

  it('tells two servers with the same user name apart', async () => {
    await run();
    const [first] = hub.serverKeys;
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    useServer('navidrome', '0.64.0', 'http://other.local');
    await run();
    expect(hub.serverKeys).toHaveLength(1);
    expect(hub.serverKeys).not.toContain(first);
  });

  it('leaves out excluded artists', async () => {
    useScrobbleExclusionStore.setState({ artists: ['Band'] });
    await run();
    expect([hub.complete, hub.stored.size]).toEqual([true, 0]);
  });

  it('misses nothing when many plays share one second and new ones come in', async () => {
    navidrome.entries = Array.from({ length: 700 }, (_, n) => ({ mediaFileId: String(n * 2), submissionTime: n < 100 ? T0 - n : T0 - 100 }));
    await currentServerKeys();
    const done = runHistoryImport('r1', 'navidrome', 'desk-1');
    await vi.advanceTimersByTimeAsync(100);
    navidrome.entries.unshift({ mediaFileId: '9000', submissionTime: T0 + 11 });
    await vi.runAllTimersAsync();
    await done;
    expect([hub.complete, hub.stored.size]).toEqual([true, 700]);
  });

  it('goes on behind the oldest play the hub has', async () => {
    hub.before = (T0 - 300 * 60) * 1000;
    await run();
    expect(navidrome.asked[0]).toEqual({ until: T0 - 300 * 60, start: 0 });
    expect(hub.complete).toBe(true);
  });

  it('signs in again when the token ran out, and rides out errors of the server', async () => {
    navidrome.fail = ['HTTP 401 Unauthorized', 'HTTP 502 Bad Gateway'];
    askSong.mockRejectedValueOnce(new Error('Network Error'));
    await run();
    expect([hub.complete, hub.stored.size]).toEqual([true, 386]);
  });

  it('says why it stopped', async () => {
    navidrome.fail = Array.from({ length: 9 }, () => 'HTTP 502 Bad Gateway');
    await run();
    expect(hub.failed).toBe('source_down');
    navidrome.fail = ['HTTP 401 Unauthorized', 'HTTP 401 Unauthorized'];
    await run();
    expect(hub.failed).toBe('sign_in');
  });

  it.each([['navidrome', '0.63.2'], ['gonic', '0.99.0']])('leaves %s %s alone', async (type, version) => {
    useServer(type, version);
    expect(activeServerHasPlayHistory()).toBe(false);
    await run();
    expect(navidrome.asked).toEqual([]);
    expect(hub.user).toBe('');
  });
});
