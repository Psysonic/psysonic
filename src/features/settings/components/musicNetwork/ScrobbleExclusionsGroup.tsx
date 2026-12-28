import { useTranslation } from 'react-i18next';
import { SettingsGroup } from '@/features/settings/components/SettingsGroup';
import { SettingsToggle } from '@/features/settings/components/SettingsToggle';
import { useScrobbleExclusionStore } from '@/store/scrobbleExclusionStore';

/** The artists the user keeps from all scrobble services, each with a way back. */
export function ScrobbleExclusionsGroup() {
  const { t } = useTranslation();
  const { artists, alsoOnServer, setAlsoOnServer, setExcluded } = useScrobbleExclusionStore();
  const sorted = [...artists].sort((a, b) => a.localeCompare(b));

  return (
    <SettingsGroup
      title={t('musicNetwork.excluded.title')}
      desc={sorted.length ? undefined : t('musicNetwork.excluded.empty')}
    >
      {sorted.length > 0 && (
        <ul className="scrobble-exclusions">
          {sorted.map(name => (
            <li key={name}>
              <span className="truncate">{name}</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label={`${t('contextMenu.scrobbleAgain')}: ${name}`}
                onClick={() => setExcluded(name, false)}
              >
                {t('contextMenu.scrobbleAgain')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <SettingsToggle
        label={t('musicNetwork.excluded.server')}
        desc={t('musicNetwork.excluded.serverDesc')}
        checked={alsoOnServer}
        onChange={setAlsoOnServer}
      />
    </SettingsGroup>
  );
}
