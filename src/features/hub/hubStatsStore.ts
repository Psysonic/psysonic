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

/** Times (after, until], in ms. */
export type TimeSpan = [number, number];

/** What this device has already done with its listens, on the hub at `address`. */
export interface HubStatsProgress {
  address: string;
  /** The hub's mark for its stored listens; it changes when they were replaced (docs/PROTOCOL.md of the hub). */
  epoch: string;
  /** Every listen up to this id was sent or left out. */
  doneId: number;
  doneStartedAt: number;
  /** Times (after, until] whose listens the user kept out of the hub. */
  leftOut: TimeSpan[];
  /** Sent listens the hub could not use, for example without an artist. */
  rejected: number;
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
  /**
   * Listens that were held back because their artist was excluded, for whichever hub. They stay here when the artist
   * is taken back later, also when a hub needs everything again.
   */
  heldBack: TimeSpan[];
  /** Every listen up to this id was looked at for `heldBack`. */
  heldBackUntilId: number;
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
      heldBack: [],
      heldBackUntilId: 0,
      waiting: 0,
      problem: null,
    }),
    {
      name: 'psysonic_hub_stats',
      partialize: ({ enabled, active, question, progress, heldBack, heldBackUntilId }) =>
        ({ enabled, active, question, progress, heldBack, heldBackUntilId }),
    },
  ),
);
