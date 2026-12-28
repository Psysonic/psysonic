import { useTranslation } from 'react-i18next';
import { Clock, Radio } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { useHubStatsStore } from './hubStatsStore';
import { useHubStore } from './hubStore';

const PROBLEM_TEXT = {
  outdated: 'musicNetwork.hub.outdated',
  noDataDir: 'musicNetwork.hub.noDataDir',
} as const;

/** Asked once after switching on: do the listens from before go to the hub too? */
function TakeOverQuestion({ count }: { count: number }) {
  const { t, i18n } = useTranslation();
  const answer = useHubStatsStore(s => s.answer);
  return (
    <div className="hub-stats-card-question" role="group" aria-labelledby="hub-stats-question">
      <strong id="hub-stats-question">{t('musicNetwork.hub.takeOverTitle')}</strong>
      <p>{t('musicNetwork.hub.takeOverText', { count, n: count.toLocaleString(i18n.language) })}</p>
      <div className="hub-stats-card-actions">
        <button type="button" className="btn btn-sm btn-primary" onClick={() => answer(true)}>
          {t('musicNetwork.hub.takeOver')}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => answer(false)}>
          {t('musicNetwork.hub.fromNowOn')}
        </button>
      </div>
    </div>
  );
}

/** The user's own hub among the scrobble destinations. No sign-in of its own: it uses the hub integration's. */
export function HubStatsCard() {
  const { t, i18n } = useTranslation();
  const connected = useHubStore(s => s.status === 'connected');
  const master = useAuthStore(s => s.scrobblingMasterEnabled);
  const { enabled, setEnabled, question, progress, waiting, problem } = useHubStatsStore();
  const on = enabled && master;

  return (
    <div className="hub-stats-card">
      <div className="hub-stats-card-head">
        <Radio size={20} aria-hidden="true" />
        <div>
          <div className="hub-stats-card-title">
            Psysonic Hub
            <span
              className={`connection-led connection-led--${connected ? 'connected' : 'disconnected'}`}
              data-tooltip={t(connected ? 'musicNetwork.statusConnected' : 'settings.hubStatusError')}
            />
          </div>
          <p>{t('musicNetwork.hub.desc')}</p>
          {on && problem && <p role="status">{t(PROBLEM_TEXT[problem])}</p>}
          {on && !!progress?.rejected && (
            <p role="status">{t('musicNetwork.hub.rejected', { n: progress.rejected.toLocaleString(i18n.language) })}</p>
          )}
          {on && !problem && waiting > 0 && (
            <p className="hub-stats-card-waiting" title={t('musicNetwork.owedPlaysHelp')}>
              <Clock size={12} aria-hidden="true" />
              {t('musicNetwork.owedPlays', { count: waiting })}
            </p>
          )}
        </div>
      </div>
      <label className="hub-stats-card-switch">
        <span className="toggle-switch">
          <input
            type="checkbox"
            checked={enabled}
            disabled={!master}
            onChange={e => setEnabled(e.target.checked)}
            aria-label={`Psysonic Hub: ${t('musicNetwork.scrobbleHere')}`}
          />
          <span className="toggle-track" />
        </span>
        {t('musicNetwork.scrobbleHere')}
      </label>
      {on && question && <TakeOverQuestion count={question.count} />}
    </div>
  );
}
