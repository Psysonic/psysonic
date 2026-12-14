import type { QueueItemRef, Track } from '@/lib/media/trackTypes';
import { invoke } from '@tauri-apps/api/core';
import { audioPlayHiResBlendArgs } from '@/lib/audio/hiResCrossfadeResample';
import { prepareTrackForEngineBind } from '@/features/playback/utils/audio/prepareTrackForEngineBind';
import { resolveReplayGainDb } from '@/features/playback/utils/audio/resolveReplayGainDb';
import {
  getPlaybackCacheServerKey,
  getPlaybackIndexKey,
  playbackCacheKeyForRef,
} from '@/features/playback/utils/playback/playbackServer';
import {
  localPlaybackOriginalVerifiedForUrl,
  resolvePlaybackUrlForTrack,
} from '@/features/playback/utils/playback/resolvePlaybackUrl';
import { resolveQueueTrack } from '@/features/playback/store/queueTrackView';
import { resolveGaplessSuccessor } from '@/features/playback/store/gaplessSuccessor';
import {
  getGaplessPreloadingId,
  getLastGaplessSwitchTime,
  setGaplessPreloadingId,
} from '@/features/playback/store/gaplessPreloadState';
import {
  isReplayGainActive,
  loudnessGainDbForEngineBind,
} from '@/features/playback/store/loudnessGainCache';
import { refreshLoudnessForTrack } from '@/features/playback/store/loudnessRefresh';
import { analysisTrackRef } from '@/features/playback/store/analysisTrackRef';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { useAuthStore } from '@/store/authStore';
import { getPlayGeneration } from '@/features/playback/store/engineState';
import {
  queueItemIdentityKey,
  queueItemRefMatchesTrack,
  queueTrackIdentityKey,
  sameQueueItemRef,
  sameQueueTrack,
} from '@/features/playback/utils/playback/queueIdentity';

import { isAutoDjAlbumGaplessEnabled, isOrderedAlbumPair } from '@/features/playback/utils/playback/autodjAlbumGapless';

export type GaplessChainPreloadContext = {
  albumGapless?: boolean;
  currentTrack: Track;
  nextTrack: Track;
  nextRef: QueueItemRef | null;
  nextIdx: number;
  queueItems: QueueItemRef[];
  repeatMode: 'off' | 'one' | 'all';
  volume: number;
};

const gaplessChainPrepareInflight = new Map<string, Promise<void>>();

function gaplessNextNeighbour(
  ctx: GaplessChainPreloadContext,
): Track | null {
  const { nextIdx, queueItems, repeatMode } = ctx;
  if (repeatMode === 'one') return ctx.nextTrack;
  const nextNeighbourRef = nextIdx + 1 < queueItems.length
    ? queueItems[nextIdx + 1]
    : (repeatMode === 'all' && queueItems.length > 0 ? queueItems[0] : null);
  return nextNeighbourRef ? resolveQueueTrack(nextNeighbourRef) : null;
}

function invokeGaplessChainPreload(
  prepared: Track,
  ctx: GaplessChainPreloadContext,
): void {
  const authState = useAuthStore.getState();
  const serverId = ctx.nextRef ? playbackCacheKeyForRef(ctx.nextRef) : getPlaybackCacheServerKey();
  const analysisServerId = ctx.nextRef
    ? playbackCacheKeyForRef(ctx.nextRef)
    : getPlaybackIndexKey();
  const nextUrl = resolvePlaybackUrlForTrack(prepared, serverId);
  const nextNeighbour = gaplessNextNeighbour(ctx);
  const replayGainDb = resolveReplayGainDb(
    prepared, ctx.currentTrack, nextNeighbour,
    isReplayGainActive(), authState.replayGainMode,
  );
  const replayGainPeak = isReplayGainActive()
    ? (prepared.replayGainPeak ?? null)
    : null;
  const analysisRef = analysisTrackRef(prepared.id, analysisServerId);
  invoke('audio_chain_preload', {
    url: nextUrl,
    volume: ctx.volume,
    durationHint: prepared.duration,
    replayGainDb,
    replayGainPeak,
    loudnessGainDb: loudnessGainDbForEngineBind(analysisRef),
    preGainDb: authState.replayGainPreGainDb,
    fallbackDb: authState.replayGainFallbackDb,
    ...audioPlayHiResBlendArgs(authState),
    analysisTrackId: prepared.id,
    serverId: analysisServerId || null,
    localOriginalVerified: localPlaybackOriginalVerifiedForUrl(prepared.id, serverId, nextUrl),
    ...(ctx.albumGapless ? { albumGapless: true } : {}),
  }).catch(() => {});
}

/**
 * Prefetch metadata + loudness, then hand the next track to `audio_chain_preload`.
 * Coalesces concurrent prepares for the same id; retries on the next progress
 * tick when validation fails (track skip, queue rewrite).
 */
export function requestGaplessChainPreload(ctx: GaplessChainPreloadContext): void {
  const { nextTrack } = ctx;
  const startIndex = usePlayerStore.getState().queueIndex;
  const startTrack = usePlayerStore.getState().currentTrack;
  const startRepeatMode = usePlayerStore.getState().repeatMode;
  const startGeneration = getPlayGeneration();
  const startSwitchTime = getLastGaplessSwitchTime();
  const preloadIdentity = ctx.nextRef
    ? queueItemIdentityKey(ctx.nextRef)
    : queueTrackIdentityKey(nextTrack.id, nextTrack.serverId);
  if (getGaplessPreloadingId() === preloadIdentity) return;
  if (gaplessChainPrepareInflight.has(preloadIdentity)) return;

  // Install the in-flight marker before work begins, even when an unscoped
  // source needs no async metadata lookup. Otherwise its synchronous finally
  // runs before Map.set and permanently blocks the following repeat.
  const job = Promise.resolve().then(async () => {
    try {
      const serverId = ctx.nextRef
        ? playbackCacheKeyForRef(ctx.nextRef)
        : getPlaybackCacheServerKey();
      const prepared = serverId
        ? await prepareTrackForEngineBind(nextTrack, serverId)
        : nextTrack;
      if (serverId) {
        await refreshLoudnessForTrack(
          analysisTrackRef(prepared.id, serverId),
          { syncPlayingEngine: false },
        );
      }

      const store = usePlayerStore.getState();
      if (!store.isPlaying || store.currentRadio) return;
      const settings = useAuthStore.getState();
      if (ctx.albumGapless ? !isAutoDjAlbumGaplessEnabled(settings) : !settings.gaplessEnabled) return;
      if (store.repeatMode !== startRepeatMode) return;
      if (getPlayGeneration() !== startGeneration || getLastGaplessSwitchTime() !== startSwitchTime) return;
      if (store.queueIndex !== startIndex || store.currentTrack !== startTrack) return;
      if (!sameQueueTrack(store.currentTrack, ctx.currentTrack)) return;

      const { nextTrack: liveNextTrack, newIndex } = resolveGaplessSuccessor(
        store.queueItems,
        store.queueIndex,
        store.repeatMode,
        store.currentTrack,
      );
      const liveNextRef = liveNextTrack ? store.queueItems[newIndex] ?? null : null;
      if (!liveNextRef) return;
      if (ctx.nextRef
        ? !sameQueueItemRef(liveNextRef, ctx.nextRef)
        : !queueItemRefMatchesTrack(liveNextRef, prepared)) return;
      if (ctx.albumGapless && !isOrderedAlbumPair(
        ctx.currentTrack, store.queueItems[store.queueIndex], prepared, liveNextRef,
      )) return;
      if (getGaplessPreloadingId() === preloadIdentity) return;

      setGaplessPreloadingId(preloadIdentity);
      invokeGaplessChainPreload(prepared, {
        ...ctx,
        currentTrack: store.currentTrack ?? ctx.currentTrack,
        nextTrack: prepared,
        nextRef: liveNextRef,
        nextIdx: newIndex,
        queueItems: store.queueItems,
        repeatMode: store.repeatMode,
      });
    } finally {
      gaplessChainPrepareInflight.delete(preloadIdentity);
    }
  }).catch(() => {});
  gaplessChainPrepareInflight.set(preloadIdentity, job);
}

/** Test-only: drop pending gapless chain prepare promises. */
export function _resetGaplessChainPrepareInflightForTest(): void {
  gaplessChainPrepareInflight.clear();
}
