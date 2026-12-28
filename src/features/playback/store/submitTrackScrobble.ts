import { scrobbleSong } from '@/lib/api/subsonicScrobble';
import { structuredArtistNames } from '@/lib/api/openArtistRefs';
import type { Track } from '@/lib/media/trackTypes';
import type { TrackPlayStats } from '@/lib/media/trackPlayStats';
import { patchLibraryTrackOnUse } from '@/lib/library/patchOnUse';
import { getMusicNetworkRuntimeOrNull } from '@/music-network';
import {
  beginLiveServerPlay,
  hasOwedServerPlay,
  oweServerPlay,
} from '@/features/playback/store/owedServerPlays';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { ownedEntityKey } from '@/lib/util/ownedEntityKey';
import { isServerPlayExcluded } from '@/store/scrobbleExclusionStore';

/**
 * Record the play on the rows that are already on screen.
 *
 * Written under both the owner-scoped key and the bare track id: only owned and
 * multi-server rows carry a `serverId`, and a list that renders neither would
 * never find a scoped entry.
 */
export function rememberPlayStats(trackId: string, serverId: string, stats: TrackPlayStats): void {
  const setPlayStatsOverride = usePlayerStore.getState().setPlayStatsOverride;
  setPlayStatsOverride(ownedEntityKey({ id: trackId, serverId }), stats);
  setPlayStatsOverride(trackId, stats);
}

/** Submit to the media server; a play it cannot take right now is kept for later. */
function submitToServer(
  trackId: string, serverId: string, startedAtMs: number, credit: { artist: string; artists?: string[] },
): void {
  if (hasOwedServerPlay(serverId, trackId)) {
    patchLibraryTrackOnUse(serverId, trackId, { playedAt: startedAtMs });
    oweServerPlay(serverId, trackId, startedAtMs, credit);
    return;
  }
  const onSubmitted = beginLiveServerPlay(serverId, trackId, startedAtMs, credit);
  void scrobbleSong(trackId, startedAtMs, serverId, onSubmitted).then(stats => {
    if (stats) rememberPlayStats(trackId, serverId, stats);
  });
}

/** Submit one play to the owning media server and every enabled Music Network destination. */
export function submitTrackScrobble(
  track: Track,
  serverId: string,
  startedAtMs: number,
): void {
  const artists = structuredArtistNames(track.artists);
  const credit = { artist: track.artist, ...(artists ? { artists } : {}) };
  if (!isServerPlayExcluded(credit)) {
    // The listener did play it, whatever the server makes of the scrobble, so the
    // timestamp goes up immediately. The count is the server's own tally and can
    // only follow once it has been asked what that tally now is.
    rememberPlayStats(track.id, serverId, { played: new Date(startedAtMs).toISOString() });
    submitToServer(track.id, serverId, startedAtMs, credit);
  }
  void getMusicNetworkRuntimeOrNull()?.dispatchScrobble({
    title: track.title,
    ...credit,
    album: track.album,
    duration: track.duration,
    timestamp: startedAtMs,
  });
}
