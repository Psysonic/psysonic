import { useEffect } from 'react';
import { coverCacheRevalidateEntity } from '@/lib/api/coverCache';
import { invalidateCacheKey } from './imageCache';
import { coverServerReachable } from './reachability';
import { coverStorageKeyFromRef } from './storageKeys';
import { COVER_ART_TIERS, type CoverArtRef } from './types';

/** Artist images already checked since the app was loaded. */
const checked = new Set<string>();

/**
 * Checks the shown artist image against the server, once per artist and app
 * session. The stored image is on screen meanwhile and is swapped only when the
 * server has a different one. A failed check is repeated on the next visit.
 *
 * `onChanged` runs once the old blobs are gone. Surfaces that hold a blob URL
 * have to remount then; `cover:tiers-rewritten` only reaches disk URLs. Pass a
 * stable function.
 */
export function useArtistCoverRevalidate(
  ref: CoverArtRef | null | undefined,
  enabled: boolean,
  onChanged: () => void,
): void {
  useEffect(() => {
    if (!enabled || !ref || !coverServerReachable(ref.serverScope)) return;
    const key = coverStorageKeyFromRef(ref, 128);
    if (checked.has(key)) return;
    checked.add(key);
    void coverCacheRevalidateEntity(ref)
      .then(async changed => {
        if (!changed) return;
        await Promise.all(
          COVER_ART_TIERS.map(tier => invalidateCacheKey(coverStorageKeyFromRef(ref, tier))),
        );
        onChanged();
      })
      .catch(() => {
        checked.delete(key);
      });
  }, [ref, enabled, onChanged]);
}
