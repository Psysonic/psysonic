import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { SubsonicAlbum } from '@/lib/api/subsonicTypes';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';

const { artistInfoMock, artistMock, readCacheMock, writeCacheMock, primeMock, sonicPicksMock, navigateToArtistMock } = vi.hoisted(() => ({
  artistInfoMock: vi.fn(),
  artistMock: vi.fn(),
  readCacheMock: vi.fn(),
  writeCacheMock: vi.fn(),
  primeMock: vi.fn(),
  sonicPicksMock: vi.fn(),
  navigateToArtistMock: vi.fn(),
}));

vi.mock('@/features/home/utils/becauseYouLikeSonicPicks', () => ({
  resolveSonicPicks: sonicPicksMock,
}));

vi.mock('@/lib/api/subsonicArtists', () => ({
  getArtistInfoForServer: artistInfoMock,
  getArtistForServer: artistMock,
}));
vi.mock('@/features/home/store/becauseYouLikeCache', () => ({
  readBecauseYouLikeCache: readCacheMock,
  writeBecauseYouLikeCache: writeCacheMock,
}));
vi.mock('@/cover/warmDiskPeek', () => ({ primeAlbumCoversForDisplay: primeMock }));
vi.mock('@/cover/useLibraryCoverPrefetch', () => ({ useLibraryCoverPrefetch: vi.fn() }));
vi.mock('@/cover/ArtistCoverArtImage', () => ({
  ArtistCoverArtImage: ({ artistId }: { artistId: string }) => <img data-testid="lead-art" data-artist={artistId} alt="" />,
}));
vi.mock('@/features/artist', () => ({ useNavigateToArtist: () => navigateToArtistMock }));
vi.mock('@/lib/util/shuffleArray', () => ({ shuffleArray: <T,>(items: T[]) => items }));
vi.mock('@/features/album', () => ({
  AlbumCardSkeleton: () => <div data-testid="album-skeleton" />,
  AlbumRow: ({ albums, title, leadCard }: { albums: SubsonicAlbum[]; title?: string; leadCard?: ReactNode }) => (
    <div>
      {leadCard}
      <div data-testid="albums" data-title={title}>{albums.length}</div>
    </div>
  ),
}));

import BecauseYouLikeRail, { buildAnchorPool } from '@/features/home/components/BecauseYouLikeRail';
import { useHomeStore } from '@/features/home/store/homeStore';

function album(serverId: string | undefined, artistId: string, name: string): SubsonicAlbum {
  return {
    id: `${serverId ?? 'missing'}-${artistId}`,
    name: `${name} Album`,
    artist: name,
    artistId,
    songCount: 1,
    duration: 1,
    serverId,
  };
}

describe('buildAnchorPool', () => {
  it('keeps same-id artists from different owners and skips ownerless seeds', () => {
    const pool = buildAnchorPool([
      [album('srv-a', 'artist-1', 'Artist A'), album(undefined, 'artist-2', 'Ownerless')],
      [album('srv-b', 'artist-1', 'Artist B'), album('srv-a', 'artist-1', 'Duplicate')],
    ], 20);

    expect(pool).toEqual([
      { id: 'artist-1', name: 'Artist A', serverId: 'srv-a', seedAlbumId: 'srv-a-artist-1' },
      { id: 'artist-1', name: 'Artist B', serverId: 'srv-b', seedAlbumId: 'srv-b-artist-1' },
    ]);
  });
});

describe('BecauseYouLikeRail diagnostics', () => {
  beforeEach(() => {
    artistInfoMock.mockReset();
    artistMock.mockReset();
    readCacheMock.mockReset();
    writeCacheMock.mockReset();
    primeMock.mockReset();
    readCacheMock.mockReturnValue(null);
    primeMock.mockResolvedValue(undefined);
  });

  it('reports cached content immediately and keeps background reserve completion silent', async () => {
    const cachedAlbum = album('srv-a', 'cached-artist', 'Cached');
    readCacheMock.mockReturnValue({
      scopeKey: 'scope',
      scopeVersion: 1,
      anchor: { id: 'cached-artist', name: 'Cached', serverId: 'srv-a' },
      recs: [cachedAlbum],
    });
    let finishReserve!: (value: { similarArtist: never[] }) => void;
    artistInfoMock.mockReturnValue(new Promise(resolve => { finishReserve = resolve; }));
    const onDiagnosticResult = vi.fn();

    renderWithProviders(
      <BecauseYouLikeRail
        mostPlayed={[album('srv-a', 'seed', 'Seed')]}
        scopeKey="scope"
        scopeVersion={1}
        scopes={[{ serverId: 'srv-a', libraryId: 'lib-a' }]}
        onDiagnosticResult={onDiagnosticResult}
      />,
    );

    await waitFor(() => expect(onDiagnosticResult).toHaveBeenCalledTimes(2));
    expect(onDiagnosticResult.mock.calls[0][0]).toMatchObject({
      status: 'loading',
      detail: 'generation 1: pool 1',
    });
    expect(onDiagnosticResult.mock.calls[1][0]).toMatchObject({
      status: 'ready',
      itemCount: 1,
      detail: 'generation 1: cache',
    });
    expect(onDiagnosticResult.mock.calls[1][0].durationMs).toBeTypeOf('number');

    finishReserve({ similarArtist: [] });
    await Promise.resolve();
    await Promise.resolve();
    expect(onDiagnosticResult).toHaveBeenCalledTimes(2);
  });

  it('reports network generation errors with elapsed time', async () => {
    artistInfoMock.mockRejectedValue(new Error('offline'));
    const onDiagnosticResult = vi.fn();

    renderWithProviders(
      <BecauseYouLikeRail
        mostPlayed={[album('srv-a', 'seed', 'Seed')]}
        scopeKey="scope"
        scopeVersion={2}
        scopes={[{ serverId: 'srv-a', libraryId: 'lib-a' }]}
        onDiagnosticResult={onDiagnosticResult}
      />,
    );

    await waitFor(() => expect(onDiagnosticResult).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'error',
      itemCount: 0,
      detail: 'generation 1: network',
      durationMs: expect.any(Number),
    })));
  });

  it('requests recommendation albums from the anchor server browse scope', async () => {
    artistInfoMock.mockResolvedValue({
      similarArtist: [{ id: 'similar', name: 'Similar', serverId: 'srv-a' }],
    });
    artistMock.mockResolvedValue({
      artist: { id: 'similar', name: 'Similar', serverId: 'srv-a' },
      albums: [album('srv-a', 'similar', 'Similar')],
    });

    renderWithProviders(
      <BecauseYouLikeRail
        mostPlayed={[album('srv-a', 'seed', 'Seed')]}
        scopeKey="scope-scoped"
        scopeVersion={3}
        scopes={[{ serverId: 'srv-a', libraryId: 'lib-a' }]}
      />,
    );

    await waitFor(() => expect(artistMock).toHaveBeenCalledWith(
      'srv-a',
      'similar',
      { libraryIds: ['lib-a'] },
    ));
  });
});

describe('BecauseYouLikeRail source', () => {
  beforeEach(() => {
    artistInfoMock.mockReset();
    artistMock.mockReset();
    readCacheMock.mockReset();
    writeCacheMock.mockReset();
    primeMock.mockReset();
    sonicPicksMock.mockReset();
    readCacheMock.mockReturnValue(null);
    primeMock.mockResolvedValue(undefined);
    artistInfoMock.mockResolvedValue({
      similarArtist: [{ id: 'similar', name: 'Similar', serverId: 'srv-a' }],
    });
    artistMock.mockResolvedValue({
      artist: { id: 'similar', name: 'Similar', serverId: 'srv-a' },
      albums: [album('srv-a', 'similar', 'Similar')],
    });
  });

  afterEach(() => {
    useHomeStore.setState({ becauseYouLikeSource: 'similarArtists' });
  });

  function renderRail(scopeVersion: number) {
    return renderWithProviders(
      <BecauseYouLikeRail
        mostPlayed={[album('srv-a', 'seed', 'Seed')]}
        scopeKey="scope-source"
        scopeVersion={scopeVersion}
        scopes={[{ serverId: 'srv-a', libraryId: 'lib-a' }]}
      />,
    );
  }

  it('never asks AudioMuse while the source is similar artists', async () => {
    renderRail(20);
    await waitFor(() => expect(artistMock).toHaveBeenCalled());
    expect(sonicPicksMock).not.toHaveBeenCalled();
  });

  it('uses AudioMuse picks, seeded by the anchor album, when chosen', async () => {
    useHomeStore.setState({ becauseYouLikeSource: 'audiomuse' });
    sonicPicksMock.mockResolvedValue([album('srv-a', 'sonic', 'Sonic')]);
    const onDiagnosticResult = vi.fn();
    renderWithProviders(
      <BecauseYouLikeRail
        mostPlayed={[album('srv-a', 'seed', 'Seed')]}
        scopeKey="scope-source"
        scopeVersion={21}
        scopes={[{ serverId: 'srv-a', libraryId: 'lib-a' }]}
        onDiagnosticResult={onDiagnosticResult}
      />,
    );

    await waitFor(() => expect(onDiagnosticResult).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ready', itemCount: 1 }),
    ));
    expect(sonicPicksMock.mock.calls[0][0]).toMatchObject({
      id: 'seed',
      serverId: 'srv-a',
      seedAlbumId: 'srv-a-seed',
    });
    expect(artistInfoMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('albums').getAttribute('data-title'))
      .toBe('If you like the sound of Seed'));
  });

  it('falls back to similar artists when AudioMuse has nothing for the anchor', async () => {
    useHomeStore.setState({ becauseYouLikeSource: 'audiomuse' });
    sonicPicksMock.mockResolvedValue(null);
    renderRail(22);

    await waitFor(() => expect(artistMock).toHaveBeenCalledWith(
      'srv-a',
      'similar',
      { libraryIds: ['lib-a'] },
    ));
    expect(sonicPicksMock).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('albums').getAttribute('data-title'))
      .toBe('Because you listened to Seed'));
  });

  it('keeps the rail working when the AudioMuse lookup throws', async () => {
    useHomeStore.setState({ becauseYouLikeSource: 'audiomuse' });
    sonicPicksMock.mockRejectedValue(new Error('down'));
    renderRail(23);

    await waitFor(() => expect(artistMock).toHaveBeenCalled());
  });
});

describe('BecauseYouLikeRail layout', () => {
  const cachedAlbum = album('srv-a', 'cached-artist', 'Cached');

  beforeEach(() => {
    artistInfoMock.mockReset();
    readCacheMock.mockReset();
    navigateToArtistMock.mockReset();
    readCacheMock.mockReturnValue(null);
    // Keep background fetches pending for the whole test.
    artistInfoMock.mockReturnValue(new Promise(() => {}));
  });

  function renderRail(scopeVersion: number, disableArtwork = false) {
    return renderWithProviders(
      <BecauseYouLikeRail
        mostPlayed={[album('srv-a', 'seed', 'Seed')]}
        scopeKey="scope-layout"
        scopeVersion={scopeVersion}
        scopes={[{ serverId: 'srv-a', libraryId: 'lib-a' }]}
        disableArtwork={disableArtwork}
      />,
    );
  }

  function serveFromCache(bySound: boolean) {
    readCacheMock.mockReturnValue({
      scopeKey: 'scope-layout',
      scopeVersion: 1,
      anchor: { id: 'cached-artist', name: 'Cached', serverId: 'srv-a', bySound },
      recs: [cachedAlbum],
    });
  }

  it('shows album placeholders while the picks load', () => {
    renderRail(30);
    expect(screen.getAllByTestId('album-skeleton')).toHaveLength(6);
    expect(screen.queryByTestId('albums')).toBeNull();
  });

  it('leads the row with the anchor artist and opens that artist on its own server', () => {
    serveFromCache(false);
    renderRail(31);

    const lead = screen.getByRole('button', { name: 'Similar to Cached' });
    expect(screen.getByTestId('lead-art').getAttribute('data-artist')).toBe('cached-artist');
    expect(screen.getByTestId('albums').textContent).toBe('1');

    fireEvent.click(lead);
    fireEvent.keyDown(lead, { key: 'Enter' });
    expect(navigateToArtistMock.mock.calls).toEqual([
      ['cached-artist', { serverId: 'srv-a' }],
      ['cached-artist', { serverId: 'srv-a' }],
    ]);
  });

  it('names the sound match on the lead card when the picks came from AudioMuse', () => {
    serveFromCache(true);
    renderRail(32);
    expect(screen.getByRole('button', { name: 'Sounds like Cached' })).toBeTruthy();
  });

  it('keeps the lead card but loads no picture when artwork is off', () => {
    serveFromCache(false);
    renderRail(33, true);
    expect(screen.getByRole('button', { name: 'Similar to Cached' })).toBeTruthy();
    expect(screen.queryByTestId('lead-art')).toBeNull();
  });
});
