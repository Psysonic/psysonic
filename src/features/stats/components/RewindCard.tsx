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
import {
  useBrandDecorationDevStore,
  type BrandDecorationDevChoice,
} from '@/lib/seasonal/brandDecoration';

const DEV_SEASONS: RewindDevSeason[] = ['auto', 'on', 'off'];
const DEV_DECORATIONS: { value: BrandDecorationDevChoice; label: string }[] = [
  { value: 'santaHat', label: 'santa hat' },
  { value: 'newYear', label: 'new year' },
  { value: 'off', label: 'off' },
  { value: 'auto', label: 'auto' },
];

/** Dev builds only: force the wordmark decoration. */
function BrandDecorationDevControls() {
  const choice = useBrandDecorationDevStore(s => s.choice);
  const setChoice = useBrandDecorationDevStore(s => s.setChoice);
  return (
    <div className="rewind-dev-controls" role="group" aria-label="Wordmark decoration dev controls">
      <span>Wordmark decoration (dev):</span>
      {DEV_DECORATIONS.map(d => (
        <button
          key={d.value}
          type="button"
          className={`btn btn-surface btn-sm${choice === d.value ? ' is-active' : ''}`}
          aria-pressed={choice === d.value}
          onClick={() => setChoice(d.value)}
        >
          {d.label}
        </button>
      ))}
    </div>
  );
}

/** Dev builds only: test the season window. */
function RewindDevControls() {
  const season = useRewindDevStore(s => s.season);
  const setSeason = useRewindDevStore(s => s.setSeason);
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
  const resetAnnouncement = useRewindAnnouncementStore(s => s.resetAnnouncement);

  return (
    <>
      {import.meta.env.DEV && <RewindDevControls />}
      {import.meta.env.DEV && <BrandDecorationDevControls />}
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
            {import.meta.env.DEV && (
              <button type="button" className="btn btn-surface" onClick={resetAnnouncement}>
                Reset announcement (dev)
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
