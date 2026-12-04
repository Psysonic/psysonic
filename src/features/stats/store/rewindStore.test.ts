import { beforeEach, describe, expect, it } from 'vitest';
import { useRewindAnnouncementStore } from './rewindStore';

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
