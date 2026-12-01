import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@/lib/media/trackTypes';

const { getPlayQueueMock, savePlayQueueMock } = vi.hoisted(() => ({
  getPlayQueueMock: vi.fn(),
  savePlayQueueMock: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock('./hubServerKeys', () => ({ currentServerKeys: () => Promise.resolve(['key']) }));
vi.mock('@/lib/api/subsonicPlayQueue', () => ({
  getPlayQueueForServer: getPlayQueueMock,
  savePlayQueue: savePlayQueueMock,
}));
vi.mock('@/features/playback/store/pausedRestorePrepare', () => ({ preparePausedRestoreOnStartup: vi.fn() }));
vi.mock('@/lib/network/subsonicNetworkGuard', () => ({ isSubsonicServerReachable: () => true }));
vi.mock('@/features/playback/utils/playback/playbackServer', async importOriginal => ({
  ...(await importOriginal<object>()),
  getPlaybackServerId: () => 'srv',
  playbackProfileIdForTrack: () => 'srv',
  filterQueueRefsForPlaybackServer: <T>(refs: T[]) => refs,
}));

import { usePlayerStore } from '@/features/playback/store/playerStore';
import { usePlayQueueSyncSettingsStore } from '@/features/playback/store/playQueueSyncSettingsStore';
import { useAuthStore } from '@/store/authStore';
import { resetAllStores } from '@/test/helpers/storeReset';
import { rejoinHub, startHubClient } from './hubClient';
import { useHubStore } from './hubStore';

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  receiveRaw(data: unknown) {
    this.onmessage?.({ data });
  }
}

const latest = () => FakeSocket.all[FakeSocket.all.length - 1];
const flush = () => vi.advanceTimersByTimeAsync(0);
const living = { id: 'living', name: 'Living room', kind: 'desktop', active: true };
const me = { id: 'desk-me', name: 'Desk', kind: 'desktop', active: false };
const track = (id: string): Track => ({ id, title: id, artist: 'A', album: 'X', albumId: 'X', duration: 100, serverId: 'srv' });
const yieldedSent = () => FakeSocket.all.flatMap(s => s.sent).filter(m => m.t === 'yielded');

describe('hub client and messages it cannot trust', () => {
  let stop: () => void;
  let errors: ReturnType<typeof vi.spyOn>;

  function start(joined: boolean) {
    useHubStore.setState({ enabled: true, url: 'http://hub.local:5533', token: 'tok', deviceId: 'desk-me', joined });
    stop = startHubClient();
  }

  /** A connected, joined client on which this device is the player. */
  async function connectAsPlayer() {
    start(true);
    latest().open();
    await flush();
    latest().receive({ t: 'welcome', devices: [{ ...me, active: true }] });
    await flush();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    resetAllStores();
    FakeSocket.all = [];
    getPlayQueueMock.mockReset();
    getPlayQueueMock.mockResolvedValue({ songs: [] });
    savePlayQueueMock.mockClear();
    vi.stubGlobal('WebSocket', FakeSocket);
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    usePlayQueueSyncSettingsStore.setState({ enabled: true });
    useAuthStore.setState({ activeServerId: 'srv' });
    usePlayerStore.setState({
      queueItems: [{ serverId: 'srv', trackId: 'mine' }],
      queueIndex: 0,
      currentTrack: track('mine'),
      isPlaying: false,
    });
  });
  afterEach(() => {
    stop();
    errors.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('stores a malformed device list as an empty or repaired list', async () => {
    await connectAsPlayer();
    const ws = latest();

    ws.receive({ t: 'devices', devices: 'everyone' });
    expect(useHubStore.getState().devices).toEqual([]);

    ws.receive({ t: 'devices', devices: [null, { id: 'x', name: { a: 1 }, kind: 'constructor', active: true }] });
    expect(useHubStore.getState().devices).toEqual([{ id: 'x', name: '', kind: 'desktop', active: true }]);
  });

  it('stores a malformed playback state as none', async () => {
    await connectAsPlayer();
    const ws = latest();

    ws.receive({ t: 'state', state: { from: 'living', title: 'Song', playing: true } });
    expect(useHubStore.getState().remoteState?.title).toBe('Song');

    ws.receive({ t: 'state', state: 'playing' });
    expect(useHubStore.getState().remoteState).toBeNull();

    ws.receive({ t: 'state', state: { from: 'living', title: { html: '<b>' }, volume: 'loud' } });
    expect(useHubStore.getState().remoteState).toEqual({ from: 'living', ts: 0 });
  });

  it('ignores frames that are not hub messages and keeps handling later ones', async () => {
    await connectAsPlayer();
    const ws = latest();

    ws.receiveRaw('not json');
    ws.receiveRaw('[1,2,3]');
    ws.receiveRaw('"text"');
    ws.receiveRaw(new Uint8Array(8));
    ws.receive({ no: 'type' });
    ws.receive({ t: 'settings', category: 'lyrics', value: 'text' });
    ws.receive({ t: 'settings', category: '__proto__', value: { polluted: true } });
    ws.receive({ t: 'sync-config', config: 'all' });
    ws.receive({ t: 'command', action: 'queueAdd', args: 'x' });

    ws.receive({ t: 'devices', devices: [living, me] });
    expect(useHubStore.getState().devices).toEqual([living, me]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('does not store a broken settings value sent by the hub', async () => {
    start(true);
    latest().open();
    await flush();
    const before = useAuthStore.getState().lyricsSources;
    const staticOnly = useAuthStore.getState().lyricsStaticOnly;

    latest().receive({
      t: 'welcome',
      devices: [{ ...me, active: true }],
      syncConfig: { lyrics: true, playback: true },
      settings: {
        lyrics: { lyricsSources: [null], lyricsStaticOnly: !staticOnly },
        playback: { crossfadeSecs: 1e9, pauseResumeFadeSecs: -5 },
      },
    });
    await flush();

    const auth = useAuthStore.getState();
    expect(auth.lyricsSources).toEqual(before);
    expect(auth.lyricsSources.some(s => s.enabled)).toBe(before.some(s => s.enabled));
    expect(auth.crossfadeSecs).toBeLessThanOrEqual(10);
    expect(auth.pauseResumeFadeSecs).toBeGreaterThan(0);
    // The well-formed value in the same message is still adopted.
    expect(auth.lyricsStaticOnly).toBe(!staticOnly);
  });

  it('as the player, saves the queue on a yield and reports it saved', async () => {
    await connectAsPlayer();

    latest().receive({ t: 'yield', to: 'living' });
    await flush();

    expect(savePlayQueueMock).toHaveBeenCalled();
    expect(yieldedSent()).toEqual([expect.objectContaining({ to: 'living', ok: true })]);
  });

  it('reports a yield as not saved while every queue save is held', async () => {
    // Back under hub control with another device playing: the shared queue is still loading here,
    // so nothing is saved. A yield that arrives now must not be answered as saved.
    getPlayQueueMock.mockReturnValueOnce(new Promise(() => {}));
    start(false);
    FakeSocket.all[0].open();
    rejoinHub('join');
    latest().open();
    await flush();
    latest().receive({ t: 'welcome', devices: [living, me], state: { from: 'living', trackId: 'shared1', playing: true } });
    await flush();

    latest().receive({ t: 'yield', to: 'living' });
    await flush();

    expect(savePlayQueueMock).not.toHaveBeenCalled();
    expect(yieldedSent()).toEqual([
      expect.objectContaining({ to: 'living', ok: false, reason: 'queue_save_failed' }),
    ]);
  });
});
