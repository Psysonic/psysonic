import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTrack } from '@/test/helpers/factories';

const scrobbleSong = vi.hoisted(() => vi.fn(async () => null as unknown));
const dispatchScrobble = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('@/lib/api/subsonicScrobble', () => ({
  scrobbleSong,
}));

vi.mock('@/music-network', () => ({
  getMusicNetworkRuntimeOrNull: () => ({ dispatchScrobble }),
}));

vi.mock('@/features/playback/utils/playback/playbackServer', () => ({
  playbackProfileIdForTrack: (track: { serverId?: string }, ref?: { serverId?: string }) =>
    ref?.serverId ?? track.serverId ?? '',
}));

import { submitTrackScrobble } from './submitTrackScrobble';
import { usePlayerStore } from './playerStore';
import { useScrobbleExclusionStore } from '@/store/scrobbleExclusionStore';

beforeEach(() => {
  scrobbleSong.mockClear();
  scrobbleSong.mockResolvedValue(null);
  dispatchScrobble.mockClear();
  usePlayerStore.setState({ playStatsOverrides: {} });
});

describe('submitTrackScrobble', () => {
  it('sends the play to the owning server and Music Network', () => {
    const track = makeTrack({ id: 't1', title: 'Song', artist: 'A', album: 'B', duration: 200, serverId: 'srv-a' });
    submitTrackScrobble(track, 'srv-queue', 1234);

    expect(scrobbleSong).toHaveBeenCalledWith('t1', 1234, 'srv-queue', expect.any(Function));
    expect(dispatchScrobble).toHaveBeenCalledWith({
      title: 'Song',
      artist: 'A',
      album: 'B',
      duration: 200,
      timestamp: 1234,
    });
  });

  it('forwards structured track.artists to Music Network and omits artists when absent', () => {
    const collab = makeTrack({
      id: 't2',
      title: 'Collab',
      artist: 'Alice, Bob',
      artists: [{ id: 'a1', name: 'Alice' }, { id: 'a2', name: 'Bob' }],
      album: 'Album',
      duration: 210,
      serverId: 'srv-a',
    });
    submitTrackScrobble(collab, 'srv-a', 5678);

    expect(dispatchScrobble).toHaveBeenCalledWith({
      title: 'Collab',
      artist: 'Alice, Bob',
      artists: ['Alice', 'Bob'],
      album: 'Album',
      duration: 210,
      timestamp: 5678,
    });

    const malformed = makeTrack({
      id: 't3',
      title: 'Malformed',
      artist: 'Alice feat. Bob',
      artists: [{ id: 'a1' }, { id: 'a2', name: 'Bob' }],
      album: 'Album',
      duration: 180,
      serverId: 'srv-a',
    });
    submitTrackScrobble(malformed, 'srv-a', 9999);

    expect(dispatchScrobble).toHaveBeenLastCalledWith({
      title: 'Malformed',
      artist: 'Alice feat. Bob',
      album: 'Album',
      duration: 180,
      timestamp: 9999,
    });
  });

  it('shows the play on rows that are already on screen before the server answers', () => {
    const track = makeTrack({ id: 't1', serverId: 'srv-a' });
    submitTrackScrobble(track, 'srv-queue', 1234);

    const overrides = usePlayerStore.getState().playStatsOverrides;
    expect(overrides['srv-queue:t1']?.played).toBe(new Date(1234).toISOString());
    // Rows without an owner stamp look the track up by its bare id.
    expect(overrides.t1?.played).toBe(new Date(1234).toISOString());
    // The count is the server's, so nothing is guessed for it here.
    expect(overrides['srv-queue:t1']?.playCount).toBeUndefined();
  });

  it('takes the count the server reports without dropping the timestamp', async () => {
    scrobbleSong.mockResolvedValue({ playCount: 7, played: '2026-09-10T12:00:00.000Z' });
    const track = makeTrack({ id: 't1', serverId: 'srv-a' });

    submitTrackScrobble(track, 'srv-queue', 1234);
    await vi.waitFor(() => {
      expect(usePlayerStore.getState().playStatsOverrides['srv-queue:t1']?.playCount).toBe(7);
    });

    expect(usePlayerStore.getState().playStatsOverrides['srv-queue:t1']?.played)
      .toBe('2026-09-10T12:00:00.000Z');
  });

  it('keeps the local timestamp when the server reports no statistics', async () => {
    const track = makeTrack({ id: 't1', serverId: 'srv-a' });
    submitTrackScrobble(track, 'srv-queue', 1234);
    await Promise.resolve();

    expect(usePlayerStore.getState().playStatsOverrides['srv-queue:t1']).toEqual({
      played: new Date(1234).toISOString(),
    });
  });
});

describe('a play of an excluded artist', () => {
  const track = makeTrack({ id: 't9', artist: 'Band', serverId: 'srv-a' });
  beforeEach(() => useScrobbleExclusionStore.setState({ artists: ['Band'], alsoOnServer: false }));
  afterEach(() => useScrobbleExclusionStore.setState({ artists: [], alsoOnServer: false }));

  it('still counts on the music server, unless that is excluded too', () => {
    submitTrackScrobble(track, 'srv-a', 1);
    expect(scrobbleSong).toHaveBeenCalledTimes(1);

    scrobbleSong.mockClear();
    usePlayerStore.setState({ playStatsOverrides: {} });
    useScrobbleExclusionStore.setState({ alsoOnServer: true });
    submitTrackScrobble(track, 'srv-a', 2);
    expect(scrobbleSong).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().playStatsOverrides).toEqual({});
  });
});
