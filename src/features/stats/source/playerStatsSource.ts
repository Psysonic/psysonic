import {
  libraryGetPlayerStatsDayDetail,
  libraryGetPlayerStatsHeatmap,
  libraryGetPlayerStatsRecentDays,
  libraryGetPlayerStatsYearBounds,
  libraryGetPlayerStatsYearRecap,
  libraryGetPlayerStatsYearSummary,
  type PlaySessionDayDetail,
  type PlaySessionDayTrack,
  type PlaySessionHeatmapDay,
  type PlaySessionRecentDay,
  type PlaySessionYearBounds,
  type PlaySessionYearRecap,
  type PlaySessionYearSummary,
} from '@/lib/api/library';
import { useSharedStatsStore } from '@/store/sharedStatsStore';

export interface PlayerStatsYear {
  summary: PlaySessionYearSummary;
  heatmap: PlaySessionHeatmapDay[];
  bounds: PlaySessionYearBounds;
}

/** `completion` is null when nobody knows whether the track was played to the end (imported listens). */
export type PlayerStatsDayTrack = Omit<PlaySessionDayTrack, 'completion'> & {
  completion: PlaySessionDayTrack['completion'] | null;
};
export type PlayerStatsDay = Omit<PlaySessionDayDetail, 'tracks'> & { tracks: PlayerStatsDayTrack[] };

/** Where the player statistics and Rewind get their numbers: this device's library, or the hub for all devices. */
export interface PlayerStatsSource {
  year(year: number): Promise<PlayerStatsYear>;
  recentDays(limit: number): Promise<PlaySessionRecentDay[]>;
  day(date: string): Promise<PlayerStatsDay>;
  recap(year: number): Promise<PlaySessionYearRecap>;
}

export type PlayerStatsSourceId = 'local' | 'hub';

const local: PlayerStatsSource = {
  async year(year) {
    const [summary, heatmap, bounds] = await Promise.all([
      libraryGetPlayerStatsYearSummary(year),
      libraryGetPlayerStatsHeatmap(year),
      libraryGetPlayerStatsYearBounds(),
    ]);
    return { summary, heatmap, bounds };
  },
  recentDays: limit => libraryGetPlayerStatsRecentDays(limit),
  day: date => libraryGetPlayerStatsDayDetail(date),
  recap: year => libraryGetPlayerStatsYearRecap(year),
};

type HubDay = Omit<PlayerStatsDay, 'tracks'> & { tracks: Omit<PlayerStatsDayTrack, 'serverId' | 'trackId'>[] };
type HubItem = Pick<PlaySessionYearRecap['topAlbums'][number], 'name' | 'secondary' | 'listenedSec' | 'playCount'>;
type HubRecap = Omit<PlaySessionYearRecap, HubLists | 'losslessListenedSec'> & Record<HubLists, HubItem[]>;
type HubLists = 'topArtists' | 'topAlbums' | 'topTracks' | 'topArtistTracks';

const readShared = <T>(report: string, params: Record<string, string | number>): Promise<T> => {
  const { shared } = useSharedStatsStore.getState();
  return shared ? shared.read<T>(report, params) : Promise.reject(new Error('no shared statistics'));
};

// The hub knows names, not the ids a device's music server gave them.
const withoutIds = (item: HubItem) => ({ ...item, serverId: null, albumId: null, coverArtId: null });

const hub: PlayerStatsSource = {
  year: year => readShared('year', { year }),
  recentDays: limit => readShared('days', { limit }),
  async day(date) {
    const detail = await readShared<HubDay>('day', { date });
    return { ...detail, tracks: detail.tracks.map(track => ({ ...track, serverId: '', trackId: '' })) };
  },
  async recap(year) {
    const recap = await readShared<HubRecap>('recap', { year });
    return {
      ...recap,
      topArtists: recap.topArtists.map(withoutIds),
      topAlbums: recap.topAlbums.map(withoutIds),
      topTracks: recap.topTracks.map(withoutIds),
      topArtistTracks: recap.topArtistTracks.map(withoutIds),
      // Not known on the hub; the recap leaves the line out.
      losslessListenedSec: 0,
    };
  },
};

export const PLAYER_STATS_SOURCES: Record<PlayerStatsSourceId, PlayerStatsSource> = { local, hub };
