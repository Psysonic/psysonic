import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryTrackDto } from '@/lib/api/library/dto';

const libraryScopeArtistDetailMock = vi.fn();

vi.mock('@/lib/api/library/scopeReads', () => ({
  libraryScopeArtistDetail: (...args: unknown[]) => libraryScopeArtistDetailMock(...args),
}));

import {
  loadArtistPersonalTopSongs,
  personalTopSongsFromLocal,
} from './artistPersonalTopSongs';
import { ARTIST_TOP_TRACKS_LIMIT } from './loadScopedArtistTopSongs';

function track(overrides: Partial<LibraryTrackDto> = {}): LibraryTrackDto {
  return {
    serverId: 'srv-1',
    id: 'trk-1',
    title: 'Track',
    album: 'Album',
    artist: 'Artist',
    artistId: 'art-1',
    durationSec: 180,
    syncedAt: 0,
    rawJson: {},
    ...overrides,
  };
}

function song(overrides: Record<string, unknown>): import('@/lib/api/subsonicTypes').SubsonicSong {
  return {
    id: 'song',
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    albumId: 'album-id',
    duration: 180,
    ...overrides,
  };
}

describe('personalTopSongsFromLocal', () => {
  it('keeps only played tracks, ordered by personal play count then recent play', () => {
    const result = personalTopSongsFromLocal([
      song({ id: 'unplayed', title: 'Unplayed' }),
      song({ id: 'tie-old', title: 'Tie Old', playCount: 3, played: '2026-01-01T00:00:00.000Z' }),
      song({ id: 'top', title: 'Top', playCount: 10, played: '2025-01-01T00:00:00.000Z' }),
      song({ id: 'tie-new', title: 'Tie New', playCount: 3, played: '2026-02-01T00:00:00.000Z' }),
      song({ id: 'played-only', title: 'Played Only', played: '2026-03-01T00:00:00.000Z' }),
    ]);

    expect(result.map(song => song.id)).toEqual([
      'top', 'tie-new', 'tie-old', 'played-only',
    ]);
  });

  it('caps the personal list at the artist top-tracks limit', () => {
    const songs = Array.from(
      { length: ARTIST_TOP_TRACKS_LIMIT + 5 },
      (_, index) => song({ id: `trk-${index}`, title: `Track ${index}`, playCount: index + 1 }),
    );

    expect(personalTopSongsFromLocal(songs)).toHaveLength(ARTIST_TOP_TRACKS_LIMIT);
  });
});

describe('loadArtistPersonalTopSongs', () => {
  beforeEach(() => {
    libraryScopeArtistDetailMock.mockReset();
  });

  it('reads the scoped artist tracks from the local index and maps them to songs', async () => {
    libraryScopeArtistDetailMock.mockResolvedValue({
      artist: { id: 'art-1', name: 'Artist' },
      albums: [],
      appearsOnAlbums: [],
      tracks: [
        track({ id: 'low', title: 'Low', playCount: 1 }),
        track({ id: 'unplayed', title: 'Unplayed', playCount: 0 }),
        track({ id: 'high', title: 'High', playCount: 8 }),
      ],
    });

    const result = await loadArtistPersonalTopSongs({
      scopes: [{ serverId: 'srv-1', libraryId: 'lib-a' }],
      serverId: 'srv-1',
      artistId: 'art-1',
    });

    expect(libraryScopeArtistDetailMock).toHaveBeenCalledWith('srv-1', {
      scopes: [{ serverId: 'srv-1', libraryId: 'lib-a' }],
      artistId: 'art-1',
      serverId: 'srv-1',
      topTracksLimit: ARTIST_TOP_TRACKS_LIMIT,
    });
    expect(result.map(song => song.id)).toEqual(['high', 'low']);
  });

  it('returns an empty list when the lookup fails or there is no scope', async () => {
    libraryScopeArtistDetailMock.mockRejectedValue(new Error('index unavailable'));

    await expect(loadArtistPersonalTopSongs({
      scopes: [{ serverId: 'srv-1', libraryId: null }],
      serverId: 'srv-1',
      artistId: 'art-1',
    })).resolves.toEqual([]);
    await expect(loadArtistPersonalTopSongs({
      scopes: [],
      serverId: 'srv-1',
      artistId: 'art-1',
    })).resolves.toEqual([]);
    expect(libraryScopeArtistDetailMock).toHaveBeenCalledTimes(1);
  });
});
