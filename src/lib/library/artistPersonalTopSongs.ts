import { libraryScopeArtistDetail, type LibraryScopePair } from '@/lib/api/library/scopeReads';
import type { SubsonicSong } from '@/lib/api/subsonicTypes';
import { ARTIST_TOP_TRACKS_LIMIT } from './loadScopedArtistTopSongs';
import { trackToSong } from './trackDtoMapping';

function playedTimeMs(song: SubsonicSong): number {
  if (!song.played) return 0;
  const parsed = Date.parse(song.played);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Filter a locally indexed artist track list down to the tracks this listener
 * has actually played, ordered by their personal play count. The local track
 * rows carry the server's play count for the signed-in user, so an unplayed
 * album falls back to the empty state instead of inventing a ranking from
 * track titles.
 */
export function personalTopSongsFromLocal(songs: readonly SubsonicSong[]): SubsonicSong[] {
  return songs
    .filter(song => (song.playCount ?? 0) > 0 || playedTimeMs(song) > 0)
    .slice()
    .sort((a, b) => (
      (b.playCount ?? 0) - (a.playCount ?? 0)
      || playedTimeMs(b) - playedTimeMs(a)
      || (a.title ?? '').localeCompare(b.title ?? '')
    ))
    .slice(0, ARTIST_TOP_TRACKS_LIMIT);
}

export interface LoadArtistPersonalTopSongsOptions {
  scopes: LibraryScopePair[];
  serverId: string;
  artistId: string;
}

/**
 * Read the listener's personal Top Songs for an artist from the local index.
 * Used by artist-detail branches that do not already load scoped detail (for
 * example the network fallback when no browse scope is configured). Failures
 * resolve to an empty list so the rest of the artist page is unaffected.
 */
export async function loadArtistPersonalTopSongs({
  scopes,
  serverId,
  artistId,
}: LoadArtistPersonalTopSongsOptions): Promise<SubsonicSong[]> {
  if (!serverId || !artistId || scopes.length === 0) return [];
  try {
    const response = await libraryScopeArtistDetail(serverId, {
      scopes,
      artistId,
      serverId,
      topTracksLimit: ARTIST_TOP_TRACKS_LIMIT,
    });
    if (!response.artist?.id) return [];
    return personalTopSongsFromLocal(response.tracks.map(trackToSong));
  } catch {
    return [];
  }
}
