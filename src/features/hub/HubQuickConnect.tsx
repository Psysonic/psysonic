import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useHubStore } from './hubStore';
import { hubQuickConnect, quickConnectCode, type QuickConnectError } from './hubQuickConnectApi';

type Step = { at: 'enter' } | { at: 'confirm'; code: string; name: string } | { at: 'done'; name: string };

const ERROR_KEY: Record<QuickConnectError, string> = {
  invalid_code: 'settings.hubQcInvalid',
  too_many_failed_attempts: 'settings.hubQcTooMany',
  failed: 'settings.hubQcFailed',
};

/**
 * "Sign in a TV": type the code the TV shows, see which device it is, confirm. Opened on purpose
 * (a row in the device list, an entry in the Play on menu), so the code field takes the focus at
 * once, and each new step moves it to the first thing to read or do in it. `onClose` adds the
 * button that leaves the flow.
 */
export function HubQuickConnect({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation();
  const url = useHubStore(s => s.url);
  const token = useHubStore(s => s.token);
  const [step, setStep] = useState<Step>({ at: 'enter' });
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<QuickConnectError | null>(null);
  const [busy, setBusy] = useState(false);
  const focusRef = useRef<HTMLElement | null>(null);
  const ids = useId();
  const inputId = `${ids}-code`;
  const errorId = `${ids}-error`;

  useEffect(() => {
    focusRef.current?.focus();
  }, [step.at]);

  const check = async (e: FormEvent) => {
    e.preventDefault();
    const code = quickConnectCode(typed);
    if (!code) return setError('invalid_code');
    setBusy(true);
    const r = await hubQuickConnect('check', code, { url, token });
    setBusy(false);
    if ('error' in r) return setError(r.error);
    setError(null);
    setStep({ at: 'confirm', code, name: r.name });
  };

  const approve = async (code: string) => {
    setBusy(true);
    const r = await hubQuickConnect('approve', code, { url, token });
    setBusy(false);
    if ('error' in r) {
      setError(r.error);
      setStep({ at: 'enter' });
      return;
    }
    setTyped('');
    setStep({ at: 'done', name: r.name });
  };

  const restart = () => {
    setTyped('');
    setError(null);
    setStep({ at: 'enter' });
  };

  return (
    <div className="hub-qc">
      {step.at === 'enter' && (
        <form className="hub-qc-step" onSubmit={e => void check(e)}>
          <label htmlFor={inputId} className="hub-qc-text">{t('settings.hubQcIntro')}</label>
          <div className="hub-qc-row">
            <input
              id={inputId}
              ref={el => { focusRef.current = el; }}
              className="input hub-qc-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              spellCheck={false}
              maxLength={12}
              value={typed}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={e => { setTyped(e.target.value); setError(null); }}
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !quickConnectCode(typed)}>
              {t('settings.hubQcContinue')}
            </button>
            {onClose && (
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                {t('common.cancel')}
              </button>
            )}
          </div>
        </form>
      )}

      {step.at === 'confirm' && (
        <div className="hub-qc-step">
          <p className="hub-qc-question" tabIndex={-1} ref={el => { focusRef.current = el; }}>
            {t('settings.hubQcConfirm', { name: step.name })}
          </p>
          <p className="hub-qc-text">{t('settings.hubQcWarning')}</p>
          <div className="hub-qc-row">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void approve(step.code)}>
              {t('settings.hubQcConnect')}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={restart}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {step.at === 'done' && (
        <div className="hub-qc-step">
          <p className="hub-qc-done" role="status" tabIndex={-1} ref={el => { focusRef.current = el; }}>
            <CheckCircle2 size={16} aria-hidden="true" />
            {t('settings.hubQcDone', { name: step.name })}
          </p>
          <div className="hub-qc-row">
            <button type="button" className="btn btn-ghost" onClick={restart}>
              {t('settings.hubQcAnother')}
            </button>
            {onClose && (
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                {t('common.close')}
              </button>
            )}
          </div>
        </div>
      )}

      <div id={errorId} className="hub-qc-error" role="alert">
        {error && (
          <>
            <AlertCircle size={14} aria-hidden="true" />
            {t(ERROR_KEY[error])}
          </>
        )}
      </div>
    </div>
  );
}
