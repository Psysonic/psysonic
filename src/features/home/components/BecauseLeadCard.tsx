import { useMemo } from 'react';
import { Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ArtistCoverArtImage } from '@/cover/ArtistCoverArtImage';
import { coverServerScopeForServerId } from '@/cover/serverScope';
import { useNavigateToArtist } from '@/features/artist';
import type { BecauseYouLikeAnchor } from '@/features/home/store/becauseYouLikeCache';
import { usePlayerStore } from '@/features/playback';

/** Widest the card gets (`.because-lead` max-width). */
const LEAD_ART_CSS_PX = 460;

interface Props {
  anchor: BecauseYouLikeAnchor;
  disableArtwork: boolean;
}

/** First card of the "Because you listened" rail: the artist the albums are based on. */
export default function BecauseLeadCard({ anchor, disableArtwork }: Props) {
  const { t } = useTranslation();
  const navigateToArtist = useNavigateToArtist();
  const openContextMenu = usePlayerStore(s => s.openContextMenu);
  const serverScope = useMemo(() => coverServerScopeForServerId(anchor.serverId), [anchor.serverId]);
  const openArtist = () => navigateToArtist(anchor.id, { serverId: anchor.serverId });

  return (
    <div
      className="because-lead card"
      role="button"
      tabIndex={0}
      onClick={openArtist}
      onKeyDown={e => { if (e.key === 'Enter') openArtist(); }}
      onContextMenu={e => {
        e.preventDefault();
        openContextMenu(
          e.clientX,
          e.clientY,
          { id: anchor.id, name: anchor.name, serverId: anchor.serverId },
          'artist',
        );
      }}
    >
      <div className="because-lead-art">
        <Users size={48} strokeWidth={1.5} aria-hidden="true" />
        {!disableArtwork && (
          <ArtistCoverArtImage
            key={`${anchor.serverId}:${anchor.id}`}
            artistId={anchor.id}
            serverScope={serverScope}
            displayCssPx={LEAD_ART_CSS_PX}
            surface="sparse"
            ensurePriority="high"
            alt=""
            onError={e => { e.currentTarget.style.display = 'none'; }}
          />
        )}
      </div>
      <span className="because-lead-label">
        {t(anchor.bySound ? 'home.soundsLike' : 'home.similarTo', { artist: anchor.name })}
      </span>
    </div>
  );
}
