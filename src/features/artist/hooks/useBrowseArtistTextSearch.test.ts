import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { raceBrowseWithLocalFallback } from '@/lib/library/browseTextSearch';
import { useBrowseArtistTextSearch } from './useBrowseArtistTextSearch';

vi.mock('@/lib/library/browseTextSearch', () => ({
  BROWSE_TEXT_DEBOUNCE_NETWORK_MS: 0,
  BROWSE_TEXT_DEBOUNCE_RACE_MS: 0,
  browseRaceCountsArtists: vi.fn(),
  raceBrowseWithLocalFallback: vi.fn(),
  runLocalBrowseArtists: vi.fn(),
  runNetworkBrowseArtists: vi.fn(),
}));

vi.mock('@/features/offline', () => ({
  useOfflineBrowseContext: () => ({ active: false }),
}));

vi.mock('@/lib/library/libraryBrowseScope', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryBrowseScope')>()),
  getLibraryBrowseScope: () => ({ multiServer: false }),
}));

it('uses the canonical key for local track artist matches but not for network fallback', async () => {
  const artist = { id: '1', name: 'Die Ärzte', nameSort: 'ärzte' };
  const networkArtist = { ...artist, id: '2' };
  vi.mocked(raceBrowseWithLocalFallback)
    .mockResolvedValueOnce({ source: 'local', result: [artist], durationMs: 1 })
    .mockResolvedValueOnce({ source: 'network', result: [networkArtist], durationMs: 1 });

  const { result, rerender } = renderHook(
    ({ query }) => useBrowseArtistTextSearch(query, true, 'server', 'artists_browse', 'track'),
    { initialProps: { query: 'Ärzte' } },
  );
  await waitFor(() => expect(result.current.textSearchArtists).toEqual([artist]));
  expect(result.current.textSearchUsesIndexedSortKey).toBe(true);

  rerender({ query: 'Die' });
  await waitFor(() => expect(result.current.textSearchArtists).toEqual([networkArtist]));
  expect(result.current.textSearchUsesIndexedSortKey).toBe(false);
});
