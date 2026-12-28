import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Server } from 'lucide-react';
import {
  errorDetail,
  errorI18nKey,
  isMusicNetworkError,
  listConnectChoices,
  type BuiltinPreset,
  type PresetId,
  type SelfHostedChoice,
} from '@/music-network';
import { renderPresetIcon } from '@/music-network/ui';
import CustomSelect from '@/ui/CustomSelect';
import { ConnectFields } from './ConnectFields';
import { SelfHostedServiceMenu } from './SelfHostedServiceMenu';

/**
 * "Add a service" list, driven entirely by the preset registry. Token-poll
 * presets connect immediately (browser flow); paste presets expand an inline
 * form built from the manifest's `fields`. Services with a fixed host get a card
 * each, self-hosted ones share the last card and its menu. Adding a provider
 * needs no edit here.
 */
export function ConnectProviderForm({
  connectedPresetIds,
  onConnect,
}: {
  connectedPresetIds: PresetId[];
  onConnect: (presetId: PresetId, fields: Record<string, string>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<PresetId | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<PresetId | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bundled single-instance presets disappear once connected; self-hosted /
  // custom presets can be added repeatedly.
  const { cards, selfHosted, generic } = listConnectChoices();
  const availableCards = cards.filter(
    p => !(p.manifest.credentials === 'bundled' && connectedPresetIds.includes(p.manifest.presetId)),
  );

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const selfHostedChoice = [...selfHosted, ...generic].find(
    c => c.variants.some(v => v.manifest.presetId === expanded),
  ) ?? null;
  const selfHostedPreset = selfHostedChoice?.variants.find(v => v.manifest.presetId === expanded);

  const toMessage = (e: unknown): string => {
    if (!isMusicNetworkError(e)) return t('musicNetwork.connectFailed');
    const message = t(errorI18nKey(e.code));
    const detail = errorDetail(e);
    return detail ? `${message} (${detail})` : message;
  };

  const run = async (preset: BuiltinPreset, payload: Record<string, string>) => {
    const presetId = preset.manifest.presetId;
    // Enforce the manifest's `required` fields client-side so an empty URL/token
    // gives a clear message instead of falling through to a confusing NETWORK error.
    const missing = preset.manifest.fields.find(f => f.required && !(payload[f.name] ?? '').trim());
    if (missing) {
      setError(t('musicNetwork.fieldRequired', { field: t(missing.labelKey) }));
      return;
    }
    setBusy(presetId);
    setError(null);
    try {
      await onConnect(presetId, payload);
      setExpanded(null);
      setFields({});
    } catch (e) {
      setError(toMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const onPrimaryAction = (preset: BuiltinPreset) => {
    const id = preset.manifest.presetId;
    if (preset.manifest.fields.length === 0) {
      void run(preset, {});
    } else {
      setError(null);
      setFields({});
      setExpanded(expanded === id ? null : id);
    }
  };

  const setField = (name: string, value: string) => setFields(f => ({ ...f, [name]: value }));

  const onChooseSelfHosted = ({ preset }: SelfHostedChoice) => {
    setError(null);
    setFields({});
    setExpanded(preset.manifest.presetId);
  };

  const onCancelSelfHosted = () => {
    setError(null);
    setFields({});
    setExpanded(null);
    menuButtonRef.current?.focus();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      <div className="settings-group-title">{t('musicNetwork.addService')}</div>
      {availableCards.map(preset => {
        const id = preset.manifest.presetId;
        const isExpanded = expanded === id;
        const isBusy = busy === id;
        return (
          <div key={id} className="settings-group" style={{ padding: '0.75rem 1rem', marginTop: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{ flexShrink: 0 }} aria-hidden="true">{renderPresetIcon(preset.manifest.icon, 18)}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{preset.manifest.displayName}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t(preset.manifest.descriptionKey)}</div>
              </div>
              <button
                className="btn btn-ghost"
                style={{ fontSize: 12, padding: '4px 12px', flexShrink: 0 }}
                disabled={isBusy}
                onClick={() => onPrimaryAction(preset)}
              >
                {isBusy ? t('musicNetwork.connecting') : t('musicNetwork.connect')}
              </button>
            </div>

            {isExpanded && (
              <ConnectFields
                manifest={preset.manifest}
                values={fields}
                busy={isBusy}
                onChange={setField}
                onSubmit={() => void run(preset, fields)}
              />
            )}
          </div>
        );
      })}
      <div className="settings-group" style={{ padding: '0.75rem 1rem', marginTop: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div style={{ flexShrink: 0 }} aria-hidden="true"><Server size={18} /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{t('musicNetwork.selfHosted')}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t('musicNetwork.selfHostedDesc')}</div>
          </div>
          <SelfHostedServiceMenu
            buttonRef={menuButtonRef}
            selfHosted={selfHosted}
            generic={generic}
            selected={selfHostedChoice}
            disabled={selfHostedPreset !== undefined && busy === selfHostedPreset.manifest.presetId}
            onSelect={onChooseSelfHosted}
          />
        </div>
        {selfHostedChoice && selfHostedPreset && (
          <ConnectFields
            manifest={selfHostedPreset.manifest}
            values={fields}
            busy={busy === selfHostedPreset.manifest.presetId}
            onChange={setField}
            onSubmit={() => void run(selfHostedPreset, fields)}
            onCancel={onCancelSelfHosted}
            focusKey={selfHostedChoice.preset.manifest.presetId}
          >
            {selfHostedChoice.variants.length > 1 && (
              <div className="form-group">
                <label style={{ fontSize: 12 }} aria-hidden="true">{t('musicNetwork.interface')}</label>
                <CustomSelect
                  ariaLabel={t('musicNetwork.interface')}
                  value={selfHostedPreset.manifest.presetId}
                  options={selfHostedChoice.variants.map(({ manifest }) => ({
                    value: manifest.presetId,
                    label: manifest.connectVariant ? t(manifest.connectVariant.labelKey) : manifest.displayName,
                  }))}
                  onChange={id => {
                    const variant = selfHostedChoice.variants.find(v => v.manifest.presetId === id);
                    if (variant) setExpanded(variant.manifest.presetId);
                  }}
                />
              </div>
            )}
          </ConnectFields>
        )}
      </div>
      {/* Selectable: the transport detail in a NETWORK error is what a bug report
          needs verbatim, and the app disables text selection everywhere else. */}
      {error && <p data-selectable style={{ fontSize: 12, color: 'var(--danger)' }}>{error}</p>}
    </div>
  );
}
