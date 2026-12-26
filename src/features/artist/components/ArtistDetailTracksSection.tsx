import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SubsonicAlbum, SubsonicSong } from '@/lib/api/subsonicTypes';
import type { LibraryScopePair } from '@/lib/api/library/scopeReads';
import { useTracklistColumns } from '@/lib/hooks/useTracklistColumns';
import { TracklistColumnPicker } from '@/ui/TracklistColumnPicker';
import CustomSelect from '@/ui/CustomSelect';
import ArtistDetailTopTracks from '@/features/artist/components/ArtistDetailTopTracks';
import ArtistAllTracksList from '@/features/artist/components/ArtistAllTracksList';
import { useArtistAllTracks } from '@/features/artist/hooks/useArtistAllTracks';
import {
  ARTIST_ALL_TRACKS_COLUMNS,
  ARTIST_ALL_TRACKS_STORAGE_KEY,
  ARTIST_TOP_TRACKS_STORAGE_KEY,
} from '@/features/artist/utils/artistAllTracksColumns';

/** Ranked rows shown before the list is expanded, so the albums stay within reach. */
const TOP_TRACKS_COLLAPSED_COUNT = 5;

type TracksTab = 'top' | 'all';
type TopTracksSource = 'community' | 'personal';

interface Props {
  topSongs: SubsonicSong[];
  topSongsLoading: boolean;
  personalTopSongs: SubsonicSong[];
  personalTopSongsLoading?: boolean;
  /** The local index could not answer, which is not the same as nothing played yet. */
  personalTopSongsFailed?: boolean;
  albums: SubsonicAlbum[];
  marginTop: string;
  playTopSongWithContinuation: (songs: SubsonicSong[], startIndex: number) => Promise<void>;
  losslessOnly?: boolean;
  /** Scope the full list is read under — falls back to the active server. */
  scopes: LibraryScopePair[];
  serverId: string;
  artistId: string;
  onPlayAllTracks: (songs: SubsonicSong[], index: number) => void;
}

/**
 * The artist's two track views behind one pair of tabs: the ranked tracks
 * (Community or Personal), and everything the artist performs on.
 *
 * Only the table below the tabs changes. The full list is fetched the first time
 * its tab is opened — see `useArtistAllTracks` for why it is not loaded upfront.
 */
export default function ArtistDetailTracksSection({
  topSongs, topSongsLoading, personalTopSongs, personalTopSongsLoading = false,
  personalTopSongsFailed = false,
  albums, marginTop, playTopSongWithContinuation,
  losslessOnly = false, scopes, serverId, artistId, onPlayAllTracks,
}: Props) {
  const { t } = useTranslation();
  // Starts on the ranking for every artist: the caller keys this component by
  // artist id, so landing on another one mounts a fresh tab state rather than
  // carrying the previous artist's choice over.
  const [tab, setTab] = useState<TracksTab>('top');
  const [topSource, setTopSource] = useState<TopTracksSource>('community');

  const allTracks = useArtistAllTracks({
    scopes,
    serverId,
    artistId,
    enabled: tab === 'all',
    losslessOnly,
  });

  // Owned here so one header picker can drive whichever table is showing. The
  // top-tracks table keeps its own saved layout while offering the same columns
  // as the full list; switching tabs closes any open column menu.
  const topColumns = useTracklistColumns(ARTIST_ALL_TRACKS_COLUMNS, ARTIST_TOP_TRACKS_STORAGE_KEY);
  const allColumns = useTracklistColumns(ARTIST_ALL_TRACKS_COLUMNS, ARTIST_ALL_TRACKS_STORAGE_KEY);
  const activeColumns = tab === 'top' ? topColumns : allColumns;

  const selectTab = (id: TracksTab) => {
    topColumns.setPickerOpen(() => false);
    allColumns.setPickerOpen(() => false);
    setTab(id);
  };

  const tabs: ReadonlyArray<{ id: TracksTab; label: string }> = [
    { id: 'top', label: t(losslessOnly ? 'artistDetail.tracksTabLossless' : 'artistDetail.tracksTabTop') },
    { id: 'all', label: t('artistDetail.tracksTabAll') },
  ];

  // Arrow keys move between tabs, as WAI-ARIA expects of a tab list — the pills
  // are reachable with one Tab stop and stepped through from there.
  const onTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const index = tabs.findIndex(item => item.id === tab);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    selectTab(next.id);
    e.currentTarget.querySelector<HTMLButtonElement>(`#artist-tracks-tab-${next.id}`)?.focus();
  };

  const showSourceSelector = !losslessOnly;
  const effectiveSource: TopTracksSource = showSourceSelector ? topSource : 'community';
  const activeSongs = effectiveSource === 'personal' ? personalTopSongs : topSongs;
  const activeLoading = effectiveSource === 'personal' ? personalTopSongsLoading : topSongsLoading;
  const activeEmptyMessage = t(
    effectiveSource === 'personal'
      ? (personalTopSongsFailed ? 'artistDetail.allTracksUnavailable' : 'artistDetail.personalTopTracksEmpty')
      : 'artistDetail.topTracksEmpty',
  );
  const sourceOptions = [
    { value: 'community', label: t('artistDetail.topSourceCommunity') },
    { value: 'personal', label: t('artistDetail.topSourcePersonal') },
  ];

  return (
    <div style={{ marginTop }}>
      <div className="artist-tracks-header">
        <h2 className="section-title" style={{ marginBottom: 0 }}>
          {t('artistDetail.tracksSectionTitle')}
        </h2>
        <div className="artist-tracks-controls">
          {showSourceSelector && (
            <div className="artist-tracks-source">
              {tab === 'top' && (
                <CustomSelect
                  value={topSource}
                  options={sourceOptions}
                  onChange={value => setTopSource(value as TopTracksSource)}
                  ariaLabel={t('artistDetail.topSourceLabel')}
                  className="artist-tracks-source-select"
                />
              )}
            </div>
          )}
          <div
            className="artist-tracks-tabs"
            role="tablist"
            aria-label={t('artistDetail.tracksTabsLabel')}
            onKeyDown={onTabKeyDown}
          >
            {tabs.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`artist-tracks-tab-${id}`}
                aria-selected={tab === id}
                aria-controls="artist-tracks-panel"
                tabIndex={tab === id ? 0 : -1}
                className={`btn ${tab === id ? 'btn-primary' : 'btn-ghost'} artist-tracks-tab`}
                onClick={() => selectTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="artist-tracks-picker">
            <TracklistColumnPicker
              allColumns={ARTIST_ALL_TRACKS_COLUMNS}
              pickerRef={activeColumns.pickerRef}
              pickerOpen={activeColumns.pickerOpen}
              setPickerOpen={activeColumns.setPickerOpen}
              colVisible={activeColumns.colVisible}
              toggleColumn={activeColumns.toggleColumn}
              resetColumns={activeColumns.resetColumns}
              t={t}
            />
          </div>
        </div>
      </div>

      <div
        id="artist-tracks-panel"
        role="tabpanel"
        aria-labelledby={`artist-tracks-tab-${tab}`}
        style={{ marginBottom: '2rem' }}
      >
        {tab === 'top' ? (
          <ArtistDetailTopTracks
            key={effectiveSource}
            topSongs={activeSongs}
            loading={activeLoading}
            albums={albums}
            columns={topColumns}
            emptyMessage={activeEmptyMessage}
            collapsedCount={losslessOnly ? undefined : TOP_TRACKS_COLLAPSED_COUNT}
            playTopSongWithContinuation={startIndex => (
              playTopSongWithContinuation(activeSongs, startIndex)
            )}
          />
        ) : (
          <ArtistAllTracksList
            songs={allTracks.tracks}
            loading={allTracks.loading}
            failed={allTracks.failed}
            onPlay={onPlayAllTracks}
            columns={allColumns}
          />
        )}
      </div>
    </div>
  );
}
