import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onInvoke } from '@/test/mocks/tauri';
import { invalidateCacheKey } from './imageCache';
import { useArtistCoverRevalidate } from './useArtistCoverRevalidate';
import type { CoverArtRef } from './types';

vi.mock('./imageCache', async importOriginal => ({
  ...(await importOriginal<typeof import('./imageCache')>()),
  invalidateCacheKey: vi.fn(async () => undefined),
}));

const artistRef = (id: string): CoverArtRef => ({
  cacheKind: 'artist',
  cacheEntityId: id,
  fetchCoverArtId: `ar-${id}_0`,
  serverScope: {
    kind: 'server',
    serverId: 'srv-1',
    url: 'https://music.example.test',
    username: 'tester',
    password: 'secret',
  },
});

const onChanged = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useArtistCoverRevalidate', () => {
  it('asks the server once per artist and drops the old blobs after a change', async () => {
    const check = vi.fn((_args: unknown) => true);
    onInvoke('cover_cache_revalidate_entity', check);

    renderHook(() => useArtistCoverRevalidate(artistRef('changed'), true, onChanged)).unmount();
    renderHook(() => useArtistCoverRevalidate(artistRef('changed'), true, onChanged));

    await waitFor(() => expect(invalidateCacheKey).toHaveBeenCalledWith(
      'music.example.test:cover:artist:changed:800',
    ));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith({
      args: expect.objectContaining({
        serverIndexKey: 'music.example.test',
        cacheKind: 'artist',
        cacheEntityId: 'changed',
        coverArtId: 'ar-changed_0',
      }),
    });
  });

  it('keeps the blobs of an unchanged image', async () => {
    const check = vi.fn(async () => false);
    onInvoke('cover_cache_revalidate_entity', check);

    renderHook(() => useArtistCoverRevalidate(artistRef('same'), true, onChanged));

    await waitFor(() => expect(check).toHaveBeenCalled());
    await check.mock.results[0]!.value;
    expect(invalidateCacheKey).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('checks again on the next visit after a failure', async () => {
    const check = vi.fn(() => {
      throw new Error('offline');
    });
    onInvoke('cover_cache_revalidate_entity', check);

    const visit = () => renderHook(() => useArtistCoverRevalidate(artistRef('failed'), true, onChanged)).unmount();
    visit();
    await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 0));
    visit();

    await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  });

  it('does not ask while browsing offline', () => {
    const check = vi.fn(() => true);
    onInvoke('cover_cache_revalidate_entity', check);

    renderHook(() => useArtistCoverRevalidate(artistRef('offline'), false, onChanged));

    expect(check).not.toHaveBeenCalled();
  });
});
