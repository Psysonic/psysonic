import { create } from 'zustand';

/** Listening statistics of all devices, kept outside this one. */
export interface SharedStats {
  /** Reads one report. Rejects when none came. */
  read: <T>(report: string, params: Record<string, string | number>) => Promise<T>;
  /** Calls back once this device's newest listens have arrived there. Returns the unsubscribe function. */
  onArrived: (listener: () => void) => () => void;
}

interface SharedStatsStore {
  /** Null while this device takes no part in shared statistics. */
  shared: SharedStats | null;
  /** The last read failed; nobody asks again until `retry`. */
  failed: boolean;
  retry: () => void;
}

/** Runtime only. Whoever keeps the shared statistics (the hub) registers here; the statistics pages read from here. */
export const useSharedStatsStore = create<SharedStatsStore>()(set => ({
  shared: null,
  failed: false,
  retry: () => set({ failed: false }),
}));
