import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Rewind season: Dec 24 through Jan 31, local time, both days included.
 * Outside it the card, the Mainstage pop-up and the sidebar reminder stay
 * hidden. Later the same window also switches seasonal touches on.
 */
export function isRewindSeason(date: Date): boolean {
  const month = date.getMonth();
  return (month === 11 && date.getDate() >= 24) || month === 0;
}

/**
 * The year Rewind covers on `date`: the running year in the last week of
 * December (plays up to that day), the year just ended during January.
 */
export function rewindYearFor(date: Date): number {
  return date.getMonth() === 0 ? date.getFullYear() - 1 : date.getFullYear();
}

export const rewindYear = () => rewindYearFor(new Date());

/** Dev builds only: force the season on or off to test both sides. */
export type RewindDevSeason = 'auto' | 'on' | 'off';

interface RewindDevState {
  season: RewindDevSeason;
  setSeason: (season: RewindDevSeason) => void;
}

export const useRewindDevStore = create<RewindDevState>()(set => ({
  // Dev builds start forced on so Rewind stays reviewable outside the season.
  season: 'on',
  setSeason: season => set({ season }),
}));

export function rewindVisibleAt(date: Date, devSeason: RewindDevSeason, isDev: boolean): boolean {
  if (isDev && devSeason !== 'auto') return devSeason === 'on';
  return isRewindSeason(date);
}

/** Whether Rewind is offered right now (season, or the dev override). */
export function useRewindVisible(): boolean {
  const devSeason = useRewindDevStore(s => s.season);
  return rewindVisibleAt(new Date(), devSeason, import.meta.env.DEV);
}

/**
 * How far the user got with the Rewind announcement, per year. The pop-up shows
 * until it is closed once (`announcedYear`); after that a sidebar reminder
 * stays until it is closed too (`reminderDismissedYear`). Opening Rewind from
 * the pop-up counts as both.
 */
interface RewindAnnouncementState {
  announcedYear: number | null;
  reminderDismissedYear: number | null;
  closeAnnouncement: (year: number) => void;
  dismissReminder: (year: number) => void;
  /** Dev builds only: show the pop-up again. */
  resetAnnouncement: () => void;
}

const isYear = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export const useRewindAnnouncementStore = create<RewindAnnouncementState>()(
  persist(
    set => ({
      announcedYear: null,
      reminderDismissedYear: null,
      closeAnnouncement: year => set({ announcedYear: year }),
      dismissReminder: year => set({ announcedYear: year, reminderDismissedYear: year }),
      resetAnnouncement: () => set({ announcedYear: null, reminderDismissedYear: null }),
    }),
    {
      name: 'psysonic_rewind_announcement',
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<RewindAnnouncementState>;
        return {
          ...current,
          announcedYear: isYear(p.announcedYear) ? p.announcedYear : null,
          reminderDismissedYear: isYear(p.reminderDismissedYear) ? p.reminderDismissedYear : null,
        };
      },
    },
  ),
);

/** Opens the Rewind story from anywhere (pop-up, sidebar); `RewindStoryHost` renders it. */
interface RewindStoryState {
  openYear: number | null;
  open: (year: number) => void;
  close: () => void;
}

export const useRewindStoryStore = create<RewindStoryState>()(set => ({
  openYear: null,
  open: year => set({ openYear: year }),
  close: () => set({ openYear: null }),
}));
