import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { splitDisplayArtistName, structuredArtistNames } from '@/lib/api/openArtistRefs';
import type { SubsonicOpenArtistRef } from '@/lib/api/subsonicTypes';
import { createSafeJSONStorage } from '@/lib/util/safeStorage';

/** Who a play is credited to, as far as it is known where the play is sent from. */
export interface ArtistCredit {
  /** The whole artist line. */
  artist: string;
  /** The single artists, main artist first. */
  artists?: string[] | SubsonicOpenArtistRef[];
}

interface ScrobbleExclusionStore {
  /** Artists whose plays go to no scrobble service and not to the hub, as the user knows their names. */
  artists: string[];
  /** Hold their plays back from the music server too. */
  alsoOnServer: boolean;
  setAlsoOnServer: (alsoOnServer: boolean) => void;
  setExcluded: (name: string, excluded: boolean) => void;
}

const keyOf = (name: string) => name.trim().normalize('NFC').toLowerCase();

export const useScrobbleExclusionStore = create<ScrobbleExclusionStore>()(
  persist(
    set => ({
      artists: [],
      alsoOnServer: false,
      setAlsoOnServer: alsoOnServer => set({ alsoOnServer }),
      setExcluded: (name, excluded) => set(s => {
        const others = s.artists.filter(a => keyOf(a) !== keyOf(name));
        return { artists: excluded && keyOf(name) ? [...others, name.trim()] : others };
      }),
    }),
    {
      name: 'psysonic_scrobble_exclusions',
      storage: createSafeJSONStorage<Pick<ScrobbleExclusionStore, 'artists' | 'alsoOnServer'>>(),
      partialize: ({ artists, alsoOnServer }) => ({ artists, alsoOnServer }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<ScrobbleExclusionStore> | undefined;
        return {
          ...current,
          artists: Array.isArray(saved?.artists) ? saved.artists.filter(a => typeof a === 'string') : [],
          alsoOnServer: saved?.alsoOnServer === true,
        };
      },
    },
  ),
);

export const isNameExcluded = (artists: string[], name: string) => artists.some(a => keyOf(a) === keyOf(name));

/**
 * Whether a play is held back from the scrobble services and the hub: its whole artist line or its main artist is
 * excluded. A guest appearance of an excluded artist still counts, it is a play of somebody else.
 */
export function isScrobbleExcluded({ artist, artists: credited }: ArtistCredit): boolean {
  const { artists } = useScrobbleExclusionStore.getState();
  if (!artists.length) return false;
  const names = credited?.length && typeof credited[0] === 'object'
    ? structuredArtistNames(credited as SubsonicOpenArtistRef[])
    : credited as string[] | undefined;
  const main = names?.[0] ?? splitDisplayArtistName(artist)[0];
  return isNameExcluded(artists, artist) || (!!main && isNameExcluded(artists, main));
}

/** The same question for the music server, where the user decides separately. */
export const isServerPlayExcluded = (credit: ArtistCredit | undefined) =>
  !!credit && useScrobbleExclusionStore.getState().alsoOnServer && isScrobbleExcluded(credit);
