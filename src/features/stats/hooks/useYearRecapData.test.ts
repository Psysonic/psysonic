import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/library', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api/library')>()),
  libraryGetPlayerStatsYearSummary: vi.fn(),
  libraryGetPlayerStatsHeatmap: vi.fn(),
  libraryGetPlayerStatsYearBounds: vi.fn(),
  libraryGetPlayerStatsYearRecap: vi.fn(),
  libraryLiveSearch: vi.fn(),
}));
vi.mock('@/features/stats/utils/recapSlides/artistImage', () => ({ resolveRecapArtistImage: () => Promise.resolve(null) }));

import {
  libraryGetPlayerStatsHeatmap,
  libraryGetPlayerStatsYearBounds,
  libraryGetPlayerStatsYearRecap,
  libraryGetPlayerStatsYearSummary,
  libraryLiveSearch,
} from '@/lib/api/library';
import { useYearRecapData } from '@/features/stats/hooks/useYearRecapData';
import { usePlayerStatsSourceStore } from '@/features/stats/source/usePlayerStatsSource';
import { useAuthStore } from '@/store/authStore';
import { useSharedStatsStore } from '@/store/sharedStatsStore';

const summary = {
  totalListenedSec: 600, sessionCount: 1, trackPlayCount: 3, uniqueTrackCount: 2, listeningDayCount: 1, fullCount: 3, partialCount: 0,
};
const bounds = { minYear: 2026, maxYear: 2026 };
const recap = {
  topArtists: [], topAlbums: [{ name: 'Album', secondary: 'Band', listenedSec: 600, playCount: 3 }], topTracks: [], topGenres: [],
  topArtistTracks: [], topArtistSessionCount: 0, hourlyPlayCounts: Array(24).fill(0) as number[], totalListenedSec: 600,
  longestSessionSec: 600, newArtistCount: 0, busiestDay: null,
};
const localRecap = {
  ...recap, topAlbums: [{ ...recap.topAlbums[0], serverId: 's1', albumId: 'local', coverArtId: null }], topTracks: [], losslessListenedSec: 5,
};

describe('useYearRecapData', () => {
  const read = vi.fn();
  beforeEach(() => {
    read.mockReset();
    usePlayerStatsSourceStore.setState({ choice: 'hub' });
    useSharedStatsStore.setState({ shared: { read, onArrived: () => () => {} }, failed: false });
    useAuthStore.setState({ activeServerId: 's1', servers: [] });
    vi.mocked(libraryGetPlayerStatsYearSummary).mockResolvedValue(summary);
    vi.mocked(libraryGetPlayerStatsHeatmap).mockResolvedValue([]);
    vi.mocked(libraryGetPlayerStatsYearBounds).mockResolvedValue(bounds);
    vi.mocked(libraryGetPlayerStatsYearRecap).mockResolvedValue(localRecap);
  });

  it('tells the year of all devices, with the cover of the same album in this library', async () => {
    read.mockImplementation((report: string) => Promise.resolve(report === 'recap' ? recap : { summary, heatmap: [], bounds }));
    vi.mocked(libraryLiveSearch).mockResolvedValue({
      artists: [], songs: [], source: 'local',
      albums: [
        { serverId: 's1', id: 'other', name: 'Album', artist: 'Another Band', coverArtId: 'c0' },
        { serverId: 's1', id: 'a1', name: 'album', artist: 'Band', coverArtId: 'c1' },
      ],
    } as unknown as Awaited<ReturnType<typeof libraryLiveSearch>>);
    const { result } = renderHook(() => useYearRecapData(2026, 1));
    await waitFor(() => expect(result.current.data?.source).toBe('hub'));
    expect(result.current.data?.recap.topAlbums[0]).toMatchObject({ serverId: 's1', albumId: 'a1', coverArtId: 'c1' });
    expect(result.current.data?.recap.losslessListenedSec).toBe(0);
  });

  it('tells the year of this device when the hub gives no numbers', async () => {
    read.mockRejectedValue(new Error('no answer'));
    const { result } = renderHook(() => useYearRecapData(2026, 1));
    await waitFor(() => expect(result.current.data?.source).toBe('local'));
    expect(result.current).toMatchObject({ loading: false, error: false });
    expect(result.current.data?.recap.topAlbums[0].albumId).toBe('local');
  });
});
