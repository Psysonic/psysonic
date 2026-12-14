import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getMiniPlayerAnchor, setMiniPlayerAnchor, type MiniPlayerAnchor } from '@/lib/api/miniPlayer';
import CustomSelect from '@/ui/CustomSelect';
import { SettingsField, SettingsSubCard } from '@/features/settings/components/SettingsSubCard';

/** Screen position the mini player opens at and returns to on reset. */
export function MiniPlayerPositionSetting() {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<MiniPlayerAnchor>('bottom-right');

  useEffect(() => {
    getMiniPlayerAnchor()
      .then(saved => { if (saved) setAnchor(saved); })
      .catch(() => {});
  }, []);

  const options: { value: MiniPlayerAnchor; label: string }[] = [
    { value: 'top-left', label: t('settings.miniPlayerPositionTopLeft') },
    { value: 'top-center', label: t('settings.miniPlayerPositionTopCenter') },
    { value: 'top-right', label: t('settings.miniPlayerPositionTopRight') },
    { value: 'bottom-left', label: t('settings.miniPlayerPositionBottomLeft') },
    { value: 'bottom-center', label: t('settings.miniPlayerPositionBottomCenter') },
    { value: 'bottom-right', label: t('settings.miniPlayerPositionBottomRight') },
  ];

  const choose = (value: string) => {
    const next = value as MiniPlayerAnchor;
    const previous = anchor;
    setAnchor(next);
    setMiniPlayerAnchor({ anchor: next }).catch(() => setAnchor(previous));
  };

  return (
    <SettingsSubCard>
      <SettingsField label={t('settings.miniPlayerPosition')} desc={t('settings.miniPlayerPositionDesc')}>
        <CustomSelect value={anchor} onChange={choose} options={options} />
      </SettingsField>
    </SettingsSubCard>
  );
}
