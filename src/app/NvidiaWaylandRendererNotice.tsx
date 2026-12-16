import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Monitor } from 'lucide-react';
import { commands } from '@/generated/bindings';
import { confirmNvidiaWaylandRenderer } from '@/lib/api/platformShell';
import { showToast } from '@/lib/dom/toast';
import { useWindowVisibility } from '@/lib/hooks/useWindowVisibility';
import { IS_LINUX } from '@/lib/util/platform';
import Modal from '@/ui/Modal';

// Route changes and remounts in this window must not prompt again.
let trialNoticeShown = false;

export function NvidiaWaylandRendererNotice() {
  const { t } = useTranslation();
  const hidden = useWindowVisibility();
  const [deadline, setDeadline] = useState<number>();
  const [seconds, setSeconds] = useState(0);
  const [action, setAction] = useState<'save' | 'revert'>();
  useEffect(() => {
    if (!IS_LINUX || hidden || trialNoticeShown) return;
    let active = true;
    void commands.beginNvidiaWaylandRendererConfirmation().then(result => {
      if (!active || trialNoticeShown || result.status === 'error' || !result.data.confirmationRequired) return;
      const { trialRemainingMs } = result.data;
      if (trialRemainingMs === null) return;
      trialNoticeShown = true;
      setDeadline(performance.now() + trialRemainingMs);
      setSeconds(Math.ceil(trialRemainingMs / 1000));
    }).catch(() => {});
    return () => { active = false; };
  }, [hidden]);

  useEffect(() => {
    if (deadline === undefined) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, deadline - performance.now());
      setSeconds(Math.ceil(remaining / 1000));
      if (remaining === 0) window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const busy = action !== undefined || seconds === 0;
  const reject = async () => {
    if (busy) return;
    setAction('revert');
    try {
      const result = await commands.rejectNvidiaWaylandRendererTrial();
      if (result.status === 'error') throw new Error(result.error);
    } catch {
      setAction(undefined);
      showToast(t('settings.linuxNvidiaRendererError'), 5000, 'error');
    }
  };
  const confirm = async () => {
    if (busy) return;
    setAction('save');
    try {
      await confirmNvidiaWaylandRenderer();
      setDeadline(undefined);
    } catch { showToast(t('settings.linuxNvidiaRendererError'), 5000, 'error'); }
    finally { setAction(undefined); }
  };

  return (
    <Modal
      open={deadline !== undefined}
      onClose={() => void reject()}
      title={t('settings.linuxNvidiaRenderer')}
      subtitle="Alpha"
      icon={<Monitor size={20} />}
      size="sm"
      closeLabel={t('common.cancel')}
      footer={<>
        <button type="button" className="btn btn-ghost" autoFocus disabled={busy} onClick={() => void reject()}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirm()}>{t('common.save')}</button>
      </>}
    >
      <div style={{ padding: 'var(--space-4) var(--space-5)' }}>
        <p>{t('settings.linuxNvidiaRendererTrial')}</p>
        <p role="timer" style={{ marginTop: 'var(--space-3)', fontVariantNumeric: 'tabular-nums' }}>
          {seconds > 0 && action !== 'revert' ? t('common.updaterRestartingIn', { n: seconds }) : t('common.updaterRestarting')}
        </p>
      </div>
    </Modal>
  );
}
