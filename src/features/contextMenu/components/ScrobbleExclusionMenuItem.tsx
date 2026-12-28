import { Ban } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { showToast } from '@/lib/dom/toast';
import { isNameExcluded, useScrobbleExclusionStore } from '@/store/scrobbleExclusionStore';

interface Props {
  artistName: string;
  handleAction: (action: () => void) => void;
}

/** Keeps the plays of an artist from all scrobble services, or lets them through again. */
export function ScrobbleExclusionMenuItem({ artistName, handleAction }: Props) {
  const { t } = useTranslation();
  const excluded = useScrobbleExclusionStore(s => isNameExcluded(s.artists, artistName));
  const setExcluded = useScrobbleExclusionStore(s => s.setExcluded);

  return (
    <div
      className="context-menu-item"
      onClick={() => handleAction(() => {
        setExcluded(artistName, !excluded);
        showToast(t(excluded ? 'contextMenu.scrobbleAgainDone' : 'contextMenu.dontScrobbleDone', { name: artistName }));
      })}
    >
      <Ban size={14} /> {t(excluded ? 'contextMenu.scrobbleAgain' : 'contextMenu.dontScrobble')}
    </div>
  );
}
