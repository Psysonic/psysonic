import { useTranslation } from 'react-i18next';
import type { PlayerStatsSourceId } from '@/features/stats/source/playerStatsSource';
import { usePlayerStatsSource } from '@/features/stats/source/usePlayerStatsSource';

const CHOICES: { id: PlayerStatsSourceId; label: string }[] = [
  { id: 'hub', label: 'statistics.sourceAllDevices' },
  { id: 'local', label: 'statistics.sourceThisDevice' },
];

/** "All devices" or "This device", for those who share their statistics through the hub. */
export default function PlayerStatsSourceSwitch() {
  const { t } = useTranslation();
  const { offered, choice, choose, fellBack } = usePlayerStatsSource();
  if (!offered) return null;

  return (
    <div className="player-stats-source">
      <div className="player-stats-source-choices" role="group" aria-label={t('statistics.sourceLabel')}>
        {CHOICES.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            className={`btn btn-sm ${choice === id ? 'btn-primary' : 'btn-surface'}`}
            aria-pressed={choice === id}
            onClick={() => choose(id)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {fellBack && <p role="status">{t('statistics.sourceHubFailed')}</p>}
    </div>
  );
}
