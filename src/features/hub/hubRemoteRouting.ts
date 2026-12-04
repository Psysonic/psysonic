// Remote mode: while another device is the active player, the normal player
// store actions (buttons, waveform seek, media keys...) are routed to that
// device through the hub instead of controlling the local player.
//
// Queue edits on a remote: the player owns the shared queue and is the only one
// that saves it, so an edit made here is sent to the player as a command. The
// player applies it with its own queue actions, saves, and signals queue-changed;
// this device then pulls the result like every other one. Moves and removals are
// also shown here right away so a drag does not snap back while that happens.

import {
  usePlayerStore,
  getLocalPlaybackActions,
  setPlaybackRouter,
  ROUTED_TRANSPORT_ACTIONS,
  ROUTED_QUEUE_ACTIONS,
  type RoutedPlaybackAction,
} from '@/features/playback';
import { resolveServerIdForIndexKey } from '@/lib/server/serverLookup';
import type { QueueItemRef, Track } from '@/lib/media/trackTypes';
import { showToast } from '@/lib/dom/toast';
import { getHubRemote, hubRemoteVolumeFixed, remotePosition } from './useHubRemote';
import { HUB_ARGS_BUDGET, chunkIds, chunkPositions, toRuns, type QueueAddMode } from './hubQueueEdits';
import { activeProfileId, hubCommand, hubSession, patchRemote, queueOwnedElsewhere } from './hubSession';
import { clockNow, emitMine } from './hubClock';
import { markQueueApplied } from './hubQueueSync';
import { remotePlayTrack } from './hubHandoff';

type Action = (...args: never[]) => unknown;
const callAction = (fn: Action, args: unknown[]) => (fn as (...a: unknown[]) => unknown)(...args);

/** Transport actions go to the playing device while another one plays (see getHubRemote). */
const isTransportAction = (a: string) => (ROUTED_TRANSPORT_ACTIONS as readonly string[]).includes(a);
/** Queue edits: sent to the player whenever another device plays (see queueOwnedElsewhere). */
const isQueueAction = (a: string) => (ROUTED_QUEUE_ACTIONS as readonly string[]).includes(a);

let addBatch = 0;
/** Send tracks to add to the player's queue. Tracks of another music server are left out (the player cannot find them). */
function sendQueueAdd(mode: QueueAddMode, tracks: Track[], at = 0) {
  const own = activeProfileId();
  const ids = tracks
    .filter(t => !t.serverId || (resolveServerIdForIndexKey(t.serverId) || t.serverId) === own)
    .map(t => t.id);
  if (!ids.length) return;
  const batch = `${Date.now().toString(36)}-${++addBatch}`;
  const parts = chunkIds(ids, { batch, part: 999, parts: 999, mode, at });
  parts.forEach((part, k) => hubCommand('queueAdd', { batch, part: k, parts: parts.length, mode, at, ids: part }));
}

/** Queue positions with the track each one holds now, so the player can tell when its queue changed meanwhile. */
function positionsOf(indices: readonly number[]) {
  const items = usePlayerStore.getState().queueItems;
  return indices.flatMap(i => (items[i] ? [{ i, id: items[i].trackId }] : []));
}

// A slider drag fires dozens of events per second, but the hub cuts off connections that flood it.
// Send at most one volume command per 100 ms; the last value always follows (trailing send).
let volumeTimer: ReturnType<typeof setTimeout> | undefined;
let volumePending: number | null = null;
let volumeSentAt = 0;
function sendVolumeThrottled(vol: number) {
  volumePending = vol;
  if (volumeTimer) return;
  volumeTimer = setTimeout(() => {
    volumeTimer = undefined;
    if (volumePending === null) return;
    hubCommand('volume', { volume: volumePending });
    volumePending = null;
    volumeSentAt = Date.now();
  }, Math.max(0, 100 - (Date.now() - volumeSentAt)));
}

/** Registers the hub as the player's router. Returns a function that removes it again. */
export function installRemoteRouting(): () => void {
  const saved = getLocalPlaybackActions() as unknown as Record<string, Action>;

  /** Show a move or removal here at once; the player's saved queue confirms or corrects it. */
  const showHere = (name: string, args: unknown[]) => {
    hubSession.forceLocal = true;
    try {
      callAction(saved[name], args);
    } finally {
      hubSession.forceLocal = false;
    }
    markQueueApplied();
  };

  const queueImpl: Record<string, Action> = {
    enqueue: (tracks: Track[]) => sendQueueAdd('end', tracks),
    enqueueRadio: (tracks: Track[]) => sendQueueAdd('end', tracks),
    enqueueAt: (tracks: Track[], insertIndex: number) => sendQueueAdd('at', tracks, insertIndex),
    playNext: (tracks: Track[]) => sendQueueAdd('next', tracks),
    removeTrack: (index: number) => {
      const positions = positionsOf([index]);
      if (!positions.length) return;
      for (const part of chunkPositions(positions)) hubCommand('removeQueue', { ...part });
      showHere('removeTrack', [index]);
    },
    removeQueueItems: (refs: readonly QueueItemRef[]) => {
      const items = usePlayerStore.getState().queueItems;
      const positions = positionsOf(refs.map(r => {
        const at = items.indexOf(r);
        return at >= 0 ? at : items.findIndex(x => x.trackId === r.trackId);
      }).filter(i => i >= 0));
      if (!positions.length) return;
      for (const part of chunkPositions(positions)) hubCommand('removeQueue', { ...part });
      showHere('removeQueueItems', [refs]);
    },
    reorderQueue: (from: number, to: number) => {
      const ref = usePlayerStore.getState().queueItems[from];
      if (!ref) return;
      hubCommand('moveQueue', { from, to, trackId: ref.trackId });
      showHere('reorderQueue', [from, to]);
    },
    moveQueueItems: (indices: readonly number[], gapIndex: number) => {
      const positions = positionsOf(indices);
      if (!positions.length) return;
      const [part, ...more] = chunkPositions(positions);
      // One command must carry the whole move. A large selection goes without ids, as runs of
      // positions; if even that does not fit the hub, the move is not made (nor shown) here.
      const args = more.length ? { r: toRuns(positions.map(p => p.i)), gap: gapIndex } : { ...part, gap: gapIndex };
      if (JSON.stringify(args).length > HUB_ARGS_BUDGET) {
        showToast('That selection is too large to move on the playing device.', 4000, 'error');
        return;
      }
      hubCommand('moveQueueItems', args);
      showHere('moveQueueItems', [indices, gapIndex]);
    },
    clearQueue: () => hubCommand('clearQueue'),
    clearQueueExceptCurrent: () => hubCommand('clearQueueExceptCurrent'),
    pruneUpcomingToCurrent: () => hubCommand('pruneUpcoming'),
    // One-shot shuffles and the edit history belong to the player's queue too.
    shuffleQueue: () => hubCommand('shuffleQueue'),
    shuffleUpcomingQueue: () => hubCommand('shuffleUpcomingQueue'),
    undoLastQueueEdit: () => { hubCommand('undoQueue'); return true; },
    redoLastQueueEdit: () => { hubCommand('redoQueue'); return true; },
  };

  const remoteImpl: Record<string, Action> = {
    togglePlay: () => {
      patchRemote({ playing: !getHubRemote()?.state.playing });
      hubCommand('toggle');
    },
    resume: () => { patchRemote({ playing: true }); hubCommand('play'); },
    pause: () => { patchRemote({ playing: false }); hubCommand('pause'); },
    next: (manual = true) => { if (manual) hubCommand('next'); },
    previous: () => hubCommand('prev'),
    seek: (progress: number) => {
      const dur = getHubRemote()?.state.durationSec ?? 0;
      if (!(dur > 0) || !Number.isFinite(progress)) return;
      const sec = Math.min(dur, Math.max(0, progress * dur));
      patchRemote({ positionSec: sec });
      hubCommand('seek', { positionSec: sec });
    },
    playTrack: (track: Track, queue?: Track[]) => { void remotePlayTrack(track, queue); },
    toggleShuffleMode: () => {
      const next = !(getHubRemote()?.state.shuffle ?? false);
      patchRemote({ shuffle: next });
      hubCommand('shuffle', { value: next });
    },
    toggleRepeat: () => {
      const order = ['off', 'all', 'one'] as const;
      const cur = getHubRemote()?.state.repeat ?? 'off';
      const next = order[(order.indexOf(cur) + 1) % order.length];
      patchRemote({ repeat: next });
      hubCommand('repeat', { value: next });
    },
    setVolume: (v: number) => {
      // Phones and TVs take their volume from their own buttons; the hub would drop the command.
      if (!Number.isFinite(v) || hubRemoteVolumeFixed(getHubRemote())) return;
      const vol = Math.min(1, Math.max(0, v));
      patchRemote({ volume: vol }); // the slider follows the pointer immediately
      sendVolumeThrottled(vol);
    },
  };

  const removeRouter = setPlaybackRouter({
    route(action: RoutedPlaybackAction, args: readonly unknown[]) {
      if (hubSession.forceLocal) return null;
      if (isTransportAction(action) && getHubRemote()) {
        return { value: callAction(remoteImpl[action], [...args]) };
      }
      if (isQueueAction(action) && queueOwnedElsewhere()) {
        return { value: callAction(queueImpl[action], [...args]) };
      }
      return null;
    },
  });

  // Drive the real clock/waveform from the remote's position while in remote mode.
  let wasRemote = false;
  const timer = setInterval(() => {
    if (hubSession.holdProgress) return;
    const r = getHubRemote();
    if (r) {
      wasRemote = true;
      emitMine(remotePosition(r.state, r.stateAt), r.state.durationSec ?? 0);
    } else if (wasRemote) {
      wasRemote = false;
      emitMine(clockNow(), usePlayerStore.getState().currentTrack?.duration ?? 0, 0);
    }
  }, 120);

  return () => {
    clearInterval(timer);
    clearTimeout(volumeTimer);
    volumeTimer = undefined;
    volumePending = null;
    removeRouter();
  };
}
