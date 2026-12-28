import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaySessionOutboxRow } from '@/lib/api/library';

const table: PlaySessionOutboxRow[] = [];

vi.mock('@/lib/api/library', async original => ({
  ...(await original<object>()),
  libraryGetPlaySessionOutbox: async (afterId: number, limit: number) =>
    table.filter(r => r.id > afterId).slice(0, limit),
  libraryGetPlaySessionOutboxBounds: async (afterId: number, startedAtMs: number) => ({
    maxId: Math.max(0, ...table.map(r => r.id)),
    maxStartedAtMs: Math.max(0, ...table.map(r => r.startedAtMs)),
    waiting: table.filter(r => r.id > afterId).length,
    idAtStart: Math.max(0, ...table.filter(r => r.startedAtMs <= startedAtMs).map(r => r.id)),
  }),
}));

import { useAuthStore } from '@/store/authStore';
import { useScrobbleExclusionStore } from '@/store/scrobbleExclusionStore';
import { useHubStatsStore } from './hubStatsStore';
import { syncHubStats } from './hubStatsSync';
import { useHubStore } from './hubStore';

const T0 = Date.UTC(2026, 0, 1);
const listen = (id: number, startedAtMs = T0 + id * 1000) =>
  void table.push({
    id, startedAtMs, listenedSec: 60, completion: 'full', endReason: 'ended', durationSec: 60, title: `Title ${id}`,
    artist: 'Band', album: 'Album', albumArtist: null, mainArtist: null, genre: null, year: 1999, coverArtId: null,
  });

/** A hub that keeps each listen once, like the real one. */
const hub = { epoch: 'e1', stored: new Map<string, string>(), down: false, status: 200, requests: 0 };
const titles = () => [...hub.stored.values()];
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  table.length = 0;
  Object.assign(hub, { epoch: 'e1', stored: new Map(), down: false, status: 200, requests: 0 });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    hub.requests++;
    if (hub.down) throw new TypeError('offline');
    if (hub.status !== 200) return answer(hub.status, { error: 'x' });
    if (url.endsWith('/stats/status')) return answer(200, { available: true, epoch: hub.epoch, plays: 0, backups: [] });
    const body = JSON.parse(String(init.body)) as { epoch: string; plays: { id: string; title: string }[] };
    if (body.epoch !== hub.epoch) return answer(409, { error: 'epoch_changed', epoch: hub.epoch });
    const usable = body.plays.filter(p => 'artist' in p);
    for (const p of usable) hub.stored.set(p.id, p.title);
    return answer(200, { ok: true, epoch: hub.epoch, rejected: body.plays.length - usable.length });
  });
  useHubStore.setState({ enabled: true, url: 'http://hub.local:5533', token: 'token', deviceId: 'desk-1', deviceName: 'PC' });
  useAuthStore.setState({ scrobblingMasterEnabled: true });
  useHubStatsStore.setState({ enabled: false, active: false, question: null, progress: null, waiting: 0, problem: null, heldBack: [], heldBackUntilId: 0 });
});

const switchOn = () => {
  useHubStatsStore.getState().setEnabled(true);
  return syncHubStats();
};
const switchOff = () => {
  useHubStatsStore.getState().setEnabled(false);
  return syncHubStats();
};
const decide = (takeOver: boolean) => {
  useHubStatsStore.getState().answer(takeOver);
  return syncHubStats();
};

describe('hub statistics sync', () => {
  it('does nothing while switched off', async () => {
    listen(1);
    await syncHubStats();
    expect(hub.requests).toBe(0);
  });

  it('starts right away when there is nothing from before', async () => {
    await switchOn();
    listen(1);
    await syncHubStats();
    expect(titles()).toEqual(['Title 1']);
  });

  it('sends nothing before the question about earlier listens is answered', async () => {
    listen(1);
    listen(2);
    await switchOn();
    expect(useHubStatsStore.getState().question?.count).toBe(2);
    listen(3);
    await syncHubStats();
    expect(titles()).toEqual([]);

    await decide(true);
    expect(titles()).toEqual(['Title 1', 'Title 2', 'Title 3']);
  });

  it('"only from now on" leaves the earlier ones out, also after the hub lost its data', async () => {
    listen(1);
    listen(2);
    await switchOn();
    listen(3);
    await decide(false);
    expect(titles()).toEqual(['Title 3']);

    hub.epoch = 'e2';
    hub.stored.clear();
    listen(4);
    await syncHubStats();
    expect(titles()).toEqual(['Title 3', 'Title 4']);
  });

  it('catches up on what the hub missed while it was away', async () => {
    await switchOn();
    hub.down = true;
    for (let id = 1; id <= 450; id++) listen(id);
    await syncHubStats();
    expect(useHubStatsStore.getState().waiting).toBe(450);

    hub.down = false;
    await syncHubStats();
    expect(hub.stored.size).toBe(450);
    expect(useHubStatsStore.getState().waiting).toBe(0);
    const before = hub.requests;
    await syncHubStats();
    expect(hub.requests).toBe(before);
  });

  it('asks about the time in between when switched on again', async () => {
    await switchOn();
    listen(1);
    await syncHubStats();
    await switchOff();
    listen(2);
    await syncHubStats();
    await switchOn();
    expect(useHubStatsStore.getState().question?.count).toBe(1);
    expect(titles()).toEqual(['Title 1']);
  });

  it('follows the master switch', async () => {
    await switchOn();
    useAuthStore.setState({ scrobblingMasterEnabled: false });
    listen(1);
    await syncHubStats();
    expect(titles()).toEqual([]);
    useAuthStore.setState({ scrobblingMasterEnabled: true });
    await syncHubStats();
    expect(useHubStatsStore.getState().question?.count).toBe(1);
  });

  it('asks again before anything goes to another hub', async () => {
    await switchOn();
    listen(1);
    await syncHubStats();
    hub.epoch = 'other';
    hub.stored.clear();
    useHubStore.setState({ url: 'http://other.local:5533' });
    listen(2);
    await syncHubStats();
    expect(titles()).toEqual([]);
    expect(useHubStatsStore.getState().question?.count).toBe(2);
  });

  it('keeps going when the same hub gets another address', async () => {
    await switchOn();
    listen(1);
    await syncHubStats();
    useHubStore.setState({ url: 'https://hub.example.com' });
    listen(2);
    await syncHubStats();
    expect(titles()).toEqual(['Title 1', 'Title 2']);
  });

  it('finds its place again in a new library database', async () => {
    await switchOn();
    for (const id of [1, 2, 3]) listen(id);
    await syncHubStats();
    hub.stored.clear();
    table.length = 0;
    listen(1, T0 + 60_000);
    await syncHubStats();
    expect(titles()).toEqual(['Title 1']);
  });

  it('misses nothing after an older backup, even when new listens reuse the ids', async () => {
    await switchOn();
    for (const id of [1, 2, 3]) listen(id);
    await syncHubStats();
    table.length = 1;
    listen(2, T0 + 60_000);
    listen(3, T0 + 120_000);
    listen(4, T0 + 180_000);
    await syncHubStats();
    expect(hub.stored.size).toBe(6);
  });

  it('says why a hub cannot take listens', async () => {
    hub.status = 404;
    await switchOn();
    expect(useHubStatsStore.getState().problem).toBe('outdated');
    hub.status = 200;
    await syncHubStats();
    expect(useHubStatsStore.getState().problem).toBeNull();
  });
});

describe('listens the hub cannot use', () => {
  it('are counted once, also when it needs everything again', async () => {
    await switchOn();
    listen(1);
    listen(2);
    Object.assign(table[0], { artist: null });
    await syncHubStats();
    expect(titles()).toEqual(['Title 2']);
    expect(useHubStatsStore.getState().progress?.rejected).toBe(1);

    hub.epoch = 'e2';
    listen(3);
    await syncHubStats();
    expect(useHubStatsStore.getState().progress?.rejected).toBe(1);
  });
});

describe('excluded artists', () => {
  afterEach(() => useScrobbleExclusionStore.setState({ artists: [] }));

  it('are passed over, and heard again from the moment they are taken back', async () => {
    await switchOn();
    useScrobbleExclusionStore.setState({ artists: ['Main'] });
    listen(1);
    listen(2);
    Object.assign(table[0], { artist: 'Main, Guest', mainArtist: 'Main' });
    await syncHubStats();
    expect(titles()).toEqual(['Title 2']);

    useScrobbleExclusionStore.setState({ artists: [] });
    listen(3);
    Object.assign(table[2], { artist: 'Main' });
    await syncHubStats();
    expect(titles()).toEqual(['Title 2', 'Title 3']);

    // a hub that lost its data gets the same listens again, not the ones held back
    hub.epoch = 'e2';
    hub.stored.clear();
    listen(4);
    await syncHubStats();
    expect(titles()).toEqual(['Title 2', 'Title 3', 'Title 4']);
  });

  it('stay out when they are taken back before the hub answers again', async () => {
    await switchOn();
    listen(1);
    await syncHubStats();
    hub.down = true;
    for (let id = 2; id <= 260; id++) listen(id);
    await syncHubStats();
    useScrobbleExclusionStore.setState({ artists: ['Main'] });
    listen(261);
    listen(262);
    listen(263);
    Object.assign(table[260], { artist: 'Main' });
    Object.assign(table[261], { artist: 'Main' });
    await syncHubStats();

    useScrobbleExclusionStore.setState({ artists: [] });
    hub.down = false;
    await syncHubStats();
    expect(hub.stored.size).toBe(261);
    expect(titles()).not.toContain('Title 261');
    expect(titles()).not.toContain('Title 262');
    expect(useHubStatsStore.getState().heldBack).toHaveLength(1);
  });
});
