import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { loadFilledArtistBio } from '@/features/artist/utils/lastfmArtistInfoFill';

interface BioLookup {
  key: string;
  bio: string | null;
}

/**
 * The Last.fm bio for an artist whose server sent none. Waits until the
 * server's artist info has arrived, so a bio the server does have is never
 * replaced or preceded by one from Last.fm. Returns `null` while nothing is
 * filled in.
 */
export function useArtistBioFill(
  artistName: string | undefined,
  serverBio: string | undefined,
  infoLoading: boolean,
  enabled: boolean,
): string | null {
  const { i18n } = useTranslation();
  const lang = i18n.language;
  const wanted = enabled && !!artistName && !infoLoading && !serverBio?.trim();
  const key = `${lang}\x1e${artistName ?? ''}`;
  const [lookup, setLookup] = useState<BioLookup | null>(null);

  useEffect(() => {
    if (!wanted || !artistName) return;
    let cancelled = false;
    loadFilledArtistBio(artistName, lang)
      .catch(() => null)
      .then(bio => {
        // React Compiler set-state-in-effect rule: state set from an async result resolved in this effect.
        if (!cancelled) setLookup({ key, bio });
      });
    return () => { cancelled = true; };
  }, [wanted, artistName, lang, key]);

  return wanted && lookup?.key === key ? lookup.bio : null;
}
