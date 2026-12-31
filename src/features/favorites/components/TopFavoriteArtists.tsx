import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Users } from 'lucide-react';
import { ArtistCoverArtImage } from '@/cover/ArtistCoverArtImage';
import { COVER_DENSE_GRID_MIN_CELL_CSS_PX } from '@/cover/layoutSizes';
import { coverServerScopeForServerId } from '@/cover/serverScope';
import { useThemeStore } from '@/store/themeStore';
import { useOverflowTooltip } from '@/lib/hooks/useOverflowTooltip';
import { useRailScroll } from '@/lib/hooks/useRailScroll';
import { NowPlayingMarker, useIsNowPlaying } from '@/features/playback';

export interface TopFavoriteArtist {
  id: string;
  name: string;
  count: number;
  coverArtId: string;
  /** Present when favorites are merged across servers. */
  serverId?: string;
  /** Raw artist id for song filtering (without server prefix). */
  artistId?: string;
}

interface TopFavoriteArtistsRowProps {
  title: string;
  artists: TopFavoriteArtist[];
  selectedKey: string | null;
  onToggle: (key: string) => void;
  hideTitle?: boolean;
}

export function TopFavoriteArtistsRow({
  title, artists, selectedKey, onToggle, hideTitle = false,
}: TopFavoriteArtistsRowProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const { showLeft, showRight, measure, scrollByPage } = useRailScroll({
    scrollRef,
    itemCount: artists.length,
    resetKey: artists[0]?.id ?? '',
  });

  return (
    <section className="album-row-section">
      <div className="album-row-header">
        {!hideTitle && (
          <h2 className="section-title" style={{ marginBottom: 0 }}>{title}</h2>
        )}
        <div className="album-row-nav" style={hideTitle ? { marginLeft: 'auto' } : undefined}>
          <button className={`nav-btn ${!showLeft ? 'disabled' : ''}`} onClick={() => scrollByPage('left')} disabled={!showLeft}>
            <ChevronLeft size={20} />
          </button>
          <button className={`nav-btn ${!showRight ? 'disabled' : ''}`} onClick={() => scrollByPage('right')} disabled={!showRight}>
            <ChevronRight size={20} />
          </button>
        </div>
      </div>

      <div className="album-grid-wrapper">
        <div className="album-grid" ref={scrollRef} onScroll={measure}>
          {artists.map(a => (
            <TopFavoriteArtistCard
              key={a.id}
              artist={a}
              isSelected={selectedKey === a.id}
              onClick={() => onToggle(a.id)}
              songCountLabel={t('favorites.topArtistsSongCount', { count: a.count })}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

interface TopFavoriteArtistCardProps {
  artist: TopFavoriteArtist;
  isSelected: boolean;
  onClick: () => void;
  songCountLabel: string;
}

function TopFavoriteArtistCard({ artist, isSelected, onClick, songCountLabel }: TopFavoriteArtistCardProps) {
  const coverId = artist.coverArtId;
  const artistEntityId = artist.artistId ?? artist.coverArtId;
  const showCardTooltips = useThemeStore(s => s.showCardTooltips);
  const nameTooltip = useOverflowTooltip(artist.name, showCardTooltips);
  // `id` carries a server prefix when favourites are merged across servers.
  const isNowPlaying = useIsNowPlaying('artist', artist.artistId ?? artist.id, artist.serverId);

  return (
    <div
      className={`artist-card card${isSelected ? ' artist-card-selected' : ''}${isNowPlaying ? ' artist-card--now-playing' : ''}`}
      onClick={onClick}
      style={isSelected ? { outline: '2px solid var(--accent)', outlineOffset: '-2px', borderRadius: 12 } : undefined}
    >
      <div className="artist-card-avatar">
        {coverId ? (
          <ArtistCoverArtImage
            artistId={artistEntityId}
            coverArt={artist.coverArtId}
            serverScope={coverServerScopeForServerId(artist.serverId)}
            displayCssPx={COVER_DENSE_GRID_MIN_CELL_CSS_PX}
            surface="dense"
            alt={artist.name}
            loading="lazy"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
              e.currentTarget.parentElement?.classList.add('fallback-visible');
            }}
          />
        ) : (
          <Users size={32} color="var(--text-muted)" />
        )}
        {isNowPlaying && <NowPlayingMarker variant="round" />}
      </div>
      <div className="artist-card-info">
        <span className="artist-card-name" {...nameTooltip}>{artist.name}</span>
        <span className="artist-card-meta">{songCountLabel}</span>
      </div>
    </div>
  );
}
