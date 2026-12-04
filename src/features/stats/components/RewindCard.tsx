import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { useRewindAvailable } from '@/features/stats/hooks/useRewindAvailable';
import {
  rewindYear,
  useRewindAnnouncementStore,
  useRewindDevStore,
  useRewindStoryStore,
  useRewindVisible,
  type RewindDevSeason,
} from '@/features/stats/store/rewindStore';

const DEV_SEASONS: RewindDevSeason[] = ['auto', 'on', 'off'];

/** Dev builds only: test the season window and bring the announcement back. */
function RewindDevControls() {
  const season = useRewindDevStore(s => s.season);
  const setSeason = useRewindDevStore(s => s.setSeason);
  const resetAnnouncement = useRewindAnnouncementStore(s => s.resetAnnouncement);
  return (
    <div className="rewind-dev-controls" role="group" aria-label="Rewind dev controls">
      <span>Rewind season (dev):</span>
      {DEV_SEASONS.map(s => (
        <button
          key={s}
          type="button"
          className={`btn btn-surface btn-sm${season === s ? ' is-active' : ''}`}
          aria-pressed={season === s}
          onClick={() => setSeason(s)}
        >
          {s}
        </button>
      ))}
      <button type="button" className="btn btn-surface btn-sm" onClick={resetAnnouncement}>
        Reset announcement
      </button>
    </div>
  );
}

/**
 * Rewind entry on Player stats. Shown during the Rewind season for the year
 * Rewind covers (`rewindYear`), independent of the year picked above.
 */
export default function RewindCard() {
  const { t } = useTranslation();
  const year = rewindYear();
  const visible = useRewindVisible();
  const available = useRewindAvailable(year, visible);
  const openStory = useRewindStoryStore(s => s.open);

  return (
    <>
      {import.meta.env.DEV && <RewindDevControls />}
      {visible && available && (
        <div className="year-recap-card">
          <div className="year-recap-card-text">
            <span className="year-recap-card-kicker">{t('statistics.recapIntroKicker')}</span>
            <span className="year-recap-card-title">{t('statistics.recapCardTitle', { year })}</span>
          </div>
          <div className="year-recap-card-actions">
            <button type="button" className="btn btn-primary" onClick={() => openStory(year)}>
              <Sparkles size={16} />
              {t('statistics.recapCardCta')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
