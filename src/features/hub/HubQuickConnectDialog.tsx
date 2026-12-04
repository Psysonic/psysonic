import { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HubQuickConnect } from './HubQuickConnect';

/** "Sign in a TV" as a small dialog, opened from the Play on menu. Escape or a click beside it closes it. */
export function HubQuickConnectDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const titleId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return createPortal(
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-content hub-qc-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h3 id={titleId} className="hub-qc-dialog__title">{t('settings.hubQcTitle')}</h3>
        <HubQuickConnect onClose={onClose} />
      </div>
    </div>,
    document.body,
  );
}
