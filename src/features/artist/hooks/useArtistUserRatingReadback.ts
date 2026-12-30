import { useEffect, useRef } from 'react';
import type { SubsonicArtist } from '@/lib/api/subsonicTypes';
import { readBackArtistUserRating } from '@/lib/library/artistUserRatingReadback';

interface Args {
  /** The artist as painted from the local index; null when the server supplied the page. */
  indexArtist: SubsonicArtist | null;
  /** Server whose rating this is, or null while the owner is unknown. */
  serverId: string | null;
  artist: SubsonicArtist | null;
  setArtist: React.Dispatch<React.SetStateAction<SubsonicArtist | null>>;
  /** False while offline: only the saved rating is used. */
  askServer: boolean;
}

/** After the artist page painted from the local index, fill in the rating the index lacks. */
export function useArtistUserRatingReadback({
  indexArtist, serverId, artist, setArtist, askServer,
}: Args): void {
  const artistRef = useRef(artist);

  useEffect(() => {
    artistRef.current = artist;
  }, [artist]);

  useEffect(() => {
    if (!indexArtist || !serverId) return;
    let cancelled = false;
    const artistId = indexArtist.id;
    // What this effect last put on the page. Anything else there is a rating the
    // user gave in the meantime, which is newer than any answer still under way.
    let painted = indexArtist.userRating;

    void readBackArtistUserRating(serverId, artistId, {
      askServer,
      isCurrent: () => (
        !cancelled && artistRef.current?.id === artistId && artistRef.current.userRating === painted
      ),
      onRating: rating => {
        const replaced = painted;
        painted = rating;
        // The next answer may arrive before this one is rendered.
        if (artistRef.current) artistRef.current = { ...artistRef.current, userRating: rating };
        setArtist(a => (a?.id === artistId && a.userRating === replaced ? { ...a, userRating: rating } : a));
      },
    });

    return () => { cancelled = true; };
  }, [indexArtist, serverId, setArtist, askServer]);
}
