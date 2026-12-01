import { useTranslation } from 'react-i18next';
import { tooltipAttrs } from '@/ui/tooltipAttrs';

/**
 * Small mark next to a heading whose content Psysonic filled in from Last.fm:
 * the Psysonic wave in an accent frame with a Last.fm-red dot. The tooltip says
 * where the content came from and that it stays in the app.
 */
export default function LastfmFillMark({ size = 16 }: { size?: number }) {
  const { t } = useTranslation();
  return (
    <span
      className="lastfm-fill-mark"
      role="img"
      tabIndex={0}
      style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, cursor: 'default' }}
      {...tooltipAttrs(t('musicNetwork.artistInfoFill.markTooltip'))}
    >
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="6" stroke="var(--accent)" strokeWidth="1.8" />
        <path
          d="M6 13c1.2-3 2.4-3 3.6 0s2.4 3 3.6 0 2.4-3 3.6 0"
          stroke="var(--accent)"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="18.5" cy="5.5" r="3" fill="#d51007" />
      </svg>
    </span>
  );
}
