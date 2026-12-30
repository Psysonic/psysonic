import { getArtistForServer } from '@/lib/api/subsonicArtists';
import {
  entityUserRatingKey,
  getLocalEntityUserRatings,
  parseSubsonicEntityStarRating,
  putLocalEntityUserRatings,
  type EntityUserRatingRef,
} from '@/lib/api/subsonicRatings';
import { shouldAttemptSubsonicForServer } from '@/lib/network/subsonicNetworkGuard';

export interface ArtistUserRatingReadbackOptions {
  /** False while offline: only the saved rating is used. */
  askServer: boolean;
  /** False once the surface is gone or the user gave a newer rating. */
  isCurrent: () => boolean;
  onRating: (rating: number) => void;
}

/**
 * Artist rows in the local index carry no rating. Report the one saved on this
 * device, then correct it with the server's: another client may have set it.
 */
export async function readBackArtistUserRating(
  serverId: string,
  artistId: string,
  { askServer, isCurrent, onRating }: ArtistUserRatingReadbackOptions,
): Promise<void> {
  const ref: EntityUserRatingRef = { serverId, entityKind: 'artist', entityId: artistId };
  const saved = (await getLocalEntityUserRatings([ref])).get(entityUserRatingKey(ref));
  if (!isCurrent()) return;
  if (saved !== undefined) onRating(saved);
  if (!askServer || !shouldAttemptSubsonicForServer(serverId)) return;
  try {
    const { artist } = await getArtistForServer(serverId, artistId);
    if (!isCurrent()) return;
    // Servers leave the field out for an unrated artist.
    const rating = parseSubsonicEntityStarRating(artist) ?? 0;
    if (rating === (saved ?? 0)) return;
    onRating(rating);
    putLocalEntityUserRatings([{ ...ref, rating }]);
  } catch {
    /* offline / transient: the saved rating stays */
  }
}
