import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';

const mocks = vi.hoisted(() => ({
  loadScopedArtist: vi.fn(),
  loadIndexArtist: vi.fn(),
  getLocalRatings: vi.fn(),
  putLocalRatings: vi.fn(),
  connection: { status: 'connected' },
}));

vi.mock('@/lib/library/loadArtistDetailMultiScope', () => ({
  tryLoadArtistDetailMultiScope: mocks.loadScopedArtist,
}));
vi.mock('@/lib/library/artistPersonalTopSongs', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/artistPersonalTopSongs')>(),
  loadArtistPersonalTopSongs: async () => [],
}));
vi.mock('@/lib/api/subsonicRatings', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/subsonicRatings')>(),
  getLocalEntityUserRatings: mocks.getLocalRatings,
  putLocalEntityUserRatings: mocks.putLocalRatings,
}));
vi.mock('@/lib/network/subsonicNetworkGuard', () => ({ shouldAttemptSubsonicForServer: () => true }));
vi.mock('@/lib/api/subsonicArtists');
vi.mock('@/lib/api/subsonicSearch');
vi.mock('@/features/offline', () => ({
  loadArtistFromLibraryIndex: mocks.loadIndexArtist,
  loadArtistFromLocalPlayback: vi.fn(),
  offlineLocalBrowseEnabled: () => false,
  useOfflineBrowseContext: () => ({ active: false }),
}));
vi.mock('@/lib/hooks/useConnectionStatus', () => ({ useConnectionStatus: () => mocks.connection }));

import { getArtistForServer, getArtistInfoForServer, getTopSongsForServer } from '@/lib/api/subsonicArtists';
import { searchForServer } from '@/lib/api/subsonicSearch';
import { entityUserRatingKey } from '@/lib/api/subsonicRatings';
import { useArtistDetailData } from './useArtistDetailData';

const REF = { serverId: 'srv-1', entityKind: 'artist' as const, entityId: 'art-1' };

function cachedRating(rating: number | null) {
  mocks.getLocalRatings.mockResolvedValue(
    new Map(rating === null ? [] : [[entityUserRatingKey(REF), rating]]),
  );
}

function serverArtist(userRating?: number) {
  return { artist: { id: 'art-1', name: 'Artist', serverId: 'srv-1', userRating }, albums: [] };
}

function openArtistPage() {
  return renderHook(() => useArtistDetailData('art-1'), {
    wrapper: ({ children }: { children: React.ReactNode }) => React.createElement(MemoryRouter, null, children),
  });
}

describe('useArtistDetailData — artist rating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection = { status: 'connected' };
    // The index row never carries a rating: the artist table has no such column.
    mocks.loadScopedArtist.mockResolvedValue({
      artist: { id: 'art-1', name: 'Artist', serverId: 'srv-1' },
      albums: [],
      appearsOnAlbums: [],
      topSongs: [],
    });
    cachedRating(null);
    vi.mocked(getArtistForServer).mockResolvedValue(serverArtist());
    vi.mocked(getArtistInfoForServer).mockResolvedValue({});
    vi.mocked(getTopSongsForServer).mockResolvedValue([]);
    vi.mocked(searchForServer).mockResolvedValue({ songs: [], albums: [], artists: [] });
    useAuthStore.setState({
      activeServerId: 'srv-1',
      servers: [{ id: 'srv-1', name: 'S1', url: 'https://s1.test', username: 'u', password: 'p' }],
      favoritesOfflineEnabled: false,
      musicFoldersByServer: { 'srv-1': [{ id: 'lib-a', name: 'A' }] },
      libraryBrowseServerIds: ['srv-1'],
      libraryBrowseSelectionByServer: { 'srv-1': ['lib-a'] },
      libraryBrowseScopeVersion: 0,
      audiomuseNavidromeByServer: {},
    });
  });

  it('shows the rating saved on this device before the server has answered', async () => {
    cachedRating(2);
    vi.mocked(getArtistForServer).mockReturnValue(new Promise(() => {}));

    const { result } = openArtistPage();

    await waitFor(() => expect(result.current.artist?.userRating).toBe(2));
  });

  it('shows a rating only the server knows and keeps it for the next visit', async () => {
    vi.mocked(getArtistForServer).mockResolvedValue(serverArtist(4));

    const { result } = openArtistPage();

    await waitFor(() => expect(result.current.artist?.userRating).toBe(4));
    expect(getArtistForServer).toHaveBeenCalledWith('srv-1', 'art-1');
    expect(mocks.putLocalRatings).toHaveBeenCalledWith([{ ...REF, rating: 4 }]);
  });

  it('clears a saved rating that was removed on the server', async () => {
    cachedRating(3);

    const { result } = openArtistPage();

    await waitFor(() => expect(mocks.putLocalRatings).toHaveBeenCalledWith([{ ...REF, rating: 0 }]));
    expect(result.current.artist?.userRating).toBe(0);
  });

  it('does not let a late server answer undo a rating the user just gave', async () => {
    let answer: (value: ReturnType<typeof serverArtist>) => void = () => {};
    vi.mocked(getArtistForServer).mockReturnValue(new Promise(resolve => { answer = resolve; }));

    const { result } = openArtistPage();
    await waitFor(() => expect(getArtistForServer).toHaveBeenCalled());
    act(() => result.current.setArtist(a => (a ? { ...a, userRating: 5 } : a)));
    await act(async () => answer(serverArtist(1)));

    expect(result.current.artist?.userRating).toBe(5);
    expect(mocks.putLocalRatings).not.toHaveBeenCalled();
  });

  it('keeps the saved rating when the server cannot be reached', async () => {
    cachedRating(2);
    vi.mocked(getArtistForServer).mockRejectedValue(new Error('timeout'));

    const { result } = openArtistPage();

    await waitFor(() => expect(getArtistForServer).toHaveBeenCalled());
    await waitFor(() => expect(result.current.artist?.userRating).toBe(2));
    expect(mocks.putLocalRatings).not.toHaveBeenCalled();
  });

  it('uses the saved rating without asking the server while disconnected', async () => {
    cachedRating(2);
    mocks.connection = { status: 'disconnected' };
    mocks.loadScopedArtist.mockResolvedValue(null);
    mocks.loadIndexArtist.mockResolvedValue({
      artist: { id: 'art-1', name: 'Artist', serverId: 'srv-1' }, albums: [], appearsOnAlbums: [],
    });
    useAuthStore.setState({
      favoritesOfflineEnabled: true,
      libraryBrowseSelectionByServer: { 'srv-1': [] },
    });

    const { result } = openArtistPage();

    await waitFor(() => expect(result.current.artist?.userRating).toBe(2));
    expect(getArtistForServer).not.toHaveBeenCalled();
  });
});
