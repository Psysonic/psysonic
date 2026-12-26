import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { SubsonicAlbum, SubsonicSong } from '@/lib/api/subsonicTypes';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { previewInputFromSong, usePreviewStore } from '@/features/playback/store/previewStore';
import { useOrbitSongRowBehavior } from '@/features/orbit';
import { songToTrack } from '@/lib/media/songToTrack';
import { useDragDrop } from '@/lib/dnd/DragDropContext';
import { useDragPressHandle } from '@/lib/dnd/useDragPress';
import { useTrackListCursor } from '@/lib/hooks/useTrackListCursor';
import { fittedWidth, useTracklistColumns, type ColDef } from '@/lib/hooks/useTracklistColumns';
import ArtistTopTrackCover from '@/features/artist/components/ArtistTopTrackCover';
import ArtistAllTracksRow, {
  type ArtistAllTracksRowCallbacks,
} from '@/features/artist/components/ArtistAllTracksRow';
import { topSongAlbumForCover } from '@/features/artist/components/topSongAlbumForCover';
import {
  ARTIST_ALL_TRACKS_COLUMNS,
  ARTIST_TOP_TRACKS_STORAGE_KEY,
} from '@/features/artist/utils/artistAllTracksColumns';
import { appendServerQuery, buildArtistDetailPath } from '@/lib/navigation/detailServerScope';
import { useThemeStore } from '@/store/themeStore';
import { TracklistHeader } from '@/ui/tracklist/TracklistHeader';
import { TracklistViewport } from '@/ui/tracklist/TracklistViewport';
import { TracklistCell } from '@/ui/tracklist/TracklistCell';
import { measureColumnContent, songColumnTexts } from '@/ui/tracklist/measureColumnContent';

type TopTracksColumns = ReturnType<typeof useTracklistColumns>;

interface Props {
  topSongs: SubsonicSong[];
  loading?: boolean;
  albums: SubsonicAlbum[];
  playTopSongWithContinuation: (startIndex: number) => Promise<void>;
  /** Empty-state copy; the section swaps it for the Personal source. */
  emptyMessage?: string;
  /** Rows shown before the list is expanded; absent = always show every row. */
  collapsedCount?: number;
  /** Column state owned by the section so its header picker can drive both tabs. */
  columns?: TopTracksColumns;
}

/**
 * The ranked tracks for an artist (Community or Personal). Named and spaced by
 * the tab strip above it, so it renders the table alone.
 */
export default function ArtistDetailTopTracks(props: Props) {
  if (props.columns) return <ArtistDetailTopTracksView {...props} columns={props.columns} />;
  return <ArtistDetailTopTracksWithColumns {...props} />;
}

function ArtistDetailTopTracksWithColumns(props: Props) {
  const columns = useTracklistColumns(ARTIST_ALL_TRACKS_COLUMNS, ARTIST_TOP_TRACKS_STORAGE_KEY);
  return <ArtistDetailTopTracksView {...props} columns={columns} />;
}

function ArtistDetailTopTracksView({
  topSongs, loading = false, albums, playTopSongWithContinuation, emptyMessage,
  collapsedCount, columns,
}: Props & { columns: TopTracksColumns }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const currentTrack = usePlayerStore(s => s.currentTrack);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const openContextMenu = usePlayerStore(s => s.openContextMenu);
  const previewingId = usePreviewStore(s => s.previewingId);
  const previewAudioStarted = usePreviewStore(s => s.audioStarted);
  const showBitrate = useThemeStore(s => s.showBitrate);
  const { orbitActive, doubleClickToPlay, queueHint, addTrackToOrbit } = useOrbitSongRowBehavior();
  const psyDrag = useDragDrop();
  const dragPress = useDragPressHandle();
  const {
    visibleCols, gridStyle, colWidths, contentWidth, colVisible, setColumnWidth, startResize,
    moveColumn, toggleColumn, resetColumns, tracklistRef,
  } = columns;
  const [expanded, setExpanded] = useState(false);
  const hiddenCount = collapsedCount == null ? 0 : Math.max(0, topSongs.length - collapsedCount);
  // Always a prefix of the ranking, so a row index stays valid for the full list
  // that playback continues through.
  const visibleSongs = useMemo(
    () => (hiddenCount > 0 && !expanded ? topSongs.slice(0, collapsedCount) : topSongs),
    [topSongs, hiddenCount, expanded, collapsedCount],
  );
  const cursorKeys = useMemo(() => visibleSongs.map((song, idx) => `${song.id}:${idx}`), [visibleSongs]);
  const cursor = useTrackListCursor({
    keys: cursorKeys,
    onActivate: idx => {
      const song = visibleSongs[idx];
      if (!song) return;
      if (orbitActive) addTrackToOrbit(song.id, song.serverId);
      else void playTopSongWithContinuation(idx);
    },
  });

  // The offline and local-index branches leave the ranking empty while the full
  // list still has tracks. Without this the tab would show a bare header row —
  // and it must not claim the artist has no tracks, because the neighbouring tab
  // may well be listing hundreds. Only the ranking is missing.
  if (!loading && topSongs.length === 0) {
    return (
      <div className="empty-state" style={{ padding: '2rem 0' }}>
        {emptyMessage ?? t('artistDetail.topTracksEmpty')}
      </div>
    );
  }

  const handleAutofit = (colIndex: number) => {
    const col = visibleCols[colIndex];
    const root = tracklistRef.current;
    if (!col || !root) return;
    const content = measureColumnContent(root, col.key, songColumnTexts(visibleSongs, col.key));
    setColumnWidth(col.key, fittedWidth(content, col.minWidth));
  };

  const header = (
    <TracklistHeader
      cols={visibleCols}
      gridStyle={gridStyle}
      renderLabel={col => (col.key === 'num' ? '#' : col.i18nKey ? t(`albumDetail.${col.i18nKey}`) : '')}
      onResizeStart={(e, colIndex) => {
        const col = visibleCols[colIndex];
        if (col) startResize(e, col.key);
      }}
      onAutofit={handleAutofit}
      onResizeBy={(colIndex, deltaPx) => {
        const col = visibleCols[colIndex];
        if (col) setColumnWidth(col.key, (colWidths[col.key] ?? col.defaultWidth) + deltaPx);
      }}
      onReorder={moveColumn}
      menu={{
        allColumns: ARTIST_ALL_TRACKS_COLUMNS,
        colVisible,
        toggleColumn,
        resetColumns,
        onFitAll: () => visibleCols.forEach((_, i) => handleAutofit(i)),
      }}
      widthOf={key => colWidths[key] ?? 0}
      t={t}
    />
  );

  const renderCover = (song: SubsonicSong) => {
    const albumForCover = topSongAlbumForCover(song, albums);
    return albumForCover ? <ArtistTopTrackCover album={albumForCover} /> : null;
  };

  const cb: ArtistAllTracksRowCallbacks = {
    activate: (song, index, e) => {
      if ((e.target as HTMLElement).closest('button, a, input')) return;
      cursor.setCursorFromClick(index, e);
      if (orbitActive) { queueHint(); return; }
      if (doubleClickToPlay) return;
      void playTopSongWithContinuation(index);
    },
    doubleClick: (song, index, e) => {
      if ((e.target as HTMLElement).closest('button, a, input')) return;
      if (orbitActive) addTrackToOrbit(song.id, song.serverId);
      else void playTopSongWithContinuation(index);
    },
    context: (song, e) => {
      e.preventDefault();
      openContextMenu(e.clientX, e.clientY, songToTrack(song), 'song');
    },
    mouseDownRow: (song, e) => {
      dragPress.arm(e, {
        canStart: ev => !(ev.target as HTMLElement).closest('button, a, input'),
        onStart: me => psyDrag.startDrag(
          { data: JSON.stringify({ type: 'song', track: songToTrack(song) }), label: song.title },
          me.clientX, me.clientY,
        ),
      });
    },
    play: index => {
      if (orbitActive) { queueHint(); return; }
      void playTopSongWithContinuation(index);
    },
    startPreview: song => usePreviewStore.getState().startPreview(previewInputFromSong(song), 'artist'),
    navArtist: (artistId, serverId) => navigate(buildArtistDetailPath(artistId, { serverId })),
    navAlbum: (albumId, serverId) => {
      const query = appendServerQuery(undefined, serverId);
      navigate(query ? `/album/${albumId}?${query}` : `/album/${albumId}`);
    },
  };

  const renderSkeletonCell = (col: ColDef) => {
    switch (col.key) {
      case 'num': return <div className="artist-top-track-skeleton-rank" />;
      case 'title':
        return (
          <div className="artist-top-track-skeleton-title">
            <div className="artist-top-track-skeleton-cover" />
            <div className="artist-top-track-skeleton-line artist-top-track-skeleton-line--title" />
          </div>
        );
      case 'album': return <div className="artist-top-track-skeleton-line artist-top-track-skeleton-line--album" />;
      case 'duration': return <div className="artist-top-track-skeleton-line artist-top-track-skeleton-line--duration" />;
      default: return <div className="artist-top-track-skeleton-line artist-top-track-skeleton-line--duration" />;
    }
  };

  const table = (
    <div
      className="tracklist tracklist--model-a"
      data-preview-loc="artist"
      aria-busy={loading}
      style={{ padding: 0 }}
      ref={tracklistRef}
      {...cursor.listProps}
    >
      <TracklistViewport contentWidth={contentWidth} header={header}>
        {loading && topSongs.length === 0 ? Array.from({ length: 5 }, (_, idx) => (
          <div
            key={idx}
            className="track-row artist-top-track-skeleton"
            style={gridStyle}
            aria-hidden="true"
          >
            {visibleCols.map(col => <TracklistCell key={col.key} col={col}>{renderSkeletonCell(col)}</TracklistCell>)}
          </div>
        )) : visibleSongs.map((song, idx) => {
          const isActive = currentTrack?.id === song.id;
          return (
            <ArtistAllTracksRow
              key={`${song.id}-${idx}`}
              song={song}
              index={idx}
              visibleCols={visibleCols}
              gridStyle={gridStyle}
              showBitrate={showBitrate}
              isActive={isActive}
              showEq={isActive && isPlaying}
              isPreviewing={previewingId === song.id}
              previewStarted={previewAudioStarted}
              doubleClickActive={orbitActive || doubleClickToPlay}
              cursorRowId={cursor.cursorIndex === idx ? cursor.cursorRowId : undefined}
              cb={cb}
              renderCover={renderCover}
            />
          );
        })}
      </TracklistViewport>
    </div>
  );

  if (hiddenCount === 0) return table;
  return (
    <>
      {table}
      <button
        type="button"
        className="btn btn-ghost artist-top-tracks-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
      >
        {expanded ? <ChevronUp size={22} aria-hidden="true" /> : <ChevronDown size={22} aria-hidden="true" />}
        {expanded
          ? t('nowPlaying.showLessTracks')
          : t('nowPlaying.showMoreTracks', { count: hiddenCount })}
      </button>
    </>
  );
}
