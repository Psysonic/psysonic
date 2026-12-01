import type { PlayQueueResult } from '@/lib/api/subsonicPlayQueue';
import { audioSeek } from '@/lib/api/audio';
import type { QueueItemRef, Track } from '@/lib/media/trackTypes';
import {
  applyMappedQueue,
  applyMappedQueueProjection,
  applyServerPlayQueue,
  fingerprintFromLocalQueue,
  fingerprintFromServer,
  playQueueFingerprintsEqual,
  setIdlePullEngineGate,
  type ApplyPlayQueueResult,
} from '@/features/playback/store/applyServerPlayQueue';
import { getIsAudioPaused, setIsAudioPaused } from '@/features/playback/store/engineState';
import { emitPlaybackProgress, subscribePlaybackSeek } from '@/features/playback/store/playbackProgress';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { isPlayQueueSyncEnabled } from '@/features/playback/store/playQueueSyncSettingsStore';
import { clearQueueNaturallyEnded, clearQueuePushFailed, resumeIdleQueuePull } from '@/features/playback/store/queuePlaybackIdle';
import { flushPlayQueuePosition, flushQueueSyncToServer, setQueueServerWriteGate } from '@/features/playback/store/queueSync';
import { getCachedTrack, resolveBatch, subscribeQueueResolver } from '@/features/playback/store/queueTrackResolver';
import {
  popQueueRedoSnapshot,
  popQueueUndoSnapshot,
  pushQueueRedoSnapshot,
  pushQueueUndoSnapshot,
  queueUndoSnapshotFromState,
} from '@/features/playback/store/queueUndo';
import { queueIsMultiServer } from '@/features/playback/utils/playback/playbackServer';
import { getLocalPlaybackActions as localActions, type RoutedPlaybackAction } from '@/features/playback/store/playbackRouting';
import type { PlayerState } from '@/features/playback/store/playerStoreTypes';

/** The player's own actions, never taken over by a router (see playbackRouting.ts). */
export function getLocalPlaybackActions(): Pick<PlayerState, RoutedPlaybackAction> {
  return localActions() as unknown as Pick<PlayerState, RoutedPlaybackAction>;
}

/**
 * What playback offers a feature that plays on, or controls, another device
 * (the hub client). Everything such a feature needs from playback beyond the
 * player store's public actions goes through here, so the queue sync, the
 * undo history and the engine state stay internal to playback. New needs are
 * added here as named operations, not by exporting more internals.
 */
export const remotePlayback = {
  // ---- the shared server queue ------------------------------------------------------------

  /** Whether the play-queue sync setting is on: without it there is no shared queue. */
  queueSyncEnabled: (): boolean => isPlayQueueSyncEnabled(),

  /** Save the current queue and position now. Resolves false when the save did not happen. */
  saveQueueNow: (): Promise<boolean> => flushPlayQueuePosition(),

  /** Save this queue, track and position now, cancelling a pending debounced save. */
  saveQueue: (queue: QueueItemRef[], currentTrack: Track | null, currentTime: number): Promise<boolean> =>
    flushQueueSyncToServer(queue, currentTrack, currentTime),

  /** Hold every play-queue save while `allowed` returns false. Returns a function that lifts the hold. */
  holdQueueSaves: (allowed: () => boolean): (() => void) => setQueueServerWriteGate(allowed),

  /** While `allowed` returns false, an idle queue pull does not load the engine. Returns a function that lifts it. */
  holdIdlePullEngineLoads: (allowed: () => boolean): (() => void) => setIdlePullEngineGate(allowed),

  /**
   * Load the server's queue for a device handoff. Unlike a normal pull it adds no undo entry (a
   * device switch is not a queue edit) and leaves the engine alone (the handoff loads it itself).
   */
  async pullQueueForHandoff(
    serverId: string,
    positionFor?: { trackId: string; seconds: number },
  ): Promise<ApplyPlayQueueResult> {
    if (!isPlayQueueSyncEnabled()) return 'noop';
    clearQueueNaturallyEnded();
    const result = await applyServerPlayQueue(serverId, {
      mode: 'manual',
      preferServerPosition: true,
      pushUndo: false,
      positionFor,
      // A second load started here would still be running when Play comes, and would start the
      // track from the top.
      prepareEngine: false,
    });
    if (result === 'applied' || result === 'noop') {
      resumeIdleQueuePull();
      clearQueuePushFailed(serverId);
    }
    return result;
  },

  /** Whether the server queue holds the same tracks and current track as the local one. */
  queueMatchesServer: (q: PlayQueueResult): boolean =>
    playQueueFingerprintsEqual(fingerprintFromServer(q), fingerprintFromLocalQueue(), Infinity),

  /** Take the server's tracks into the local queue without loading the engine. */
  adoptServerQueue(tracks: Track[], q: PlayQueueResult, serverProfileId: string): void {
    applyMappedQueueProjection(tracks, q, serverProfileId, false, false);
  },

  /**
   * Replace the local queue with `tracks` and park on `currentId` at the start, without audio. The
   * engine is loaded paused there unless `prepareEngine` is false.
   */
  replaceQueueSilently(tracks: Track[], currentId: string, serverProfileId: string, prepareEngine = true): void {
    applyMappedQueue(tracks, { current: currentId, position: 0, songs: [] }, serverProfileId, true, 0, prepareEngine);
  },

  /** Whether the queue holds entries of more than one music server. */
  queueSpansServers: (): boolean => queueIsMultiServer(),

  // ---- local queue state that the player's own actions do not cover ------------------------

  /** Move to `index` in the queue as `track` at `atSeconds`, without loading the engine. */
  moveCurrentWithoutLoading(index: number, track: Track, atSeconds: number): void {
    usePlayerStore.setState({ queueIndex: index, currentTrack: track, currentTime: atSeconds });
  },

  /** Set the shown position of the current track, without seeking the engine. */
  showPosition(seconds: number, durationSec: number): void {
    usePlayerStore.setState({ currentTime: seconds, progress: durationSec > 0 ? seconds / durationSec : 0 });
  },

  /** Keep only `items` (a subset of the queue) and point at `index`, without loading the engine. */
  keepQueueItems(items: QueueItemRef[], index: number): void {
    usePlayerStore.setState({ queueItems: items, queueIndex: Math.max(0, index) });
  },

  /** Empty the local queue, without touching what plays. */
  emptyQueue(): void {
    usePlayerStore.setState({ queueItems: [], queueIndex: 0 });
  },

  /** Highlight `index` in the queue panel (a controller follows the playing device's position). */
  highlightQueueIndex(index: number): void {
    if (usePlayerStore.getState().queueIndex !== index) usePlayerStore.setState({ queueIndex: index });
  },

  /**
   * Undo or redo a queue edit, but keep the track that plays here in the restored queue: unlike the
   * normal undo, this never changes what is playing. Returns false when there was nothing to do.
   */
  restoreQueueHistoryKeepingTrack(dir: 'undo' | 'redo'): boolean {
    const prior = usePlayerStore.getState();
    const snap = dir === 'undo' ? popQueueUndoSnapshot() : popQueueRedoSnapshot();
    if (!snap) return false;
    const putBack = () => (dir === 'undo' ? pushQueueUndoSnapshot(snap) : pushQueueRedoSnapshot(snap));
    const playingRef = prior.queueItems[prior.queueIndex];
    const tid = prior.currentTrack?.id;
    let items = [...snap.queueItems];
    let idx = tid ? items.findIndex(r => r.trackId === tid) : -1;
    if (tid && idx < 0) {
      if (!playingRef || playingRef.trackId !== tid) {
        putBack();
        return false;
      }
      items = [playingRef, ...items];
      idx = 0;
    }
    const current = queueUndoSnapshotFromState(prior);
    if (dir === 'undo') pushQueueRedoSnapshot(current);
    else pushQueueUndoSnapshot(current);
    usePlayerStore.setState({ queueItems: items, queueIndex: Math.max(0, idx) });
    return true;
  },

  // ---- tracks behind queue entries ---------------------------------------------------------

  /** Load the full tracks of these queue entries into the resolver. */
  resolveTracks: (refs: QueueItemRef[]): Promise<void> => resolveBatch(refs),

  /** The full track of a queue entry, if it is resolved already. */
  trackFor: (ref: QueueItemRef): Track | undefined => getCachedTrack(ref),

  /** Called whenever more queue entries have been resolved. Returns an unsubscribe function. */
  onTracksResolved: (cb: () => void): (() => void) => subscribeQueueResolver(cb),

  // ---- the engine and the progress clock ---------------------------------------------------

  /** Whether the engine holds a track loaded paused (not playing, not empty). */
  engineLoadedPaused: (): boolean => getIsAudioPaused(),

  /** Mark the engine as not holding a paused track, so the next Play loads it fresh. */
  forgetPausedEngine(): void {
    setIsAudioPaused(false);
  },

  /** Seek the engine itself, for a track it already holds. */
  seekEngine: (seconds: number): Promise<unknown> => audioSeek({ seconds }),

  /** Publish a position to the progress clock (waveform, time display, lyrics). */
  emitProgress: (currentTime: number, progress: number, buffered?: number): void =>
    emitPlaybackProgress({ currentTime, progress, buffered: buffered ?? 0 }),

  /** Called with the target position whenever the user seeks. Returns an unsubscribe function. */
  onSeek: (cb: (seconds: number) => void): (() => void) => subscribePlaybackSeek(cb),
};

export type RemotePlayback = typeof remotePlayback;
