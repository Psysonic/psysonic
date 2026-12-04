import { beforeEach, describe, expect, it } from 'vitest';
import { isRewindSeason, rewindVisibleAt, rewindYearFor, useRewindAnnouncementStore } from './rewindStore';

describe('rewind announcement store', () => {
  beforeEach(() => {
    useRewindAnnouncementStore.setState({ announcedYear: null, reminderDismissedYear: null });
  });

  it('closing the pop-up keeps the sidebar reminder', () => {
    useRewindAnnouncementStore.getState().closeAnnouncement(2026);
    expect(useRewindAnnouncementStore.getState()).toMatchObject({ announcedYear: 2026, reminderDismissedYear: null });
  });

  it('dismissing the reminder (or opening Rewind from the pop-up) retires both for the year', () => {
    useRewindAnnouncementStore.getState().dismissReminder(2026);
    expect(useRewindAnnouncementStore.getState()).toMatchObject({ announcedYear: 2026, reminderDismissedYear: 2026 });
  });

  it('persists under its backup-registered key', () => {
    useRewindAnnouncementStore.getState().closeAnnouncement(2027);
    expect(localStorage.getItem('psysonic_rewind_announcement')).toContain('2027');
  });
});

// Local-time dates (month is 0-based).
const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);

describe('isRewindSeason', () => {
  it.each([
    ['Dec 23, 23:59', new Date(2026, 11, 23, 23, 59), false],
    ['Dec 24, 00:00', day(2026, 12, 24, 0), true],
    ['Dec 31', day(2026, 12, 31), true],
    ['Jan 1', day(2027, 1, 1), true],
    ['Jan 31, 23:59', new Date(2027, 0, 31, 23, 59), true],
    ['Feb 1, 00:00', day(2027, 2, 1, 0), false],
    ['mid-year', day(2027, 7, 15), false],
  ])('%s → %s', (_label, date, expected) => {
    expect(isRewindSeason(date)).toBe(expected);
  });
});

describe('rewindYearFor', () => {
  it('covers the running year in late December and the past year in January', () => {
    expect(rewindYearFor(day(2026, 12, 24))).toBe(2026);
    expect(rewindYearFor(day(2026, 12, 31))).toBe(2026);
    expect(rewindYearFor(day(2027, 1, 1))).toBe(2026);
    expect(rewindYearFor(day(2027, 1, 31))).toBe(2026);
  });
});

describe('rewindVisibleAt', () => {
  const outside = day(2026, 12, 4);
  const inside = day(2026, 12, 26);
  it('follows the season in release builds, whatever the dev override says', () => {
    expect(rewindVisibleAt(outside, 'on', false)).toBe(false);
    expect(rewindVisibleAt(inside, 'off', false)).toBe(true);
  });
  it('lets dev builds force it on or off, or follow the season on auto', () => {
    expect(rewindVisibleAt(outside, 'on', true)).toBe(true);
    expect(rewindVisibleAt(inside, 'off', true)).toBe(false);
    expect(rewindVisibleAt(outside, 'auto', true)).toBe(false);
    expect(rewindVisibleAt(inside, 'auto', true)).toBe(true);
  });
});
