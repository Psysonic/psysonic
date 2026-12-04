import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Rewind is finished but stays hidden in release builds until it is announced;
 * dev builds show it for review.
 */
export const SHOW_YEAR_RECAP = import.meta.env.DEV;

/** The Rewind year the app announces and opens: the current calendar year. */
export const rewindYear = () => new Date().getFullYear();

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
