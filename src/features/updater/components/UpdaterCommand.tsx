import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { copyTextToClipboard } from '@/lib/server/serverMagicString';

const COPIED_MS = 1500;

/** A shell command the user runs by hand, with a button that copies it. */
export default function UpdaterCommand({ command, className }: { command: string; className: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    if (!(await copyTextToClipboard(command))) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };

  const label = copied ? t('common.updaterCommandCopied') : t('common.updaterCopyCommand');
  return (
    <div className="update-modal-cmd-row">
      <code className={className}>{command}</code>
      <button
        type="button"
        className="update-modal-cmd-copy"
        onClick={() => { void copy(); }}
        aria-label={label}
        data-tooltip={label}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
      <span className="visually-hidden" role="status">{copied ? t('common.updaterCommandCopied') : ''}</span>
    </div>
  );
}
