// Moving playback between devices: yielding to another device, taking over from one, and a
// click-to-play on a controller that hands a new queue to the playing device.

import {
  usePlayerStore,
  getQueueTracksView,
  subscribePlaybackProgress,
  remotePlayback,
} from '@/features/playback';
import { useAuthStore } from '@/store/authStore';
import { getPlayQueueForServer } from '@/lib/api/subsonicPlayQueue';
import { resolveServerIdForIndexKey } from '@/lib/server/serverLookup';
import type { QueueItemRef, Track } from '@/lib/media/trackTypes';
import { profileIdFromQueueRef } from '@/lib/media/trackServerScope';
import { showToast } from '@/lib/dom/toast';
import { useHubStore } from './hubStore';
import type { HubRemoteState } from './hubStore';
import { getHubRemote } from './useHubRemote';
import { currentServerKeys } from './hubServerKeys';
import { deviceCompatible } from './compat';
import { hubSession, localPlayer, patchRemote, queueWritesAllowed } from './hubSession';
import { clockNow, emitMine, guardTicks, isEmittingMine, setClock } from './hubClock';
import { dropEntriesOfMissingServers, markQueueApplied } from './hubQueueSync';

/**
 * Another device is taking over: pause, push our queue + position to the
 * Subsonic server, then tell the hub we are done so it can start the target.
 */
export async function handleYield(to: string, send: (m: unknown) => void) {
  let ok = true;
  let reason: string | undefined;
  try {
    const p = localPlayer();
    if (p.isPlaying) p.pause(); // freezes our clock at the true pause position
    // Make the shared progress clock exact so the saved queue position is right too.
    emitMine(clockNow(), p.currentTrack?.duration ?? 0, 0);
    if (!remotePlayback.queueSyncEnabled()) {
      ok = false; reason = 'queue_sync_disabled'; // without queue sync the target cannot get our queue
    } else if (!queueWritesAllowed()) {
      // A held write reports success without saving anything (the queue here is not the shared
      // one yet), so the flush below would let the target load a queue that was never saved.
      ok = false; reason = 'queue_save_failed';
    } else if (!(await remotePlayback.saveQueueNow())) {
      ok = false; reason = 'queue_save_failed';
    }
  } catch (e) {
    console.error('[psysonic-hub] yield failed', e);
    ok = false; reason = 'queue_save_failed';
  } finally {
    // ok:false makes the hub cancel the transfer (and tell us to carry on) instead of
    // letting the other device load a queue that was never saved.
    send({ t: 'yielded', to, ok, reason });
  }
}

/**
 * A queue that also holds another server's entries keeps its current entry through a pull, even
 * when that entry is a leftover from that other server. On a takeover the handed-over track must
 * play, so move to it: the track the hub reported, or (click-to-play handoff, where the hub's
 * "now playing" is still the old one) the current track of the server queue. The position is set
 * by the caller.
 */
async function landOnHandedOverTrack(serverId: string, hubTrackId: string | null, atSeconds = 0) {
  if (!remotePlayback.queueSpansServers()) return; // a single-server pull already lands on the server's current track
  const owner = resolveServerIdForIndexKey(serverId) || serverId;
  const wanted = hubTrackId ?? (await getPlayQueueForServer(owner)).current ?? null;
  if (!wanted) return;
  const s = usePlayerStore.getState();
  const isWanted = (ref: QueueItemRef | undefined) => profileIdFromQueueRef(ref) === owner && ref?.trackId === wanted;
  if (isWanted(s.queueItems[s.queueIndex]) && s.currentTrack?.id === wanted) return;
  const index = s.queueItems.findIndex(isWanted);
  const track = index >= 0 ? getQueueTracksView(s.queueItems)[index] : undefined;
  if (!track) return;
  if (s.isPlaying) {
    localPlayer().playTrack(track, undefined, undefined, undefined, index);
    return;
  }
  // The engine is loaded by the takeover's resume (cold, at currentTime).
  remotePlayback.moveCurrentWithoutLoading(index, track, atSeconds);
}

/** A handed-over track that starts more than this far before the hub's position is moved there. */
const CATCH_UP_SLACK_SEC = 2;
const CATCH_UP_WINDOW_MS = 10_000;

/**
 * If the engine had already loaded the track at the server's older position, Play resumes from there.
 * Once audio really runs (a seek then sticks), move it to where the previous device stopped.
 */
export function catchUpOnceAudible(track: Track, atSeconds: number) {
  let done = false;
  const finish = () => {
    done = true;
    unsubProgress();
    unsubSeek();
    clearTimeout(timer);
  };
  // Watch the whole window: an early tick can still show the restored position before audio starts
  // somewhere else. Any seek (the user's, or this one) ends the watch.
  const unsubProgress = subscribePlaybackProgress(next => {
    if (done || isEmittingMine()) return;
    const p = usePlayerStore.getState();
    if (p.currentTrack?.id !== track.id) return finish();
    if (!p.isPlaying || track.duration <= 0) return;
    if (next.currentTime < atSeconds - CATCH_UP_SLACK_SEC) {
      finish();
      localPlayer().seek(Math.min(track.duration - 0.5, atSeconds) / track.duration);
    }
  });
  const unsubSeek = remotePlayback.onSeek(() => { if (!done) finish(); });
  const timer = setTimeout(finish, CATCH_UP_WINDOW_MS);
}

export async function handleTakeover(
  hubState: HubRemoteState | null,
  ageMs: number,
  fresh: boolean,
  sourceKeys: string[],
  send: (m: unknown) => void,
) {
  const fail = (reason: string) => send({ t: 'takeover-failed', reason });
  const serverId = useAuthStore.getState().activeServerId;
  if (!serverId) return fail('queue_unavailable');
  if (!remotePlayback.queueSyncEnabled()) return fail('queue_sync_disabled');
  // The hub already checked; check again here, so a handoff can never load another account's queue.
  if (useHubStore.getState().serverCheck && sourceKeys.length) {
    const mine = await currentServerKeys();
    if (mine.length && !sourceKeys.some(k => mine.includes(k))) return fail('server_mismatch');
  }
  hubSession.forceLocal = true;
  try {
    // The server only has the position the previous device last saved; the hub knows where it stopped.
    // Load the engine there right away, so playback does not start at the older position first.
    const hubSec = hubState?.positionSec;
    const positionFor = !fresh && hubState?.trackId && typeof hubSec === 'number' && Number.isFinite(hubSec)
      ? { trackId: hubState.trackId, seconds: hubSec + (hubState.playing ? Math.max(0, ageMs) / 1000 : 0) }
      : undefined;
    // Loaded paused while another device played (an idle pull does that), and with which track.
    dropEntriesOfMissingServers();
    const engineLoaded = remotePlayback.engineLoadedPaused();
    const loadedTrackId = usePlayerStore.getState().currentTrack?.id;
    const result = await remotePlayback.pullQueueForHandoff(serverId, positionFor);
    if (result !== 'applied' && result !== 'noop') return fail('queue_unavailable');
    hubSession.queueBehind = false; // the shared queue is loaded here now
    await landOnHandedOverTrack(serverId, fresh ? null : hubState?.trackId ?? null, positionFor?.seconds ?? 0);
    const player = localPlayer();
    setClock(player.currentTime, false); // position the server queue gave us
    guardTicks(1500);

    // The Subsonic server only has the position the previous device last SAVED.
    // The hub has the exact position it reported when it yielded, so prefer that
    // when it is the same track (avoids the time jumping back on switch).
    const track = player.currentTrack;
    let handedOverAt: number | null = null;
    if (!fresh && hubState?.trackId && track && track.id === hubState.trackId
        && Number.isFinite(hubState.positionSec) && track.duration > 0) {
      const sec = (hubState.positionSec ?? 0) + (hubState.playing ? Math.max(0, ageMs) / 1000 : 0);
      const target = Math.max(0, Math.min(track.duration - 0.5, sec));
      handedOverAt = target;
      setClock(target, false);
      remotePlayback.showPosition(target, track.duration);
    }
    // The pull did not touch the engine. If it already holds this track (loaded paused while
    // another device played, at the position saved back then), move it to the hand-over position
    // and resume it warm: a fully loaded engine takes the seek. Otherwise Play loads the track
    // once, directly at currentTime (cold resume).
    if (engineLoaded && track && loadedTrackId === track.id) {
      try {
        await remotePlayback.seekEngine(usePlayerStore.getState().currentTime);
      } catch (e) {
        console.error('[psysonic-hub] seek before resume failed', e);
      }
    } else {
      remotePlayback.forgetPausedEngine();
    }

    markQueueApplied();
    emitMine(clockNow(), localPlayer().currentTrack?.duration ?? 0, 0);
    if (track && handedOverAt !== null) catchUpOnceAudible(track, handedOverAt);
    localPlayer().resume();
  } catch (e) {
    console.error('[psysonic-hub] takeover failed', e);
    fail('queue_unavailable');
  } finally {
    hubSession.forceLocal = false;
  }
}

/** Tell the user why a handoff did not happen. */
const TRANSFER_FAILED: Record<string, string> = {
  server_mismatch: 'That device uses a different music server or account, so playback cannot move there.',
  timeout: 'The playing device did not answer in time. The transfer was cancelled.',
  queue_save_failed: 'The playing device could not save its queue. The transfer was cancelled.',
  queue_sync_disabled: 'Turn on play queue sync on both devices to hand playback over.',
  queue_unavailable: 'The other device could not load the queue.',
  device_cannot_play: 'That device cannot play audio.',
};
export const reportTransferFailed = (reason: string) =>
  showToast(
    (Object.prototype.hasOwnProperty.call(TRANSFER_FAILED, reason) ? TRANSFER_FAILED[reason] : undefined)
      ?? 'The transfer did not go through.',
    6000,
    'error',
  );

/**
 * A song was clicked while another device is the active player: put it (and its
 * queue) into the shared Subsonic play queue WITHOUT playing it here, then tell
 * the active device to load that queue and start it. Like Spotify, the click
 * controls the active device instead of stealing playback.
 */
export async function remotePlayTrack(track: Track, queue?: Track[]) {
  const remote = getHubRemote();
  const serverId = useAuthStore.getState().activeServerId;
  if (!remote || !serverId) return;
  const { devices, deviceId, serverCheck } = useHubStore.getState();
  if (!deviceCompatible(devices.find(d => d.id === deviceId), remote.device, serverCheck)) {
    reportTransferFailed('server_mismatch');
    return;
  }
  hubSession.forceLocal = true;
  hubSession.holdProgress = true;
  try {
    const current = getQueueTracksView(usePlayerStore.getState().queueItems);
    let tracks = queue && queue.length ? queue : current;
    if (!tracks.some(t => t.id === track.id)) tracks = [track];
    // Silent: replaces the local queue and parks on `track` at 0:00 without audio.
    remotePlayback.replaceQueueSilently(tracks, track.id, serverId);
    markQueueApplied();
    hubSession.queueBehind = false; // the queue picked here is meant to replace the shared one
    emitMine(0, track.duration ?? 0, 0);

    hubSession.handingOver = true;
    let saved: boolean;
    try {
      saved = await remotePlayback.saveQueueNow();
    } finally {
      hubSession.handingOver = false;
    }
    if (!saved) {
      reportTransferFailed('queue_save_failed');
      return;
    }

    hubSession.send?.({ t: 'transfer', to: remote.device.id, fresh: true });
    patchRemote({
      trackId: track.id, title: track.title, artist: track.artist, album: track.album,
      albumId: track.albumId, artistId: track.artistId, coverArt: track.coverArt,
      durationSec: track.duration, positionSec: 0, playing: true,
    });
  } catch (e) {
    console.error('[psysonic-hub] remote play failed', e);
  } finally {
    hubSession.forceLocal = false;
    hubSession.holdProgress = false;
  }
}
