import { act, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubsonicArtist } from '@/lib/api/subsonicTypes';

const mocks = vi.hoisted(() => ({
  getLocalRatings: vi.fn(),
  putLocalRatings: vi.fn(),
  getArtistForServer: vi.fn(),
  setRating: vi.fn(async () => undefined),
}));

vi.mock('@/lib/api/subsonicRatings', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/subsonicRatings')>(),
  getLocalEntityUserRatings: mocks.getLocalRatings,
  putLocalEntityUserRatings: mocks.putLocalRatings,
}));
vi.mock('@/lib/api/subsonicArtists', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/subsonicArtists')>(),
  getArtistForServer: mocks.getArtistForServer,
}));
vi.mock('@/lib/api/subsonicStarRating', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/subsonicStarRating')>(),
  setRating: mocks.setRating,
}));
vi.mock('@/lib/network/subsonicNetworkGuard', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/network/subsonicNetworkGuard')>(),
  shouldAttemptSubsonicForServer: () => true,
}));
vi.mock('@/features/offline/hooks/useOfflineBrowseContext', () => ({
  useOfflineBrowseContext: () => ({ active: false }),
}));

import ContextMenu from '@/features/contextMenu/components/ContextMenu';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { entityUserRatingKey } from '@/lib/api/subsonicRatings';
import { useAuthStore } from '@/store/authStore';
import { makeServer } from '@/test/helpers/factories';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { resetAllStores } from '@/test/helpers/storeReset';

let serverId = '';

/** Artist rows from the local index carry no rating. */
const row = (id: string): SubsonicArtist => ({ id, name: `Artist ${id}`, serverId });
const refOf = (entityId: string) => ({ serverId, entityKind: 'artist' as const, entityId });

function savedRatings(ratings: Record<string, number>) {
  mocks.getLocalRatings.mockResolvedValue(new Map(
    Object.entries(ratings).map(([id, rating]) => [entityUserRatingKey(refOf(id)), rating]),
  ));
}

function openMenu(item: SubsonicArtist | SubsonicArtist[]) {
  usePlayerStore.getState().openContextMenu(
    100, 100, item as never, Array.isArray(item) ? 'multi-artist' : 'artist',
  );
  const { container } = renderWithProviders(<ContextMenu />);
  expect(container.querySelectorAll('.context-menu-rating-row .star')).toHaveLength(5);
  return {
    filled: () => container.querySelectorAll('.context-menu-rating-row .star.filled').length,
    clickStar: (n: number) => fireEvent.click(
      container.querySelectorAll('.context-menu-rating-row .star')[n - 1],
    ),
  };
}

describe('ContextMenu — artist rating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAllStores();
    const server = makeServer();
    serverId = useAuthStore.getState().addServer({
      name: server.name, url: server.url, username: server.username, password: server.password,
    });
    useAuthStore.getState().setActiveServer(serverId);
    useAuthStore.getState().setLoggedIn(true);
    useAuthStore.getState().setEntityRatingSupport(serverId, 'full');
    savedRatings({});
    mocks.getArtistForServer.mockResolvedValue({ artist: row('a1'), albums: [] });
  });

  it('shows the rating saved on this device', async () => {
    savedRatings({ a1: 2 });
    mocks.getArtistForServer.mockReturnValue(new Promise(() => {}));
    const menu = openMenu(row('a1'));
    await waitFor(() => expect(menu.filled()).toBe(2));
  });

  it('shows a rating only the server knows and saves it', async () => {
    mocks.getArtistForServer.mockResolvedValue({ artist: { ...row('a1'), userRating: 4 }, albums: [] });
    const menu = openMenu(row('a1'));
    await waitFor(() => expect(menu.filled()).toBe(4));
    expect(mocks.putLocalRatings).toHaveBeenCalledWith([{ ...refOf('a1'), rating: 4 }]);
  });

  it('keeps a rating given in the menu when an older server answer arrives', async () => {
    let answer: (value: unknown) => void = () => {};
    mocks.getArtistForServer.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    const menu = openMenu(row('a1'));
    await waitFor(() => expect(mocks.getArtistForServer).toHaveBeenCalled());
    menu.clickStar(5);
    await act(async () => answer({ artist: { ...row('a1'), userRating: 1 }, albums: [] }));
    expect(menu.filled()).toBe(5);
    expect(mocks.putLocalRatings).not.toHaveBeenCalled();
  });

  it('shows the common saved rating of several artists without asking the server for each', async () => {
    savedRatings({ a1: 3, a2: 3 });
    const menu = openMenu([row('a1'), row('a2')]);
    await waitFor(() => expect(menu.filled()).toBe(3));
    expect(mocks.getArtistForServer).not.toHaveBeenCalled();
  });
});
