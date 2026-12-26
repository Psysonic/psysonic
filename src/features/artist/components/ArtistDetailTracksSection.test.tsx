import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { SubsonicSong } from '@/lib/api/subsonicTypes';

const useArtistAllTracks = vi.hoisted(() => vi.fn());

vi.mock('@/features/artist/hooks/useArtistAllTracks', () => ({ useArtistAllTracks }));
const topTracksProps = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));
const allListProps = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));
vi.mock('@/features/artist/components/ArtistDetailTopTracks', () => ({
  default: (props: Record<string, unknown>) => {
    topTracksProps.current = props;
    return <div data-testid="top-list" />;
  },
}));
vi.mock('@/features/artist/components/ArtistAllTracksList', () => ({
  default: (props: Record<string, unknown>) => {
    allListProps.current = props;
    return <div data-testid="all-list" />;
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import ArtistDetailTracksSection from '@/features/artist/components/ArtistDetailTracksSection';

function makeSong(overrides: Partial<SubsonicSong> = {}): SubsonicSong {
  return {
    id: 'song-1',
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    albumId: 'album-1',
    duration: 180,
    ...overrides,
  };
}

function renderSection(overrides: Partial<ComponentProps<typeof ArtistDetailTracksSection>> = {}) {
  return render(
    <ArtistDetailTracksSection
      topSongs={[]}
      topSongsLoading={false}
      personalTopSongs={[]}
      albums={[]}
      marginTop="0"
      playTopSongWithContinuation={vi.fn()}
      scopes={[{ serverId: 'srv-1', libraryId: null }]}
      serverId="srv-1"
      artistId="ar-1"
      onPlayAllTracks={vi.fn()}
      {...overrides}
    />,
  );
}

const tab = (name: string) => screen.getByRole('tab', { name });

describe('ArtistDetailTracksSection', () => {
  beforeEach(() => {
    topTracksProps.current = null;
    allListProps.current = null;
    useArtistAllTracks.mockReset().mockReturnValue({ tracks: [], loading: false, failed: false });
  });

  it('opens on the ranking', () => {
    renderSection();
    expect(screen.getByTestId('top-list')).toBeTruthy();
    expect(screen.queryByTestId('all-list')).toBeNull();
    expect(tab('artistDetail.tracksTabTop').getAttribute('aria-selected')).toBe('true');
  });

  // The whole point of the lazy fetch: visitors who never open the tab must not
  // pay for a full discography.
  it('leaves the full list disabled until its tab is opened', () => {
    renderSection();
    expect(useArtistAllTracks).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));

    fireEvent.click(tab('artistDetail.tracksTabAll'));
    expect(useArtistAllTracks).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }));
  });

  it('swaps the table and moves the selection', () => {
    renderSection();
    fireEvent.click(tab('artistDetail.tracksTabAll'));

    expect(screen.getByTestId('all-list')).toBeTruthy();
    expect(screen.queryByTestId('top-list')).toBeNull();
    expect(tab('artistDetail.tracksTabAll').getAttribute('aria-selected')).toBe('true');
    expect(tab('artistDetail.tracksTabTop').getAttribute('aria-selected')).toBe('false');
  });

  // A tab list is expected to be steppable with the arrow keys, and only the
  // selected tab takes a Tab stop.
  it('moves between tabs with the arrow keys', () => {
    renderSection();
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(tab('artistDetail.tracksTabAll').getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowLeft' });
    expect(tab('artistDetail.tracksTabTop').getAttribute('aria-selected')).toBe('true');
  });

  it('keeps a single tab stop on the selected tab', () => {
    renderSection();
    expect(tab('artistDetail.tracksTabTop').getAttribute('tabindex')).toBe('0');
    expect(tab('artistDetail.tracksTabAll').getAttribute('tabindex')).toBe('-1');
  });

  it('names the lossless variant on its own tab', () => {
    renderSection({ losslessOnly: true });
    expect(tab('artistDetail.tracksTabLossless')).toBeTruthy();
  });

  it('shows the column picker on both tabs with the full column choices', () => {
    renderSection();
    const pickerButton = () => screen.getByRole('button', { name: 'albumDetail.columns' });
    const visibleKeys = (props: Record<string, unknown> | null) => (
      ((props?.columns as { visibleCols: Array<{ key: string }> } | undefined)?.visibleCols ?? [])
        .map(col => col.key)
    );

    expect(pickerButton()).toBeTruthy();
    fireEvent.click(pickerButton());
    expect(document.querySelector('.tracklist-col-picker-menu')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'albumDetail.trackArtist' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'albumDetail.trackFormat' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'albumDetail.trackBpm' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'albumDetail.trackArtist' }));
    expect(visibleKeys(topTracksProps.current)).toContain('artist');

    fireEvent.click(tab('artistDetail.tracksTabAll'));
    expect(pickerButton()).toBeTruthy();
    expect(visibleKeys(allListProps.current)).not.toContain('artist');
  });

  // The menu renders into a portal on `body`, so switching tabs has to close the
  // active tab's menu rather than leave it hanging with nothing to belong to.
  it('closes an open column menu when switching tabs in either direction', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'albumDetail.columns' }));
    expect(document.querySelector('.tracklist-col-picker-menu')).toBeTruthy();
    fireEvent.click(tab('artistDetail.tracksTabAll'));
    expect(document.querySelector('.tracklist-col-picker-menu')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'albumDetail.columns' }));
    expect(document.querySelector('.tracklist-col-picker-menu')).toBeTruthy();
    fireEvent.click(tab('artistDetail.tracksTabTop'));
    expect(document.querySelector('.tracklist-col-picker-menu')).toBeNull();
  });

  it('ties the panel to the selected tab for screen readers', () => {
    renderSection();
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe('artist-tracks-tab-top');
    expect(tab('artistDetail.tracksTabTop').getAttribute('aria-controls')).toBe(panel.id);
  });

  function selectTopSource(label: string) {
    fireEvent.click(screen.getByRole('combobox', { name: 'artistDetail.topSourceLabel' }));
    fireEvent.mouseDown(screen.getByRole('option', { name: label }));
  }

  it('defaults to community top songs and switches to personal picks', () => {
    const community = [
      makeSong({ id: 'community-1', title: 'Community Pick', album: 'Album' }),
      makeSong({ id: 'community-2', title: 'Community Second', album: 'Album' }),
    ];
    const personal = [
      makeSong({ id: 'personal-1', title: 'Personal Pick', album: 'Album', playCount: 9 }),
    ];
    renderSection({ topSongs: community, personalTopSongs: personal });

    expect(topTracksProps.current?.topSongs).toEqual(community);
    expect(topTracksProps.current?.emptyMessage).toBe('artistDetail.topTracksEmpty');
    expect(screen.getByRole('combobox', { name: 'artistDetail.topSourceLabel' })).toHaveTextContent(
      'artistDetail.topSourceCommunity',
    );

    selectTopSource('artistDetail.topSourcePersonal');

    expect(topTracksProps.current?.topSongs).toEqual(personal);
    expect(topTracksProps.current?.emptyMessage).toBe('artistDetail.personalTopTracksEmpty');
    expect(screen.getByRole('combobox', { name: 'artistDetail.topSourceLabel' })).toHaveTextContent(
      'artistDetail.topSourcePersonal',
    );
  });

  it('plays the active source list and continues after the clicked row', () => {
    const play = vi.fn().mockResolvedValue(undefined);
    const personal = [
      makeSong({ id: 'personal-1', title: 'Personal Pick', album: 'Album', playCount: 9 }),
    ];
    renderSection({ personalTopSongs: personal, playTopSongWithContinuation: play });

    selectTopSource('artistDetail.topSourcePersonal');
    const topProps = topTracksProps.current!;
    const playFromActive = topProps.playTopSongWithContinuation as (index: number) => Promise<void>;
    void playFromActive(0);

    expect(play).toHaveBeenCalledWith(personal, 0);
  });

  it('hides the source selector on the all-tracks tab and in lossless mode', () => {
    renderSection();
    expect(screen.getByRole('combobox', { name: 'artistDetail.topSourceLabel' })).toBeTruthy();
    fireEvent.click(tab('artistDetail.tracksTabAll'));
    expect(screen.queryByRole('combobox', { name: 'artistDetail.topSourceLabel' })).toBeNull();

    cleanup();
    renderSection({ losslessOnly: true });
    expect(screen.queryByRole('combobox', { name: 'artistDetail.topSourceLabel' })).toBeNull();
  });

  it('collapses the ranking to five rows, but not the lossless list', () => {
    renderSection();
    expect(topTracksProps.current?.collapsedCount).toBe(5);
    cleanup();
    renderSection({ losslessOnly: true });
    expect(topTracksProps.current?.collapsedCount).toBeUndefined();
  });

  it('does not claim an empty history when the index could not answer', () => {
    renderSection({ personalTopSongsFailed: true });
    selectTopSource('artistDetail.topSourcePersonal');
    expect(topTracksProps.current?.emptyMessage).toBe('artistDetail.allTracksUnavailable');
  });

  it('passes the personal loading state to the active source table', () => {
    renderSection({ personalTopSongsLoading: true });
    selectTopSource('artistDetail.topSourcePersonal');
    expect(topTracksProps.current?.loading).toBe(true);
  });
});
