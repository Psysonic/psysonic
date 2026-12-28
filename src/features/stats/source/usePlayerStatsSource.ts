import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useSharedStatsStore } from '@/store/sharedStatsStore';
import { PLAYER_STATS_SOURCES, type PlayerStatsSource, type PlayerStatsSourceId } from './playerStatsSource';

interface PlayerStatsSourceStore {
  /** What the user wants to see. Only asked for while this device takes part in shared statistics. */
  choice: PlayerStatsSourceId;
  choose: (choice: PlayerStatsSourceId) => void;
}

export const usePlayerStatsSourceStore = create<PlayerStatsSourceStore>()(
  persist(
    set => ({
      choice: 'hub',
      choose: choice => {
        useSharedStatsStore.getState().retry();
        set({ choice });
      },
    }),
    { name: 'psysonic_player_stats_source' },
  ),
);

/**
 * The numbers to show now. Without shared statistics on this device that is always the local history, and
 * nothing is offered to choose.
 */
export function usePlayerStatsSource() {
  const offered = useSharedStatsStore(s => s.shared !== null);
  const failed = useSharedStatsStore(s => s.failed);
  const { choice, choose } = usePlayerStatsSourceStore();
  const wantsHub = offered && choice === 'hub';
  const source: PlayerStatsSourceId = wantsHub && !failed ? 'hub' : 'local';
  return { offered, choice, choose, source, fellBack: wantsHub && failed };
}

/**
 * Reads from a source. A failed hub is noted: `usePlayerStatsSource` then answers `local`, and whoever reads by it
 * reads again from there.
 */
export async function readPlayerStats<T>(
  source: PlayerStatsSourceId,
  read: (from: PlayerStatsSource) => Promise<T>,
): Promise<T> {
  try {
    return await read(PLAYER_STATS_SOURCES[source]);
  } catch (error) {
    if (source === 'hub') useSharedStatsStore.setState({ failed: true });
    throw error;
  }
}
