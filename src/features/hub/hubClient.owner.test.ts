import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@/lib/media/trackTypes';

const { getPlayQueueMock, savePlayQueueMock } = vi.hoisted(() => ({
  getPlayQueueMock: vi.fn(),
  savePlayQueueMock: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock('./hubServerKeys', () => ({ currentServerKeys: () => Promise.resolve(['key']), currentServerName: () => undefined }));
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
// The player looks the requested tracks up in its library; here every id is known except "unknown".
vi.mock('@/features/playback/store/queueTrackResolver', async importOriginal => ({
  ...(await importOriginal<object>()),
  resolveBatch: vi.fn(async () => undefined),
  getCachedTrack: (ref: { trackId: string }) =>
    ref.trackId === 'unknown'
      ? undefined
      : { id: ref.trackId, title: ref.trackId, artist: 'A', album: 'X', albumId: 'X', duration: 100, serverId: 'srv' },
}));

import { usePlayerStore } from '@/features/playback/store/playerStore';
import { usePlayQueueSyncSettingsStore } from '@/features/playback/store/playQueueSyncSettingsStore';
import { useAuthStore } from '@/store/authStore';
import { resetAllStores } from '@/test/helpers/storeReset';
import { onInvoke } from '@/test/mocks/tauri';
import { clearAllQueuePushFailures, resumeIdleQueuePull } from '@/features/playback/store/queuePlaybackIdle';
import { getIsAudioPaused, setIsAudioPaused } from '@/features/playback/store/engineState';
import { preparePausedRestoreOnStartup } from '@/features/playback/store/pausedRestorePrepare';
import { startHubClient } from './hubClient';
import { applyServerPlayQueue } from '@/features/playback/store/applyServerPlayQueue';
import { useHubStore } from './hubStore';
import { hubSession } from './hubSession';

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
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
}

const latest = () => FakeSocket.all[FakeSocket.all.length - 1];
const flush = () => vi.advanceTimersByTimeAsync(0);
const song = (id: string) => ({ id, title: id, artist: 'A', album: 'X', albumId: 'X', duration: 100 });
const track = (id: string): Track => ({ ...song(id), serverId: 'srv' });
const queueIds = () => usePlayerStore.getState().queueItems.map(r => r.trackId);
const commands = () => latest().sent.filter(m => m.t === 'command');
const signals = () => latest().sent.filter(m => m.t === 'queue-changed').length;

async function connect(devices: unknown[], state: unknown) {
  useHubStore.setState({ enabled: true, url: 'http://hub.local:5533', token: 'tok', deviceId: 'desk-me', joined: true });
  const stop = startHubClient();
  latest().open();
  await flush();
  latest().receive({ t: 'welcome', devices, state });
  await vi.advanceTimersByTimeAsync(5_000);
  savePlayQueueMock.mockClear();
  latest().sent.length = 0;
  return stop;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetAllStores();
  FakeSocket.all = [];
  getPlayQueueMock.mockReset();
  savePlayQueueMock.mockClear();
  vi.stubGlobal('WebSocket', FakeSocket);
  usePlayQueueSyncSettingsStore.setState({ enabled: true });
  useAuthStore.setState({ activeServerId: 'srv' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('hub client: a remote sends its queue edits to the player', () => {
  let stop: () => void;
  const living = { id: 'living', name: 'Living room', kind: 'desktop', active: true };
  const me = { id: 'desk-me', name: 'Desk', kind: 'desktop', active: false };

  beforeEach(async () => {
    getPlayQueueMock.mockResolvedValue({ songs: ['a', 'b', 'c'].map(song), current: 'a', position: 0 });
    usePlayerStore.setState({ queueItems: [{ serverId: 'srv', trackId: 'a' }], queueIndex: 0, currentTrack: track('a'), isPlaying: false });
    stop = await connect([living, me], { from: 'living', trackId: 'a', playing: true });
    expect(queueIds()).toEqual(['a', 'b', 'c']); // caught up with the shared queue
  });
  afterEach(() => stop());

  it('the transport buttons control the player, not this device', async () => {
    const player = usePlayerStore.getState();
    player.togglePlay();
    player.next();
    player.previous();
    player.setVolume(0.35);
    await vi.advanceTimersByTimeAsync(500);

    expect(commands().map(m => [m.to, m.action])).toEqual([
      ['living', 'toggle'],
      ['living', 'next'],
      ['living', 'prev'],
      ['living', 'volume'],
    ]);
    // Nothing played or changed here: the buttons only sent commands.
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('a');
    expect(useHubStore.getState().remoteState?.playing).toBe(false);
  });

  it('a track end here moves nothing on the player', async () => {
    usePlayerStore.getState().next(false);
    await flush();
    expect(commands()).toEqual([]);
  });

  it('adding tracks sends them to the player and saves nothing here', async () => {
    usePlayerStore.getState().enqueue([track('d'), track('e')]);
    usePlayerStore.getState().playNext([track('f')]);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(commands().map(m => [m.to, m.action, (m.args as { mode: string; ids: string[] }).mode, (m.args as { ids: string[] }).ids]))
      .toEqual([['living', 'queueAdd', 'end', ['d', 'e']], ['living', 'queueAdd', 'next', ['f']]]);
    expect(queueIds()).toEqual(['a', 'b', 'c']);
    expect(savePlayQueueMock).not.toHaveBeenCalled();
    expect(signals()).toBe(0);
  });

  it('a move shows here at once, goes to the player, and is not saved here', async () => {
    usePlayerStore.getState().reorderQueue(2, 1);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(queueIds()).toEqual(['a', 'c', 'b']);
    expect(commands()).toEqual([expect.objectContaining({ action: 'moveQueue', args: { from: 2, to: 1, trackId: 'c' } })]);
    expect(savePlayQueueMock).not.toHaveBeenCalled();
    expect(signals()).toBe(0);
  });

  it('under hub control a background pull takes the queue but does not load the engine', async () => {
    vi.mocked(preparePausedRestoreOnStartup).mockClear();
    setIsAudioPaused(true); // the engine still holds the old current track, paused
    getPlayQueueMock.mockResolvedValue({ songs: ['x', 'y'].map(song), current: 'y', position: 5_000 });
    resumeIdleQueuePull();
    clearAllQueuePushFailures();
    expect(await applyServerPlayQueue('srv', { mode: 'idle', preferServerPosition: true })).toBe('applied');

    expect(queueIds()).toEqual(['x', 'y']);
    expect(preparePausedRestoreOnStartup).not.toHaveBeenCalled();
    // The engine no longer holds the current track, so a later takeover must load it (cold).
    expect(getIsAudioPaused()).toBe(false);
  });

  it('when the player cleared its queue, the signal clears it here too', async () => {
    getPlayQueueMock.mockResolvedValue({ songs: [] });
    latest().receive({ t: 'queue-changed' });
    await vi.advanceTimersByTimeAsync(2_000);

    expect(queueIds()).toEqual([]);
    expect(savePlayQueueMock).not.toHaveBeenCalled();
    expect(signals()).toBe(0);
  });

  it('becoming the player through a takeover saves nothing before the handed-over queue is loaded', async () => {
    let answer!: (v: unknown) => void;
    getPlayQueueMock.mockReturnValueOnce(new Promise(r => { answer = r; }));
    usePlayerStore.setState({ isPlaying: true, resume: vi.fn(), seek: vi.fn() });
    latest().receive({
      t: 'takeover', from: 'living', fresh: false, ageMs: 0, server: [],
      state: { from: 'living', trackId: 'x', positionSec: 30, playing: true },
    });
    // The hub names this device the player right after the takeover message.
    latest().receive({ t: 'devices', devices: [{ ...living, active: false }, { ...me, active: true }] });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(savePlayQueueMock).not.toHaveBeenCalled();

    answer({ songs: ['x', 'y'].map(song), current: 'x', position: 30_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(queueIds()).toEqual(['x', 'y']);
    for (const call of savePlayQueueMock.mock.calls) expect(call[0]).toEqual(['x', 'y']);
  });

  it('while the hub applies something here, player actions stay on this device', async () => {
    hubSession.forceLocal = true;
    try {
      usePlayerStore.getState().toggleRepeat();
    } finally {
      hubSession.forceLocal = false;
    }
    await vi.advanceTimersByTimeAsync(500);

    expect(usePlayerStore.getState().repeatMode).toBe('all');
    expect(commands()).toEqual([]);
  });

  it('a takeover counts as caught up: edits made here afterwards are saved and signalled', async () => {
    // Rejoined, but the shared queue has not loaded here yet: every save is held.
    hubSession.queueBehind = true;
    latest().receive({
      t: 'takeover', from: 'living', fresh: false, ageMs: 0, server: [],
      state: { from: 'living', trackId: 'a', positionSec: 0, playing: false },
    });
    latest().receive({ t: 'devices', devices: [{ ...living, active: false }, { ...me, active: true }] });
    await vi.advanceTimersByTimeAsync(2_000);
    latest().sent.length = 0;

    usePlayerStore.getState().enqueue([track('d')]);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(queueIds()).toEqual(['a', 'b', 'c', 'd']);
    expect(signals()).toBeGreaterThan(0);
  });

  it('removing, clearing and undo go to the player as well', async () => {
    usePlayerStore.getState().removeTrack(1);
    usePlayerStore.getState().clearQueueExceptCurrent();
    usePlayerStore.getState().undoLastQueueEdit();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(commands().map(m => [m.action, m.args])).toEqual([
      ['removeQueue', { i: [1], id: ['b'] }],
      ['clearQueueExceptCurrent', null],
      ['undoQueue', null],
    ]);
    expect(savePlayQueueMock).not.toHaveBeenCalled();
  });
});

describe('hub client: the player applies queue edits from remotes and saves them', () => {
  let stop: () => void;
  const phone = { id: 'phone', name: 'Phone', kind: 'mobile', active: false };
  const me = { id: 'desk-me', name: 'Desk', kind: 'desktop', active: true };

  beforeEach(async () => {
    getPlayQueueMock.mockResolvedValue({ songs: [] });
    usePlayerStore.setState({
      queueItems: ['a', 'b', 'c'].map(trackId => ({ serverId: 'srv', trackId })),
      queueIndex: 0,
      currentTrack: track('a'),
      isPlaying: false,
    });
    stop = await connect([phone, me], { from: 'desk-me', trackId: 'a', playing: false });
  });
  afterEach(() => stop());

  const lastSaved = () => savePlayQueueMock.mock.calls[savePlayQueueMock.mock.calls.length - 1]?.[0];

  it('an add in two parts lands once both are in, then is saved and signalled', async () => {
    latest().receive({ t: 'command', from: 'phone', action: 'queueAdd', args: { batch: 'x', part: 1, parts: 2, mode: 'end', at: 0, ids: ['f'] } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(queueIds()).toEqual(['a', 'b', 'c']);

    latest().receive({ t: 'command', from: 'phone', action: 'queueAdd', args: { batch: 'x', part: 0, parts: 2, mode: 'end', at: 0, ids: ['d', 'unknown', 'e'] } });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(queueIds()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(lastSaved()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(signals()).toBeGreaterThan(0);
  });

  it('clearing from a remote saves the empty queue right away and signals', async () => {
    onInvoke('audio_stop', () => undefined); // clearing stops the engine
    latest().receive({ t: 'command', from: 'phone', action: 'clearQueue', args: null });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(queueIds()).toEqual([]);
    expect(lastSaved()).toEqual([]);
    expect(signals()).toBe(1);
  });

  it('an empty queue that was never filled here does not wipe the shared one', async () => {
    usePlayerStore.setState({ queueItems: [], queueIndex: 0, currentTrack: null });
    await vi.advanceTimersByTimeAsync(2_000); // that was a clear and is saved; now the queue stays empty
    savePlayQueueMock.mockClear();
    latest().sent.length = 0;
    usePlayerStore.setState({ queueItems: [] }); // a new (still empty) array, as a fresh start makes
    await vi.advanceTimersByTimeAsync(2_000);

    expect(savePlayQueueMock).not.toHaveBeenCalled();
    expect(signals()).toBe(0);
  });

  it('a remote edit that changes nothing here still signals, so the remote drops what it showed', async () => {
    latest().receive({ t: 'command', from: 'phone', action: 'moveQueueItems', args: { i: [1], id: ['gone'], gap: 0 } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(queueIds()).toEqual(['a', 'b', 'c']);
    expect(signals()).toBe(1);
  });

  it('a large move arrives as runs of positions', async () => {
    latest().receive({ t: 'command', from: 'phone', action: 'moveQueueItems', args: { r: [[1, 2]], gap: 0 } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(queueIds()).toEqual(['b', 'c', 'a']);
  });

  it('undo from a remote restores the queue but keeps the playing track', async () => {
    usePlayerStore.setState({ isPlaying: true });
    latest().receive({ t: 'command', from: 'phone', action: 'clearQueueExceptCurrent', args: null });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(queueIds()).toEqual(['a']);
    // Meanwhile the player moved on to a track that the snapshot does not hold.
    usePlayerStore.setState({ queueItems: [{ serverId: 'srv', trackId: 'z' }], queueIndex: 0, currentTrack: track('z') });
    latest().receive({ t: 'command', from: 'phone', action: 'undoQueue', args: null });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(queueIds()).toEqual(['z', 'a', 'b', 'c']);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('z');
  });

  it('a removal finds its track even after the queue moved, and a stale move is dropped', async () => {
    latest().receive({ t: 'command', from: 'phone', action: 'removeQueue', args: { i: [0], id: ['c'] } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(queueIds()).toEqual(['a', 'b']);

    latest().receive({ t: 'command', from: 'phone', action: 'moveQueueItems', args: { i: [1], id: ['c'], gap: 0 } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(queueIds()).toEqual(['a', 'b']);
    expect(lastSaved()).toEqual(['a', 'b']);
  });
});

describe('hub client: a phone or TV keeps its own volume', () => {
  let stop: () => void;
  const tv = { id: 'tv', name: 'Living room TV', kind: 'tv', active: true, fixedVolume: true };
  const me = { id: 'desk-me', name: 'Desk', kind: 'desktop', active: false };

  beforeEach(async () => {
    getPlayQueueMock.mockResolvedValue({ songs: ['a'].map(song), current: 'a', position: 0 });
    usePlayerStore.setState({ queueItems: [{ serverId: 'srv', trackId: 'a' }], queueIndex: 0, currentTrack: track('a'), isPlaying: false, volume: 0.5 });
    stop = await connect([tv, me], { from: 'tv', trackId: 'a', playing: true, volume: 0.8 });
  });
  afterEach(() => stop());

  it('sends no volume command and leaves both levels as they are', async () => {
    usePlayerStore.getState().setVolume(0.2);
    usePlayerStore.getState().togglePlay();
    await vi.advanceTimersByTimeAsync(500);

    expect(commands().map(m => m.action)).toEqual(['toggle']);
    expect(useHubStore.getState().remoteState?.volume).toBe(0.8);
    expect(usePlayerStore.getState().volume).toBe(0.5);
  });
});
