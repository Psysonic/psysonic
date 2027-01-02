import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useThemeStore } from '@/store/themeStore';
import { useOverflowTooltip } from '@/lib/hooks/useOverflowTooltip';
import { ChevronLeft, ChevronRight, Heart, Play, Radio, X } from 'lucide-react';
import type { InternetRadioStation } from '@/lib/api/subsonicTypes';
import { CoverArtImage } from '@/cover/CoverArtImage';
import { radioCoverRef } from '@/cover/ref';
import { COVER_DENSE_GRID_MIN_CELL_CSS_PX } from '@/cover/layoutSizes';
import { radioStationKey, sameRadioStation } from '@/features/radio';
import { useAuthStore } from '@/store/authStore';
import { serverListDisplayLabel } from '@/lib/server/serverDisplayName';
import { useRailScroll } from '@/lib/hooks/useRailScroll';

interface RadioStationRowProps {
  title: string;
  stations: InternetRadioStation[];
  currentRadio: InternetRadioStation | null;
  isPlaying: boolean;
  onPlay: (s: InternetRadioStation) => void;
  onUnfavorite: (station: InternetRadioStation) => void;
  hideTitle?: boolean;
}

export function RadioStationRow({
  title, stations, currentRadio, isPlaying, onPlay, onUnfavorite, hideTitle = false,
}: RadioStationRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { showLeft, showRight, measure, scrollByPage } = useRailScroll({
    scrollRef,
    itemCount: stations.length,
    resetKey: stations[0] ? radioStationKey(stations[0]) : '',
  });
  const servers = useAuthStore(s => s.servers);
  const serverLabelById = useMemo(() => new Map(
    servers.map(server => [server.id, serverListDisplayLabel(server, servers)]),
  ), [servers]);
  const showServerLabels = new Set(stations.map(station => station.serverId).filter(Boolean)).size > 1;

  return (
    <section className="album-row-section">
      <div className="album-row-header">
        {!hideTitle && (
          <h2 className="section-title" style={{ marginBottom: 0 }}>{title}</h2>
        )}
        <div className="album-row-nav" style={hideTitle ? { marginLeft: 'auto' } : undefined}>
          <button className={`nav-btn${!showLeft ? ' disabled' : ''}`} onClick={() => scrollByPage('left')} disabled={!showLeft}>
            <ChevronLeft size={20} />
          </button>
          <button className={`nav-btn${!showRight ? ' disabled' : ''}`} onClick={() => scrollByPage('right')} disabled={!showRight}>
            <ChevronRight size={20} />
          </button>
        </div>
      </div>
      <div className="album-grid-wrapper">
        <div className="album-grid" ref={scrollRef} onScroll={measure}>
          {stations.map(s => (
            <RadioFavCard
              key={radioStationKey(s)}
              station={s}
              isActive={sameRadioStation(currentRadio, s)}
              isPlaying={isPlaying}
              serverLabel={showServerLabels && s.serverId ? serverLabelById.get(s.serverId) : undefined}
              onPlay={() => onPlay(s)}
              onUnfavorite={() => onUnfavorite(s)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

interface RadioFavCardProps {
  station: InternetRadioStation;
  isActive: boolean;
  isPlaying: boolean;
  serverLabel?: string;
  onPlay: () => void;
  onUnfavorite: () => void;
}

function RadioFavCard({ station: s, isActive, isPlaying, serverLabel, onPlay, onUnfavorite }: RadioFavCardProps) {
  const { t } = useTranslation();
  const showCardTooltips = useThemeStore(st => st.showCardTooltips);
  const nameTooltip = useOverflowTooltip(s.name, showCardTooltips);
  return (
    <div className={`album-card card${isActive ? ' radio-card-active' : ''}`}>
      <div className="album-card-cover">
        {s.coverArt ? (
          <CoverArtImage
            coverRef={radioCoverRef(s)}
            displayCssPx={COVER_DENSE_GRID_MIN_CELL_CSS_PX}
            surface="dense"
            alt={s.name}
            className="album-card-cover-img"
          />
        ) : (
          <div className="album-card-cover-placeholder playlist-card-icon">
            <Radio size={48} strokeWidth={1.2} />
          </div>
        )}
        {isActive && isPlaying && (
          <div className="radio-live-overlay">
            <span className="radio-live-badge">{t('radio.live')}</span>
          </div>
        )}
        <div className="album-card-play-overlay">
          <button
            className="album-card-details-btn"
            onClick={onPlay}
            aria-label={isActive && isPlaying ? t('radio.stopStation') : t('radio.playStation')}
          >
            {isActive && isPlaying ? <X size={15} /> : <Play size={15} fill="currentColor" />}
          </button>
        </div>
      </div>
      <div className="album-card-info">
        <div className="album-card-title" {...nameTooltip}>{s.name}</div>
        <div className="album-card-artist" style={{ display: 'flex', alignItems: 'center' }}>
          {serverLabel && <span style={{ marginRight: 6 }}>{serverLabel}</span>}
          <button
            className="radio-favorite-btn active"
            style={{ background: 'none', border: 'none', padding: '2px', cursor: 'pointer', display: 'flex' }}
            onClick={onUnfavorite}
            aria-label={t('radio.unfavorite')}
            data-tooltip={t('radio.unfavorite')}
          >
            <Heart size={12} fill="currentColor" />
          </button>
        </div>
      </div>
    </div>
  );
}
