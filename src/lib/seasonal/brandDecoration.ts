import { create } from 'zustand';

/** Seasonal decoration on the sidebar wordmark. */
export type BrandDecoration = 'santaHat' | 'newYear';

/** Santa hat: Dec 24 through Dec 31, local time, both days included. */
export function isSantaHatSeason(date: Date): boolean {
  return date.getMonth() === 11 && date.getDate() >= 24;
}

/** New Year fireworks: Jan 1 through Jan 7, local time, both days included. */
export function isNewYearSeason(date: Date): boolean {
  return date.getMonth() === 0 && date.getDate() <= 7;
}

/** The decoration the calendar asks for on `date`, or `null`. */
export function brandDecorationFor(date: Date): BrandDecoration | null {
  if (isSantaHatSeason(date)) return 'santaHat';
  if (isNewYearSeason(date)) return 'newYear';
  return null;
}

/** Dev builds only: force a decoration to test it outside its season. */
export type BrandDecorationDevChoice = 'auto' | BrandDecoration | 'off';

interface BrandDecorationDevState {
  choice: BrandDecorationDevChoice;
  setChoice: (choice: BrandDecorationDevChoice) => void;
}

export const useBrandDecorationDevStore = create<BrandDecorationDevState>()(set => ({
  choice: 'auto',
  setChoice: choice => set({ choice }),
}));

export function brandDecorationAt(
  date: Date,
  devChoice: BrandDecorationDevChoice,
  isDev: boolean,
): BrandDecoration | null {
  if (isDev && devChoice !== 'auto') return devChoice === 'off' ? null : devChoice;
  return brandDecorationFor(date);
}

/** The decoration to draw right now (calendar, or the dev override). */
export function useBrandDecoration(): BrandDecoration | null {
  const devChoice = useBrandDecorationDevStore(s => s.choice);
  return brandDecorationAt(new Date(), devChoice, import.meta.env.DEV);
}
