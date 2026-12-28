import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Why the hub cannot take listens although it answers. */
export type HubStatsProblem = 'outdated' | 'noDataDir' | null;

/** Listens from before the switch was turned on, waiting for the user's answer. */
export interface HubStatsQuestion {
  count: number;
  /** The last of them. */
  untilId: number;
  untilStartedAt: number;
}

/** What this device has already done with its listens, on the hub at `address`. */
export interface HubStatsProgress {
  address: string;
  /** The hub's mark for its stored listens; it changes when they were replaced (docs/PROTOCOL.md of the hub). */
  epoch: string;
  /** Every listen up to this id was sent or left out. */
  doneId: number;
  doneStartedAt: number;
  /** Times (after, until] whose listens the user kept out of the hub. */
  leftOut: [number, number][];
}

interface HubStatsStore {
  /** "Scrobble here" for the hub. This device only, never synced. */
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  /** Sending: switched on, and the question about earlier listens is settled. */
  active: boolean;
  question: HubStatsQuestion | null;
  progress: HubStatsProgress | null;
  answer: (takeOver: boolean) => void;
  // runtime only (not persisted)
  /** Listens kept because the hub could not be reached. */
  waiting: number;
  problem: HubStatsProblem;
}

export const useHubStatsStore = create<HubStatsStore>()(
  persist(
    set => ({
      enabled: false,
      setEnabled: enabled => set({ enabled }),
      active: false,
      question: null,
      progress: null,
      answer: takeOver => set(s => {
        if (!s.question || !s.progress) return s;
        const { untilId, untilStartedAt } = s.question;
        if (takeOver) return { question: null, active: true };
        return {
          question: null,
          active: true,
          progress: {
            ...s.progress,
            doneId: untilId,
            doneStartedAt: untilStartedAt,
            leftOut: [...s.progress.leftOut, [s.progress.doneStartedAt, untilStartedAt]],
          },
        };
      }),
      waiting: 0,
      problem: null,
    }),
    {
      name: 'psysonic_hub_stats',
      partialize: ({ enabled, active, question, progress }) => ({ enabled, active, question, progress }),
    },
  ),
);
