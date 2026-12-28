import { useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { usableLocale } from '@/lib/format/localeTag';
import RecapSlideView from '@/features/stats/components/RecapSlideView';
import { useRewindAvailable } from '@/features/stats/hooks/useRewindAvailable';
import { useYearRecapData } from '@/features/stats/hooks/useYearRecapData';
import { buildRecapSlides, type RecapSlide } from '@/features/stats/utils/recapSlides/model';
import {
  rewindYear,
  useRewindVisible,
  useRewindAnnouncementStore,
  useRewindStoryStore,
} from '@/features/stats/store/rewindStore';

/** Left, centre, right card of the fan; the first slide that exists wins each spot. */
const FAN_PREFERENCE: string[][] = [
  ['calendar', 'persona', 'genres'],
  ['time'],
  ['artist', 'album', 'tracks'],
];

function fanSlides(slides: RecapSlide[]): RecapSlide[] {
  const used = new Set<string>();
  const pick = (keys: string[]) => {
    const s = slides.find(sl => keys.includes(sl.key) && !used.has(sl.key));
    if (s) used.add(s.key);
    return s;
  };
  return FAN_PREFERENCE.map(pick).filter((s): s is RecapSlide => s !== undefined);
}

/**
 * One-time Rewind announcement over the Mainstage. "Later" or close leaves a
 * reminder in the sidebar; opening Rewind from here retires both.
 */
export default function RewindAnnouncement() {
  const { t, i18n } = useTranslation();
  const locale = usableLocale(i18n.resolvedLanguage ?? i18n.language) ?? 'en';
  const location = useLocation();
  const year = rewindYear();
  const announcedYear = useRewindAnnouncementStore(s => s.announcedYear);
  const closeAnnouncement = useRewindAnnouncementStore(s => s.closeAnnouncement);
  const dismissReminder = useRewindAnnouncementStore(s => s.dismissReminder);
  const openStory = useRewindStoryStore(s => s.open);
  const visibleSeason = useRewindVisible();
  const wanted = visibleSeason && announcedYear !== year && location.pathname === '/';
  const available = useRewindAvailable(year, wanted);
  const recap = useYearRecapData(year, available ? 1 : 0);
  const openRef = useRef<HTMLButtonElement | null>(null);

  const fan = useMemo(
    () => (recap.data ? fanSlides(buildRecapSlides(recap.data, { t, locale, funFact: null })) : []),
    [recap.data, t, locale],
  );
  const visible = wanted && available && recap.data !== null;

  useEffect(() => {
    if (visible) openRef.current?.focus();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAnnouncement(year);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, closeAnnouncement, year]);

  if (!visible) return null;

  const later = () => closeAnnouncement(year);
  const open = () => {
    dismissReminder(year);
    openStory(year);
  };

  return (
    <div className="rewind-announce-backdrop" onClick={later}>
      <section
        className="rewind-announce"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rewind-announce-title"
        aria-describedby="rewind-announce-body"
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          className="rewind-announce-close"
          onClick={later}
          aria-label={t('statistics.rewindAnnounceClose')}
        >
          <X size={18} />
        </button>
        <div className="rewind-announce-stage" aria-hidden="true">
          {fan.map((slide, i) => (
            <div
              key={slide.key}
              className={`rewind-announce-card rewind-announce-card--${fan.length === 3 ? ['left', 'center', 'right'][i] : 'center'}`}
            >
              <RecapSlideView slide={slide} />
            </div>
          ))}
        </div>
        <div className="rewind-announce-text">
          <span className="rewind-announce-kicker">{t('statistics.rewindAnnounceKicker')}</span>
          <h2 id="rewind-announce-title">{t('statistics.rewindAnnounceTitle', { year })}</h2>
          <p id="rewind-announce-body">{t(recap.data?.source === 'hub' ? 'statistics.rewindAnnounceBodyHub' : 'statistics.rewindAnnounceBody')}</p>
          <div className="rewind-announce-actions">
            <button type="button" className="btn btn-surface" onClick={later}>
              {t('statistics.rewindAnnounceLater')}
            </button>
            <button ref={openRef} type="button" className="btn btn-primary" onClick={open}>
              {t('statistics.rewindAnnounceOpen')}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
