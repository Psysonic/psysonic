import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { X } from 'lucide-react';
import { useArtistInfoFillStore } from '@/features/artist/store/artistInfoFillStore';

/**
 * Grey line on an artist page with no bio while the Last.fm fill is off. Points
 * to the switch under Integrations; the × hides it on every artist page for good.
 */
export default function ArtistInfoFillHint() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dismissHint = useArtistInfoFillStore(s => s.dismissHint);
  return (
    <div
      className="artist-info-fill-hint"
      style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', fontSize: 13, color: 'var(--text-muted)' }}
    >
      <span>{t('musicNetwork.artistInfoFill.emptyHint')}</span>
      <span aria-hidden="true">·</span>
      <button
        type="button"
        className="btn-link"
        style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer' }}
        onClick={() => navigate('/settings', {
          // Opens the Music Network section and scrolls to the switch itself.
          state: {
            tab: 'integrations',
            focus: t('musicNetwork.title'),
            focusText: t('musicNetwork.artistInfoFill.toggle'),
          },
        })}
      >
        {t('musicNetwork.artistInfoFill.emptyHintAction')}
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        style={{ padding: 4, lineHeight: 0, color: 'inherit' }}
        aria-label={t('musicNetwork.artistInfoFill.emptyHintDismiss')}
        data-tooltip={t('musicNetwork.artistInfoFill.emptyHintDismiss')}
        onClick={dismissHint}
      >
        <X size={14} />
      </button>
    </div>
  );
}
