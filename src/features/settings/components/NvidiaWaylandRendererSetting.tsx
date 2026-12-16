import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { commands, type NvidiaWaylandRendererStatus } from '@/generated/bindings';
import { NVIDIA_WAYLAND_RENDERER_CHANGED } from '@/lib/api/platformShell';
import { showToast } from '@/lib/dom/toast';
import { SettingsToggle } from './SettingsToggle';

export function NvidiaWaylandRendererSetting() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<NvidiaWaylandRendererStatus>();
  const [busy, setBusy] = useState(false);
  const [restartAt, setRestartAt] = useState<number>();
  const [seconds, setSeconds] = useState(3);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void commands.getNvidiaWaylandRenderer().then(result => {
        if (active && result.status === 'ok') setStatus(result.data);
      }).catch(() => {});
    };
    refresh();
    window.addEventListener(NVIDIA_WAYLAND_RENDERER_CHANGED, refresh);
    return () => {
      active = false;
      window.removeEventListener(NVIDIA_WAYLAND_RENDERER_CHANGED, refresh);
    };
  }, []);

  useEffect(() => {
    if (restartAt === undefined) return;
    const timer = window.setInterval(() => {
      const remaining = restartAt - performance.now();
      if (remaining > 0) {
        setSeconds(Math.ceil(remaining / 1000));
        return;
      }
      window.clearInterval(timer);
      setRestartAt(undefined);
      setRestarting(true);
      void commands.restartNvidiaWaylandRenderer().then(result => {
        if (result.status === 'error') throw new Error(result.error);
      }).catch(() => {
        setRestarting(false);
        showToast(t('settings.linuxNvidiaRendererError'), 5000, 'error');
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [restartAt, t]);

  if (!status?.available) return null;

  const title = t('settings.linuxNvidiaRenderer');
  const note = status.confirmationRequired ? t('settings.linuxNvidiaRendererTrial')
    : status.recovered ? t('settings.linuxNvidiaRendererRecovered')
    : status.enabled !== status.active ? t('settings.linuxNvidiaRendererRestartRequired')
    : status.active ? t('common.active') : undefined;
  const update = async (operation: ReturnType<typeof commands.getNvidiaWaylandRenderer>) => {
    setBusy(true);
    try {
      const result = await operation;
      if (result.status === 'error') throw new Error(result.error);
      setStatus(result.data);
    }
    catch { showToast(t('settings.linuxNvidiaRendererError'), 5000, 'error'); }
    finally { setBusy(false); }
  };

  return (
    <>
      <div className="settings-section-divider" />
      <SettingsToggle
        label={title}
        badge="Alpha"
        searchText={title}
        id="nvidia-wayland-renderer"
        desc={t('settings.linuxNvidiaRendererDesc', { command: '--reset-nvidia-wayland-renderer' })}
        note={note && <span role="status">{note}</span>}
        checked={status.enabled}
        disabled={busy || restarting || restartAt !== undefined}
        onChange={enabled => void update(commands.setNvidiaWaylandRenderer(enabled))}
      />
      {status.confirmationRequired && (
        <button type="button" className="btn btn-sm btn-surface" disabled={busy}
          onClick={() => void update(commands.confirmNvidiaWaylandRenderer())}>
          {t('common.save')}
        </button>
      )}
      {status.enabled !== status.active && (
        <div className="settings-hint settings-hint-info settings-hint-action">
          {restartAt !== undefined || restarting ? (
            <>
              <span role="status">{restarting ? t('common.updaterRestarting') : t('common.updaterRestartingIn', { n: seconds })}</span>
              {!restarting && <button type="button" className="btn btn-sm btn-surface" onClick={() => setRestartAt(undefined)}>
                {t('common.cancel')}
              </button>}
            </>
          ) : (
            <button type="button" className="btn btn-sm btn-surface" disabled={busy} onClick={() => {
              setSeconds(3);
              setRestartAt(performance.now() + 3000);
            }}>
              {t('common.updaterRestartNow')}
            </button>
          )}
        </div>
      )}
    </>
  );
}
