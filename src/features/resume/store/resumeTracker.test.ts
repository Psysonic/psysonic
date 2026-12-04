/**
 * Resume points through the real player store: a list started from its page,
 * a track of it played to the end, then the queue replaced by something else.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { withQueueSource, type QueueSource } from '@/features/playback/store/pendingQueueSource';
import { emitNaturalTrackEnd } from '@/features/playback/store/naturalTrackEnd';
import { usePrivateModeStore } from '@/features/privateMode/privateModeStore';
import { resetAllStores } from '@/test/helpers/storeReset';
import { makeTrack, makeTracks } from '@/test/helpers/factories';
import { onInvoke, registerDefaultCoverInvokeHandlers } from '@/test/mocks/tauri';
import { useAuthStore } from '@/store/authStore';
import type { Track } from '@/lib/media/trackTypes';
import { initResumeTracker, _resetResumeTrackerForTest } from './resumeTracker';
import { useResumePointsStore } from './resumePointsStore';
import { applyMappedQueue, applyMappedQueueProjection } from '@/features/playback/store/applyServerPlayQueue';
import type { PlayQueueResult } from '@/lib/api/subsonicPlayQueue';

// Keep the real queue/player/tracker graph, but do not bind a paused native
// engine or prefetch bytes during server restore.
vi.mock('@/features/playback/store/pausedRestorePrepare', () => ({
  preparePausedRestoreOnStartup: vi.fn(),
}));

const ALBUM: QueueSource = { kind: 'album', id: 'al-1' };
const PLAYLIST: QueueSource = { kind: 'playlist', id: 'pl-1' };

let stopTracker: () => void = () => {};

beforeEach(() => {
  resetAllStores();
  useResumePointsStore.setState({ points: [], session: null });
  usePrivateModeStore.getState().setActive(false);
  _resetResumeTrackerForTest();
  const id = useAuthStore.getState().addServer({
    name: 'T', url: 'https://resume.test', username: 'tester', password: 'p',
  });
  useAuthStore.getState().setActiveServer(id);
  registerDefaultCoverInvokeHandlers();
  onInvoke('audio_play', () => undefined);
  onInvoke('audio_stop', () => undefined);
  onInvoke('audio_seek', () => undefined);
  onInvoke('audio_get_state', () => ({ playing: false }));
  onInvoke('audio_update_replay_gain', () => undefined);
  onInvoke('discord_update_presence', () => undefined);
  stopTracker = initResumeTracker({ playlistName: () => 'Road mix' });
});

afterEach(() => {
  stopTracker();
  vi.restoreAllMocks();
});

async function playList(list: Track[], source?: QueueSource, index = 0) {
  const start = () => usePlayerStore.getState().playTrack(list[index]!, list, true, false, index);
  if (source) withQueueSource(source, start);
  else start();
  await vi.waitFor(() => {
    expect(usePlayerStore.getState().queueItems.map(ref => ref.trackId)).toEqual(list.map(t => t.id));
  });
  return list;
}

/** Play the current track to its end and let the queue move to the next one. */
async function finishCurrentTrack() {
  emitNaturalTrackEnd();
  const { queueItems, queueIndex } = usePlayerStore.getState();
  if (queueIndex >= queueItems.length - 1) return;
  usePlayerStore.getState().next(false);
  await vi.waitFor(() => expect(usePlayerStore.getState().queueIndex).toBe(queueIndex + 1));
}

describe('server queue replacement resume provenance', () => {
  it.each([
    { projection: false, playing: false },
    { projection: false, playing: true },
    { projection: true, playing: false },
    { projection: true, playing: true },
  ])('flushes A before B replaces it (projection=$projection, playing=$playing)', async ({ projection, playing }) => {
    const serverId = useAuthStore.getState().activeServerId!;
    const album = makeTracks(4, () => ({ album: 'Album A', albumId: ALBUM.id, serverId }));
    const list = projection ? [...album, makeTrack({ serverId: 'other', albumId: 'physical-other' })] : album;
    await playList(list, { ...ALBUM, serverId });
    await finishCurrentTrack();
    usePlayerStore.setState({ currentTime: 61, isPlaying: playing });
    const remoteTracks = makeTracks(3, () => ({ album: 'Album B', albumId: 'album-b', serverId, duration: 40 }));
    const remote: PlayQueueResult = { songs: remoteTracks, current: remoteTracks[1].id, position: 11_605 };
    const audioPlay = vi.fn();
    onInvoke('audio_play', audioPlay);

    if (projection) applyMappedQueueProjection(remoteTracks, remote, serverId);
    else applyMappedQueue(remoteTracks, remote, serverId, true, 0);

    // Immediate save must use the snapshot from BEFORE the atomic queue/source
    // update, not A's list identity combined with B's current track or slot.
    expect(useResumePointsStore.getState().points).toHaveLength(1);
    const saved = useResumePointsStore.getState().points[0];
    expect(saved).toMatchObject({
      kind: 'album', id: ALBUM.id, name: 'Album A', trackId: album[1].id,
      trackIndex: 1, trackCount: list.length, positionSec: 61, durationSec: 180,
      cover: { albumId: ALBUM.id, coverArt: album[1].coverArt },
    });
    expect(usePlayerStore.getState().queueSource).toBeNull();
    expect(useResumePointsStore.getState().session).toBeNull();
    if (playing && !projection) {
      await vi.waitFor(() => expect(audioPlay).toHaveBeenCalledWith(expect.objectContaining({ analysisTrackId: remoteTracks[1].id })));
    }
    expect(usePlayerStore.getState().currentTrack?.id).toBe(remoteTracks[1].id);

    usePlayerStore.setState({ currentTime: 22 });
    await finishCurrentTrack();
    await finishCurrentTrack();
    await playList(makeTracks(2, () => ({ albumId: 'new-album' })), { kind: 'album', id: 'new-album' });

    // Foreign progress/end events must neither overwrite nor remove A's point.
    expect(useResumePointsStore.getState().points).toEqual([saved]);
  });

  it('flushes the original index/count when projection preserves but shifts the current track', async () => {
    const serverId = useAuthStore.getState().activeServerId!;
    const other = makeTrack({ serverId: 'other', albumId: 'physical-other' });
    const album = makeTracks(2, () => ({ album: 'Album A', albumId: ALBUM.id, serverId }));
    await playList([...album, other], { ...ALBUM, serverId });
    await finishCurrentTrack();
    usePlayerStore.getState().playTrack(other, undefined, true, false, 2);
    await vi.waitFor(() => expect(usePlayerStore.getState().queueIndex).toBe(2));
    usePlayerStore.setState({ currentTime: 61 });
    // Reattaching after startup must retain a persisted qualified session and
    // snapshot the pre-projection queue, just as for uninterrupted playback.
    stopTracker();
    stopTracker = initResumeTracker({ playlistName: () => 'Road mix' });
    expect(useResumePointsStore.getState().session).toMatchObject({ id: ALBUM.id, qualified: true });
    const mapped = [...album, makeTrack({ serverId, albumId: 'album-b' })];

    applyMappedQueueProjection(mapped, { songs: mapped, current: mapped[0].id, position: 0 }, serverId);

    expect(usePlayerStore.getState().currentTrack?.id).toBe(other.id);
    expect(usePlayerStore.getState().queueIndex).toBe(3);
    expect(useResumePointsStore.getState().points[0]).toMatchObject({
      id: ALBUM.id, trackId: other.id, trackIndex: 2, trackCount: 3, positionSec: 61,
    });
    expect(usePlayerStore.getState().queueSource).toBeNull();
  });

  it.each([1, 2])('retains a playing album source through position/current-slot sync to slot %i', async index => {
    const serverId = useAuthStore.getState().activeServerId!;
    // A merged album may legitimately contain different physical album ids.
    const album = makeTracks(4, i => ({ album: 'Merged A', albumId: `physical-${i % 2}`, serverId }));
    await playList(album, { ...ALBUM, serverId });
    await finishCurrentTrack();
    usePlayerStore.setState({ currentTime: 61, isPlaying: true });
    const source = usePlayerStore.getState().queueSource;
    const audioPlay = vi.fn();
    onInvoke('audio_play', audioPlay);

    applyMappedQueue(album, { songs: album, current: album[index].id, position: 12_000 }, serverId, true, 0);

    if (index !== 1) {
      // Observe the real asynchronous playTrack replacement, not just the
      // immediate server-sync setState that precedes its source handoff.
      await vi.waitFor(() => expect(audioPlay).toHaveBeenCalledWith(expect.objectContaining({ analysisTrackId: album[index].id })));
    } else {
      expect(audioPlay).not.toHaveBeenCalled();
    }
    expect(usePlayerStore.getState().queueSource).toBe(source);
    expect(useResumePointsStore.getState().session).toMatchObject({ id: ALBUM.id, qualified: true });
    expect(useResumePointsStore.getState().points).toEqual([]);
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points[0]).toMatchObject({
      id: ALBUM.id, name: 'Merged A', trackId: album[index].id, trackIndex: index, trackCount: 4,
    });
  });
});

describe('server queue sync on a list that has only started', () => {
  it('keeps the point on its list when the server replaces the queue', async () => {
    const serverId = useAuthStore.getState().activeServerId!;
    const album = makeTracks(4, () => ({ album: 'Album A', albumId: ALBUM.id, serverId }));
    await playList(album, { ...ALBUM, serverId });
    usePlayerStore.setState({ currentTime: 33 });
    const remoteTracks = makeTracks(3, () => ({ album: 'Album B', albumId: 'album-b', serverId, duration: 40 }));

    applyMappedQueue(remoteTracks, { songs: remoteTracks, current: remoteTracks[1].id, position: 11_605 }, serverId, false, 0);

    const saved = useResumePointsStore.getState().points;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      kind: 'album', id: ALBUM.id, name: 'Album A', trackId: album[0].id, trackIndex: 0, trackCount: 4, positionSec: 33,
    });
    expect(useResumePointsStore.getState().session).toBeNull();

    // Progress of the server's queue must not touch A's point.
    usePlayerStore.setState({ currentTime: 20 });
    await finishCurrentTrack();
    expect(useResumePointsStore.getState().points).toEqual(saved);
  });

  it('keeps the list as the source when the server only moves the position', async () => {
    const serverId = useAuthStore.getState().activeServerId!;
    const album = makeTracks(4, () => ({ album: 'Album A', albumId: ALBUM.id, serverId }));
    await playList(album, { ...ALBUM, serverId });
    usePlayerStore.setState({ currentTime: 5 });
    const source = usePlayerStore.getState().queueSource;

    applyMappedQueue(album, { songs: album, current: album[1].id, position: 12_000 }, serverId, false, 0);

    expect(usePlayerStore.getState().queueSource).toBe(source);
    expect(useResumePointsStore.getState().session).toMatchObject({ id: ALBUM.id, qualified: true });
    await vi.waitFor(() => expect(usePlayerStore.getState().queueIndex).toBe(1));
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points[0]).toMatchObject({
      id: ALBUM.id, trackId: album[1].id, trackIndex: 1, trackCount: 4,
    });
  });
});

describe('resume points', () => {
  it('stores where an album was left once one of its tracks played to the end', async () => {
    const album = await playList(makeTracks(5, () => ({ album: 'Night Drive' })), ALBUM);
    await finishCurrentTrack();
    usePlayerStore.setState({ currentTime: 95 });

    await playList(makeTracks(2));

    const [point] = useResumePointsStore.getState().points;
    expect(point).toMatchObject({
      kind: 'album',
      id: 'al-1',
      name: 'Night Drive',
      trackId: album[1]!.id,
      trackIndex: 1,
      trackCount: 5,
      positionSec: 95,
    });
  });

  it('stores a point as soon as the first track of the list has played', async () => {
    const album = await playList(makeTracks(5, () => ({ album: 'Night Drive' })), ALBUM);
    usePlayerStore.setState({ currentTime: 12 });
    expect(useResumePointsStore.getState().session?.qualified).toBe(true);

    await playList(makeTracks(2));

    expect(useResumePointsStore.getState().points[0]).toMatchObject({
      kind: 'album', id: 'al-1', name: 'Night Drive', trackId: album[0]!.id, trackIndex: 0, positionSec: 12,
    });
  });

  it('leaves no point when the list was replaced before it played', async () => {
    await playList(makeTracks(3));
    usePlayerStore.setState({ currentTime: 120 });
    await playList(makeTracks(5), ALBUM);
    expect(useResumePointsStore.getState().session?.qualified).toBe(false);
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points).toEqual([]);
  });

  it('keeps the track and second of a list when another list takes over', async () => {
    const first = await playList(makeTracks(4, () => ({ album: 'First' })), ALBUM);
    usePlayerStore.setState({ currentTime: 42 });
    const second = await playList(makeTracks(3), PLAYLIST);
    usePlayerStore.setState({ currentTime: 7 });
    await playList(makeTracks(2));

    const points = useResumePointsStore.getState().points;
    expect(points.find(p => p.kind === 'album')).toMatchObject({
      id: ALBUM.id, name: 'First', trackId: first[0]!.id, trackIndex: 0, positionSec: 42,
    });
    expect(points.find(p => p.kind === 'playlist')).toMatchObject({
      id: PLAYLIST.id, name: 'Road mix', trackId: second[0]!.id, trackIndex: 0, positionSec: 7,
    });
  });

  it('ignores progress of radio', async () => {
    await playList(makeTracks(4), ALBUM);
    usePlayerStore.setState({ currentRadio: { id: 'r', name: 'r', streamUrl: 'http://x' } as never, currentTime: 30 });
    expect(useResumePointsStore.getState().session?.qualified).toBe(false);
  });

  it('names a playlist point after the playlist', async () => {
    await playList(makeTracks(4), PLAYLIST);
    await finishCurrentTrack();
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points[0]).toMatchObject({ kind: 'playlist', name: 'Road mix' });
  });

  it('keeps the last position when the queue is stopped and cleared', async () => {
    await playList(makeTracks(4), ALBUM);
    await finishCurrentTrack();
    usePlayerStore.setState({ currentTime: 61 });
    usePlayerStore.getState().clearQueue();
    expect(useResumePointsStore.getState().points[0]?.positionSec).toBe(61);
  });

  it('removes the point once the list has run to its last track', async () => {
    useResumePointsStore.setState({
      points: [{
        kind: 'album', id: 'al-1', serverKey: 'resume.test', name: 'Night Drive', trackId: 'x',
        trackIndex: 0, trackCount: 2, positionSec: 10, durationSec: 180, cover: {}, updatedAt: 1,
      }],
    });
    await playList(makeTracks(2), ALBUM);
    await finishCurrentTrack();
    await finishCurrentTrack();
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points).toEqual([]);
  });

  it('starts no session for a list played in random order', async () => {
    await playList(makeTracks(4), { ...PLAYLIST, shuffled: true });
    expect(useResumePointsStore.getState().session).toBeNull();
    await finishCurrentTrack();
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points).toEqual([]);
  });

  it('records nothing in private mode', async () => {
    await playList(makeTracks(4), ALBUM);
    await finishCurrentTrack();
    usePrivateModeStore.getState().setActive(true);
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points).toEqual([]);
  });

  it('treats a list continued from its point as already qualified', async () => {
    const album = makeTracks(5);
    await playList(album, ALBUM);
    await finishCurrentTrack();
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points).toHaveLength(1);

    // Resume at track 2 and leave again before it ends: the point moves with it.
    await playList(album, ALBUM, 1);
    expect(useResumePointsStore.getState().session?.qualified).toBe(true);
    usePlayerStore.setState({ currentTime: 30 });
    await playList(makeTracks(2));
    expect(useResumePointsStore.getState().points[0]).toMatchObject({ trackIndex: 1, positionSec: 30 });
  });
});
