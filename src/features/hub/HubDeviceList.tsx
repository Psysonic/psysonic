import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { HubDeviceIcon } from './HubDeviceIcon';
import { HubQuickConnect } from './HubQuickConnect';
import { useHubStore } from './hubStore';

/**
 * The devices connected to the hub, with this one and the playing one marked. The last row signs
 * in a TV: it opens the code field in place, and the TV then shows up in the list above it.
 */
export function HubDeviceList() {
  const { t } = useTranslation();
  const devices = useHubStore(s => s.devices);
  const deviceId = useHubStore(s => s.deviceId);
  const remoteState = useHubStore(s => s.remoteState);
  const [signingIn, setSigningIn] = useState(false);
  const addRef = useRef<HTMLButtonElement | null>(null);

  const closeSignIn = () => {
    setSigningIn(false);
    requestAnimationFrame(() => addRef.current?.focus());
  };

  return (
    <div className="hub-settings-devices">
      {devices.map(d => {
        return (
          <div key={d.id} className={`hub-settings-device${d.active ? ' is-active' : ''}`}>
            <HubDeviceIcon device={d} size={16} aria-hidden="true" />
            <span className="hub-settings-device-name">{d.name}</span>
            {d.id === deviceId && <span className="hub-settings-chip">{t('settings.hubThisDevice')}</span>}
            {d.active && <span className="hub-settings-chip is-playing">{t('settings.hubPlaying')}</span>}
          </div>
        );
      })}
      {signingIn ? (
        <section className="hub-settings-device-signin" aria-label={t('settings.hubQcTitle')}>
          <HubQuickConnect onClose={closeSignIn} />
        </section>
      ) : (
        <button ref={addRef} type="button" className="hub-settings-device hub-settings-device-add" onClick={() => setSigningIn(true)}>
          <Plus size={16} aria-hidden="true" />
          <span className="hub-settings-device-name">{t('settings.hubQcTitle')}</span>
        </button>
      )}
      {remoteState?.title && (
        <div className="hub-settings-remote-track">
          {t('settings.hubRemote')}: {remoteState.playing ? '▶' : '⏸'} {remoteState.artist} – {remoteState.title}
        </div>
      )}
    </div>
  );
}
