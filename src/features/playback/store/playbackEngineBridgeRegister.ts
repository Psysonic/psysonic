// Engine-side registration for the playback-engine bridge. Side-effect module:
// importing it installs the engine's operations into @/store/playbackEngineBridge.
// MainApp side-effect-imports this at boot. Lives with the engine (moves into
// @/features/playback alongside playerStore); the bridge itself stays in core.
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { clearPreloadingIds } from '@/features/playback/store/gaplessPreloadState';
import { clearQueueServerForPlayback, playbackProfileIdForTrack } from '@/features/playback/utils/playback/playbackServer';
import { audioInvalidatePreloads } from '@/lib/api/audio';
import { subscribeConnectCache } from '@/lib/server/serverEndpoint';
import { registerPlaybackEngineBridge } from '@/store/playbackEngineBridge';
import { useAuthStore } from '@/store/authStore';
import { isAutoDjAlbumGaplessEnabled, registerAutoDjAlbumPositionsLoader } from '@/features/playback/utils/playback/autodjAlbumGapless';
import { sameQueueItemRef } from '@/features/playback/utils/playback/queueIdentity';
import { getAlbumForServer } from '@/lib/api/subsonicLibrary';

registerAutoDjAlbumPositionsLoader(async (track, ref) => {
  const serverId = playbackProfileIdForTrack(track, ref);
  if (!serverId) return [];
  // Offline browse can return a partial album with a rewritten song count.
  const album = await getAlbumForServer(serverId, track.albumId, { mirrorToIndex: false });
  return album.songs.length === album.album.songCount ? album.songs : [];
});

// Keep invalidations ordered. A second URL-affecting change that lands while
// the first native command is in flight must bump the epoch again afterwards.
let preloadInvalidationTail: Promise<void> = Promise.resolve();

export function invalidateNativePreloads(): Promise<void> {
  const run = preloadInvalidationTail
    .catch(() => {})
    .then(async () => {
      await audioInvalidatePreloads();
      clearPreloadingIds();
      usePlayerStore.setState({ enginePreloadedTrackId: null });
    });
  preloadInvalidationTail = run;
  return run;
}

registerPlaybackEngineBridge({
  getQueueServerId: () => usePlayerStore.getState().queueServerId,
  clearQueueServerForPlayback,
  updateReplayGainForCurrentTrack: () => usePlayerStore.getState().updateReplayGainForCurrentTrack(),
  invalidatePreloads: invalidateNativePreloads,
});

subscribeConnectCache(() => {
  void invalidateNativePreloads().catch(() => {});
});

// A repeat-mode change can replace the already decoded successor (including
// a repeated current song). Cancel that source before progress prepares the
// new successor; keep the currently audible source and playback position.
usePlayerStore.subscribe((state, previous) => {
  if (state.repeatMode !== previous.repeatMode) {
    void invalidateNativePreloads().catch(() => {});
    return;
  }
  if (state.queueItems === previous.queueItems || state.currentTrack !== previous.currentTrack
    || !isAutoDjAlbumGaplessEnabled(useAuthStore.getState())) return;

  const oldNext = previous.queueItems[previous.queueIndex + 1];
  const newNext = state.queueItems[state.queueIndex + 1];
  if (oldNext && (!newNext || !sameQueueItemRef(oldNext, newNext))) {
    void invalidateNativePreloads().catch(() => {});
  }
});

useAuthStore.subscribe((state, previous) => {
  if (isAutoDjAlbumGaplessEnabled(previous) && !isAutoDjAlbumGaplessEnabled(state)) {
    void invalidateNativePreloads().catch(() => {});
  }
});
