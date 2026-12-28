/**
 * Playback feature public surface. Cross-feature consumers import from here
 * (not deep module paths) so the dependency-cruiser layering guard stays green.
 * Kept intentionally small — extend as other features need a symbol.
 */
export { usePlayerStore } from './store/playerStore';
export { previewInputFromSong, usePreviewStore } from './store/previewStore';
export { resolveTrackArtistRefs } from './utils/playback/trackArtistRefs';
export { seedQueueResolver } from './store/queueTrackResolver';
export { queueSongStar } from './store/pendingStarSync';
export { BulkTrackRating } from './components/BulkTrackRating';
export { getPlaybackProgressSnapshot, subscribePlaybackProgress } from './store/playbackProgress';
export type { PlaybackProgressSnapshot } from './store/playbackProgress';
export { getSmoothPlaybackTime, subscribeSmoothPlaybackTime } from './store/playbackProgressSmooth';
export {
  playbackCacheKeyForTrack,
  playbackCoverArtForAlbum,
  playbackProfileIdForTrack,
} from './utils/playback/playbackServer';
export { useVolumeToggle } from './hooks/useVolumeToggle';
export { useTrackPlayStats } from './hooks/useTrackPlayStats';
export { usePlaybackLibraryNavigate } from './hooks/usePlaybackLibraryNavigate';
export { useDebouncedBuffering } from './hooks/useDebouncedBuffering';
export { TrackArtistLinks } from './components/TrackArtistLinks';
export { ScrobbleActionButton } from './components/playerBar/ScrobbleStatus';
/** Visualizer tap and reactive availability for internet radio. */
export {
  getRadioSpectrumAnalyser,
  getRadioSpectrumAvailability,
  subscribeRadioSpectrumAvailability,
} from './utils/audio/radioEqGraph';
export { sameQueueTrack } from './utils/playback/queueIdentity';
export { queueTrackIdsForServerProfile } from './utils/playback/trackServerScope';
export { playTimelineFromHere } from './utils/playTimelineHistoryTrack';
export { enqueueAndPlay } from './utils/playback/playSong';
export { shuffleTracks } from './utils/playback/shuffleTracks';
export { NowPlayingMarker } from './components/NowPlayingMarker';
export { useIsNowPlaying } from './hooks/useIsNowPlaying';
export { withQueueSource, type QueueSource } from './store/pendingQueueSource';
export { onNaturalTrackEnd } from './store/naturalTrackEnd';
export { playListFromPosition } from './utils/playback/playListFromPosition';
export { skipToNextAlbum, skipToPreviousAlbum } from './store/albumSkip';
export { albumSkipTooltip } from './utils/albumSkipTooltip';
export { usePlayQueueSyncSettingsStore } from './store/playQueueSyncSettingsStore';
// For features that play on or control another device (the hub client): the routing hook for
// player actions and the one interface into the queue sync and engine state. Nothing else of
// playback's internals is exported for them.
export {
  ROUTED_QUEUE_ACTIONS,
  ROUTED_TRANSPORT_ACTIONS,
  setPlaybackRouter,
  type PlaybackRouter,
  type RoutedPlaybackAction,
} from './store/playbackRouting';
export { getLocalPlaybackActions, remotePlayback, type RemotePlayback } from './remotePlaybackPort';
export { getQueueTracksView } from './store/queueTrackView';
export { usePlayerBarAnchoredPopover } from './hooks/usePlayerBarAnchoredPopover';
export { onPlaySessionRecorded } from './store/playSessionRecorded';
