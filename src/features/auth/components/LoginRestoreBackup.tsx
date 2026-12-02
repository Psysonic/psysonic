import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { importAnyBackupFromPath, pickBackupImportPath } from '@/features/settings/utils/backup';
import { showToast } from '@/lib/dom/toast';

interface Props {
  /** Saved servers exist, so a restore replaces settings the user already has. */
  hasExistingData: boolean;
  disabled?: boolean;
}

/**
 * Login → "Restore from backup": brings settings, servers and library databases over
 * from another computer before the first login. The import reloads the window.
 */
export function LoginRestoreBackup({ hasExistingData, disabled }: Props) {
  const { t } = useTranslation();
  const [restoring, setRestoring] = useState(false);

  const handleRestore = async () => {
    if (hasExistingData && !window.confirm(t('settings.backupImportAnyConfirm'))) return;
    const path = await pickBackupImportPath();
    if (!path) return;
    setRestoring(true);
    try {
      await importAnyBackupFromPath(path);
    } catch (e) {
      console.error('Import failed', e);
      showToast(t('settings.backupImportError'), 4000, 'error');
      setRestoring(false);
    }
  };

  return (
    <div className="login-restore">
      <div className="login-divider"><span>{t('login.anotherComputer')}</span></div>
      <button
        type="button"
        className="btn btn-surface login-restore-btn"
        onClick={() => { void handleRestore(); }}
        disabled={disabled || restoring}
        aria-busy={restoring}
      >
        <Download size={16} aria-hidden="true" />
        {restoring ? t('login.restoringBackup') : t('login.restoreBackup')}
      </button>
    </div>
  );
}
