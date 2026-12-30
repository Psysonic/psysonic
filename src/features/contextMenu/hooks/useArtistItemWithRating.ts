import { useEffect, useMemo, useState } from 'react';
import { usePlayerStore } from '@/features/playback';
import { entityUserRatingKey, getLocalEntityUserRatings } from '@/lib/api/subsonicRatings';
import type { SubsonicArtist } from '@/lib/api/subsonicTypes';
import { readBackArtistUserRating } from '@/lib/library/artistUserRatingReadback';
import { ownedEntityKey, ownedOverrideValue } from '@/lib/util/ownedEntityKey';
import { useAuthStore } from '@/store/authStore';

interface Args<T> {
  type: string | null;
  item: T;
  /** False while the menu is closed or shows no artist rating. */
  enabled: boolean;
}

/** A rating given this session; it is newer than anything read back. */
function ratedThisSession(artist: SubsonicArtist): boolean {
  return ownedOverrideValue(usePlayerStore.getState().userRatingOverrides, artist) !== undefined;
}

/**
 * The menu item with the artist ratings that rows from the local index lack.
 * A single artist is also checked against the server. A selection uses the
 * saved ratings only: it can hold hundreds of artists.
 */
export function useArtistItemWithRating<T>({ type, item, enabled }: Args<T>): T {
  const activeServerId = useAuthStore(s => s.activeServerId);
  const [readBack, setReadBack] = useState<{ item: T; ratings: Record<string, number> } | null>(null);

  useEffect(() => {
    if (!enabled || !item || (type !== 'artist' && type !== 'multi-artist')) return;
    let cancelled = false;
    const artists = (type === 'artist' ? [item] : item) as SubsonicArtist[];
    const missing = artists.flatMap(artist => {
      const serverId = artist.serverId ?? activeServerId;
      return serverId && artist.userRating === undefined && !ratedThisSession(artist)
        ? [{ artist, serverId }]
        : [];
    });
    if (missing.length === 0) return;

    if (type === 'artist') {
      const [{ artist, serverId }] = missing;
      void readBackArtistUserRating(serverId, artist.id, {
        askServer: true,
        isCurrent: () => !cancelled && !ratedThisSession(artist),
        onRating: rating => setReadBack({ item, ratings: { [ownedEntityKey(artist)]: rating } }),
      });
    } else {
      const refs = missing.map(({ artist, serverId }) => ({
        serverId, entityKind: 'artist' as const, entityId: artist.id,
      }));
      void getLocalEntityUserRatings(refs).then(saved => {
        if (cancelled) return;
        const ratings: Record<string, number> = {};
        missing.forEach(({ artist }, index) => {
          const rating = saved.get(entityUserRatingKey(refs[index]));
          if (rating !== undefined) ratings[ownedEntityKey(artist)] = rating;
        });
        setReadBack({ item, ratings });
      });
    }

    return () => { cancelled = true; };
  }, [type, item, enabled, activeServerId]);

  return useMemo(() => {
    if (!readBack || readBack.item !== item) return item;
    const withRating = (artist: SubsonicArtist): SubsonicArtist => {
      const rating = readBack.ratings[ownedEntityKey(artist)];
      return rating === undefined ? artist : { ...artist, userRating: rating };
    };
    return (Array.isArray(item) ? item.map(withRating) : withRating(item as SubsonicArtist)) as T;
  }, [item, readBack]);
}
