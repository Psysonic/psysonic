import type React from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles, X } from 'lucide-react';
import { useRewindAvailable } from '@/features/stats/hooks/useRewindAvailable';
import {
  rewindYear,
  useRewindVisible,
  useRewindAnnouncementStore,
  useRewindStoryStore,
} from '@/features/stats/store/rewindStore';

interface Props {
  collapsed?: boolean;
}

/**
 * Sidebar reminder after the Rewind pop-up was closed. Opens Rewind on click
 * and stays until its own close button is used.
 */
export default function RewindReminderBanner({ collapsed }: Props) {
  const { t } = useTranslation();
  const year = rewindYear();
  const announcedYear = useRewindAnnouncementStore(s => s.announcedYear);
  const reminderDismissedYear = useRewindAnnouncementStore(s => s.reminderDismissedYear);
  const dismissReminder = useRewindAnnouncementStore(s => s.dismissReminder);
  const openStory = useRewindStoryStore(s => s.open);
  const visibleSeason = useRewindVisible();
  const wanted = visibleSeason && announcedYear === year && reminderDismissedYear !== year;
  const available = useRewindAvailable(year, wanted);

  if (!wanted || !available) return null;

  const open = () => openStory(year);
  const dismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    dismissReminder(year);
  };

  if (collapsed) {
    return (
      <button
        type="button"
        className="rewind-reminder rewind-reminder--collapsed"
        onClick={open}
        aria-label={t('statistics.rewindReminderTitle', { year })}
        data-tooltip={t('statistics.rewindReminderTitle', { year })}
        data-tooltip-pos="bottom"
      >
        <Sparkles size={16} />
        <span className="rewind-reminder__dot" aria-hidden="true" />
      </button>
    );
  }

  return (
    <div className="rewind-reminder">
      <button type="button" className="rewind-reminder__open" onClick={open}>
        <Sparkles size={16} className="rewind-reminder__icon" />
        <span className="rewind-reminder__text">
          <span className="rewind-reminder__title">{t('statistics.rewindReminderTitle', { year })}</span>
          <span className="rewind-reminder__sub">{t('statistics.rewindReminderSub')}</span>
        </span>
      </button>
      <button
        type="button"
        className="rewind-reminder__dismiss"
        onClick={dismiss}
        aria-label={t('statistics.rewindReminderDismiss')}
      >
        <X size={14} />
      </button>
    </div>
  );
}
