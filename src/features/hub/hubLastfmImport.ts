import { libraryMatchScrobbles, type ScrobbledTrackMatch } from '@/lib/api/library';
import { getMusicNetworkRuntimeOrNull, isMusicNetworkError, type ListenHistoryEntry } from '@/music-network';
import { isScrobbleExcluded } from '@/store/scrobbleExclusionStore';
import type { HistoryReader } from './hubHistoryReader';

/** The most entries Last.fm gives per page. */
const PAGE = 200;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * One entry as the hub takes it. The library's names make it one with the listens Psysonic recorded; `id` keeps
 * Last.fm's own, so it stays the same when the library changes. How long the track played is not known: a track of
 * the library counts with its length, any other as a play only.
 */
export function importedPlay(entry: ListenHistoryEntry, track: ScrobbledTrackMatch | null) {
  const startedAt = entry.timestamp * 1000;
  // A track the library has on another album says nothing about the one that was played.
  const album = track && (!entry.album || sameName(entry.album, track.album)) ? track : null;
  return {
    id: JSON.stringify([entry.timestamp, entry.artist, entry.name]),
    startedAt,
    tzOffsetMin: -new Date(startedAt).getTimezoneOffset(),
    listenedSec: track?.durationSec ?? 0,
    durationSec: track?.durationSec || undefined,
    title: track?.title ?? entry.name,
    artist: track?.artist || entry.artist,
    album: album?.album || entry.album || undefined,
    albumArtist: album?.albumArtist || undefined,
    genre: track?.genre || undefined,
    year: album?.year ?? undefined,
    coverArt: album?.coverArtId || undefined,
  };
}

/** Last.fm names the main artist or the whole line; the library knows which of them is the main one. */
const isExcluded = (entry: ListenHistoryEntry, track: ScrobbledTrackMatch | null) =>
  isScrobbleExcluded({ artist: entry.artist, artists: track?.mainArtist ? [track.mainArtist] : undefined });

/** The scrobbles of the Last.fm account signed in here, with what the library knows about each track. */
export function lastfmHistory(): HistoryReader | null {
  const runtime = getMusicNetworkRuntimeOrNull();
  const account = runtime?.listAccounts().find(a => a.presetId === 'lastfm' && a.sessionKey && a.username);
  if (!runtime || !account?.username) return null;
  return {
    user: account.username,
    needsSignIn: e => isMusicNetworkError(e) && e.code === 'AUTH_SESSION_INVALID',
    open(before) {
      const until = Math.floor((before ?? Date.now()) / 1000) + 1;
      let page = 0;
      return async retrying => {
        page++;
        const history = await retrying(
          () => runtime.getListenHistory(account.id, { until, page, limit: PAGE }),
          // an empty page before the end is a hiccup, not the end
          h => !h.entries.length && page < h.totalPages,
        );
        const last = page >= history.totalPages;
        if (!history.entries.length && !last) throw new Error('Last.fm keeps sending an empty page');
        const tracks = await libraryMatchScrobbles(
          history.entries.map(e => ({ title: e.name, artist: e.artist, album: e.album })),
        );
        const plays = history.entries.flatMap((entry, n) => {
          const track = tracks[n] ?? null;
          return isExcluded(entry, track) ? [] : [importedPlay(entry, track)];
        });
        return { plays, total: history.total, last };
      };
    },
  };
}
