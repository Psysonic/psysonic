import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { PresetManifest } from '@/music-network';

/** The connect form of one preset, built from its manifest's `fields`. */
export function ConnectFields({
  manifest,
  values,
  busy,
  onChange,
  onSubmit,
  onCancel,
  focusKey,
  children,
}: {
  manifest: PresetManifest;
  values: Record<string, string>;
  busy: boolean;
  onChange: (name: string, value: string) => void;
  onSubmit: () => void;
  /** Adds a cancel button next to the connect button. */
  onCancel?: () => void;
  /** Focuses the first field whenever this changes; leave out to keep focus. */
  focusKey?: string;
  /** Extra controls between the fields and the buttons. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const firstField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusKey) firstField.current?.focus();
  }, [focusKey]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.75rem' }}>
      {manifest.fields.map((field, index) => {
        const id = `${baseId}-${field.name}`;
        return (
          <div className="form-group" key={field.name}>
            <label htmlFor={id} style={{ fontSize: 12 }}>{t(field.labelKey)}</label>
            <input
              id={id}
              ref={index === 0 ? firstField : undefined}
              className="input"
              type={field.type === 'password' ? 'password' : field.type === 'url' ? 'url' : 'text'}
              placeholder={field.placeholder}
              aria-describedby={field.helpKey ? `${id}-help` : undefined}
              value={values[field.name] ?? ''}
              onChange={e => onChange(field.name, e.target.value)}
            />
            {field.helpKey && (
              <div
                id={`${id}-help`}
                style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, whiteSpace: 'pre-line', lineHeight: 1.5 }}
              >
                {t(field.helpKey)}
              </div>
            )}
          </div>
        );
      })}
      {children}
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button className="btn btn-primary" style={{ fontSize: 12 }} disabled={busy} onClick={onSubmit}>
          {busy ? t('musicNetwork.connecting') : t('musicNetwork.connect')}
        </button>
        {onCancel && (
          <button className="btn btn-ghost" style={{ fontSize: 12 }} disabled={busy} onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
      </div>
    </div>
  );
}
