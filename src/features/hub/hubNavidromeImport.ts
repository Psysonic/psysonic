import { libraryGetTracksBatchChunked } from '@/lib/api/library';
import { ndListScrobblesForServer, type NdScrobble } from '@/lib/api/navidromeBrowse';
import { SubsonicApiError, isSubsonicNotFoundError } from '@/lib/api/subsonicApiError';
import { apiForServer } from '@/lib/api/subsonicClient';
import type { SubsonicSong } from '@/lib/api/subsonicTypes';
import { hasPlayHistory } from '@/lib/serverCapabilities/storeView';
import { useAuthStore } from '@/store/authStore';
import { isScrobbleExcluded } from '@/store/scrobbleExclusionStore';
import type { HistoryReader, Retrying } from './hubHistoryReader';
import { serverKeysOf } from './hubServerKeys';

const PAGE = 200;
/** Songs asked at once when the local library does not have them. */
const SONGS_AT_ONCE = 5;

/** What the hub wants to know about a track; `artist` is the line Psysonic itself reports. */
export interface PlayedTrack {
  title: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  durationSec: number;
  genre?: string;
  year?: number;
  coverArt?: string;
}
interface KnownTrack {
  track: PlayedTrack;
  /** First of the single artists, when the server names them apart. */
  mainArtist?: string;
}

/** The library keeps a track as the Subsonic API or Navidrome's own one sent it. */
function mainArtistOf(raw: unknown): string | undefined {
  const { artists, participants } = (raw ?? {}) as { artists?: { name?: string }[]; participants?: { artist?: { name?: string }[] } };
  return artists?.[0]?.name || participants?.artist?.[0]?.name || undefined;
}

/** Whether the active music server has a listening history to take over. */
export const activeServerHasPlayHistory = () => hasPlayHistory(useAuthStore.getState().activeServerId ?? '');

const nameless = ({ mediaFileId, submissionTime }: NdScrobble) =>
  ({ id: JSON.stringify([submissionTime, mediaFileId]), startedAt: submissionTime * 1000 });

/** One entry as the hub takes it. How long the track played is not known, so it counts with its length. */
export function importedPlay(entry: NdScrobble, { durationSec, ...track }: PlayedTrack) {
  const { id, startedAt } = nameless(entry);
  return {
    id,
    startedAt,
    tzOffsetMin: -new Date(startedAt).getTimezoneOffset(),
    listenedSec: durationSec,
    durationSec: durationSec || undefined,
    ...track,
  };
}

/** Looks tracks up by ID, in the local library first. Null: the server does not have the track any more. */
function createLookup(serverId: string) {
  const known = new Map<string, KnownTrack | null>();

  async function askServer(id: string): Promise<KnownTrack | null> {
    try {
      const { song } = await apiForServer<{ song: SubsonicSong }>(serverId, 'getSong.view', { id });
      const track = {
        title: song.title, artist: song.artist || undefined, album: song.album || undefined,
        albumArtist: song.albumArtist || undefined, durationSec: song.duration || 0, genre: song.genre || undefined,
        year: song.year || undefined, coverArt: song.coverArt || song.albumId || undefined,
      };
      return { track, mainArtist: mainArtistOf(song) };
    } catch (e) {
      if (e instanceof SubsonicApiError && isSubsonicNotFoundError(e)) return null;
      throw e;
    }
  }

  return async (entries: NdScrobble[], retrying: Retrying) => {
    const missing = () => [...new Set(entries.map(e => e.mediaFileId))].filter(id => !known.has(id));
    for (const t of await libraryGetTracksBatchChunked(missing().map(trackId => ({ serverId, trackId })))) {
      const track = {
        title: t.title, artist: t.artist || t.albumArtist || undefined, album: t.album || undefined,
        albumArtist: t.albumArtist || undefined, durationSec: t.durationSec, genre: t.genre || undefined,
        year: t.year ?? undefined, coverArt: t.coverArtId || t.albumId || undefined,
      };
      known.set(t.id, { track, mainArtist: mainArtistOf(t.rawJson) });
    }
    const rest = missing();
    for (let i = 0; i < rest.length; i += SONGS_AT_ONCE) {
      await Promise.all(rest.slice(i, i + SONGS_AT_ONCE).map(async id => {
        known.set(id, await retrying(() => askServer(id)));
      }));
    }
    return known;
  };
}

/** The plays the active Navidrome recorded for this user, from every app that reported to it. */
export function navidromeHistory(): HistoryReader | null {
  const server = useAuthStore.getState().getActiveServer();
  if (!server || !activeServerHasPlayHistory()) return null;
  return {
    user: server.username,
    serverKeys: () => serverKeysOf(server),
    needsSignIn: e => /HTTP 40[13]/.test(String(e)),
    open(before) {
      const lookUp = createLookup(server.id);
      // Reads on by time, not by page number: plays that come in meanwhile then move nothing. `skip` is how many
      // entries of the second `until` were read already.
      let until = Math.floor((before ?? Date.now()) / 1000);
      let skip = 0;
      let total: number | undefined;
      return async retrying => {
        const page = await retrying(() => ndListScrobblesForServer(server.id, until, skip, skip + PAGE));
        const entries = page.items;
        total ??= page.total ?? undefined;
        const oldest = entries[entries.length - 1]?.submissionTime ?? until;
        skip = entries.filter(e => e.submissionTime === oldest).length + (oldest === until ? skip : 0);
        until = oldest;
        const tracks = await lookUp(entries, retrying);
        return {
          plays: entries.flatMap(e => {
            const known = tracks.get(e.mediaFileId);
            if (!known) return [nameless(e)];
            const { track, mainArtist } = known;
            const excluded = isScrobbleExcluded({ artist: track.artist ?? '', artists: mainArtist ? [mainArtist] : undefined });
            return excluded ? [] : [importedPlay(e, track)];
          }),
          total,
          last: entries.length < PAGE,
        };
      };
    },
  };
}
