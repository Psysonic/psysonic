import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useAuthStore } from '@/store/authStore';
import type { PersistedAccount } from '@/music-network/core/accounts';

/**
 * Settings for filling in missing artist info from Last.fm, in this app only.
 *
 * `enabled` stays `null` until the user flips the switch. While it is `null` the
 * feature follows the Music Network setup: on when a Last.fm account is
 * connected, off otherwise — someone who never linked Last.fm has not agreed to
 * artist names going there.
 */
interface ArtistInfoFillStore {
  enabled: boolean | null;
  /** The "fill in from Last.fm" hint on empty artist pages was dismissed for good. */
  hintDismissed: boolean;
  setEnabled: (enabled: boolean) => void;
  dismissHint: () => void;
}

export const useArtistInfoFillStore = create<ArtistInfoFillStore>()(
  persist(
    set => ({
      enabled: null,
      hintDismissed: false,
      setEnabled: enabled => set({ enabled }),
      dismissHint: () => set({ hintDismissed: true }),
    }),
    { name: 'psysonic_artist_info_fill' },
  ),
);

export function hasLastfmAccount(accounts: readonly PersistedAccount[]): boolean {
  return accounts.some(a => a.presetId === 'lastfm');
}

/** The switch as the user sees it: their own choice, else the Music Network default. */
export function resolveArtistInfoFillEnabled(
  enabled: boolean | null,
  accounts: readonly PersistedAccount[],
): boolean {
  return enabled ?? hasLastfmAccount(accounts);
}

export function useArtistInfoFillEnabled(): boolean {
  const enabled = useArtistInfoFillStore(s => s.enabled);
  const lastfmConnected = useAuthStore(s => hasLastfmAccount(s.musicNetworkAccounts));
  return enabled ?? lastfmConnected;
}

export function _resetArtistInfoFillStoreForTest(): void {
  useArtistInfoFillStore.setState({ enabled: null, hintDismissed: false });
}
