// The playing device's side: commands that remotes send through the hub (transport, queue edits,
// library picks), applied with the player's own actions.

import { usePlayerStore, getQueueTracksView, remotePlayback } from '@/features/playback';
import { useAuthStore } from '@/store/authStore';
import { resolveServerIdForIndexKey } from '@/lib/server/serverLookup';
import { canonicalQueueServerKey } from '@/lib/server/serverIndexKey';
import type { Track } from '@/lib/media/trackTypes';
import { resolveQueueMove, resolveQueuePlayIndex } from './hubQueue';
import {
  createAddCollector,
  fromRuns,
  pickQueueRefs,
  positionsStillMatch,
  readPositions,
  type QueueAdd,
} from './hubQueueEdits';
import { hubPlayableTracks } from './hubLibrary';
import { hubSession, localPlayer } from './hubSession';

/** Queue edits from remotes are applied one after another, in the order they came in. */
let queueEdits: Promise<unknown> = Promise.resolve();
const inOrder = (edit: () => unknown) => {
  queueEdits = queueEdits.then(edit).catch(e => console.error('[psysonic-hub] queue edit failed', e));
};
/**
 * A queue edit from a remote. The remote may already show it; when it changes nothing here (the queue
 * moved on, or the edit did not fit the hub), signal anyway so the remote pulls the real queue.
 */
const inOrderEdit = (edit: () => unknown) => inOrder(async () => {
  const before = usePlayerStore.getState().queueItems;
  try {
    await edit();
  } finally {
    if (usePlayerStore.getState().queueItems === before) hubSession.send?.({ t: 'queue-changed' });
  }
});
const addCollector = createAddCollector();

/** Forget queue additions whose parts are still being collected (the client stopped). */
export const dropPendingQueueAdds = () => addCollector.clear();

/** Look up the tracks a remote asked to add, on this device's music server. Unknown ids are skipped. */
async function tracksForIds(ids: string[]): Promise<Track[]> {
  const serverId = useAuthStore.getState().activeServerId;
  if (!serverId) return [];
  const profileId = resolveServerIdForIndexKey(serverId) || serverId;
  const refServer = canonicalQueueServerKey(serverId) || serverId;
  const tracks: Track[] = [];
  // The resolver cache holds a few hundred tracks: read each slice right after it resolves.
  for (let i = 0; i < ids.length; i += 200) {
    const refs = ids.slice(i, i + 200).map(trackId => ({ serverId: refServer, trackId }));
    await remotePlayback.resolveTracks(refs);
    for (const ref of refs) {
      const t = remotePlayback.trackFor(ref);
      if (t) tracks.push({ ...t, serverId: profileId });
    }
  }
  return tracks;
}

async function applyQueueAdd(add: QueueAdd) {
  const tracks = await tracksForIds(add.ids);
  if (!tracks.length) return;
  const p = localPlayer();
  if (add.mode === 'next') p.playNext(tracks);
  else if (add.mode === 'at') p.enqueueAt(tracks, add.at, true);
  else p.enqueue(tracks, true);
}

function removeQueuePositions(args: Record<string, unknown> | null) {
  const positions = readPositions(args);
  if (!positions) return;
  const refs = pickQueueRefs(usePlayerStore.getState().queueItems, positions);
  if (refs.length) localPlayer().removeQueueItems(refs);
}

function moveQueuePositions(args: Record<string, unknown> | null) {
  const gap = args?.gap;
  if (!Number.isInteger(gap) || (gap as number) < 0) return;
  const items = usePlayerStore.getState().queueItems;
  const positions = readPositions(args);
  // Large selections travel without track ids, as runs of positions; positions alone are trusted then.
  const indices = positions ? positions.i : fromRuns(args?.r);
  if (!indices || !indices.length || !indices.every(n => Number.isInteger(n) && n >= 0 && n < items.length)) return;
  if (positions && !positionsStillMatch(items, positions)) return; // the queue changed meanwhile
  localPlayer().moveQueueItems(indices as number[], gap as number);
}

/** A remote picked a position in this device's queue (ignored when the queue changed meanwhile). */
function playQueueIndex(args: Record<string, unknown> | null) {
  const p = localPlayer();
  const tracks = getQueueTracksView(usePlayerStore.getState().queueItems);
  const index = resolveQueuePlayIndex(tracks, args?.index, args?.trackId);
  if (index >= 0) p.playTrack(tracks[index], undefined, undefined, undefined, index);
}

/** A remote dragged a track in this device's queue to another place (ignored when the queue changed meanwhile). */
function moveQueueTrack(args: Record<string, unknown> | null) {
  const tracks = getQueueTracksView(usePlayerStore.getState().queueItems);
  const move = resolveQueueMove(tracks, args?.from, args?.to, args?.trackId);
  if (move) localPlayer().reorderQueue(move.from, move.to);
}

/** Bumped by every "play this" (replace) request: a lookup that finishes after a newer one is dropped. */
let playItemGeneration = 0;

/** A remote picked an album, playlist or song from the library: play it, play it next, or add it. */
async function playLibraryItem(args: Record<string, unknown> | null) {
  const replaces = args?.mode !== 'next' && args?.mode !== 'add';
  const generation = replaces ? ++playItemGeneration : playItemGeneration;
  try {
    const tracks = await hubPlayableTracks(args?.kind, args?.id);
    if (replaces && generation !== playItemGeneration) return; // a newer "play this" came in meanwhile
    if (!tracks.length) return;
    const p = localPlayer();
    if (args?.mode === 'next') return p.playNext(tracks);
    if (args?.mode === 'add') return p.enqueue(tracks);
    const start = typeof args?.index === 'number' && args.index >= 0 && args.index < tracks.length ? args.index : 0;
    p.playTrack(tracks[start], tracks, true, undefined, start);
  } catch (e) {
    console.error('[psysonic-hub] could not play library item', e);
  }
}

/** Apply a command a remote sent through the hub. */
export function applyCommand(action: string, args: Record<string, unknown> | null) {
  const p = localPlayer();
  switch (action) {
    case 'playIndex': return inOrder(() => playQueueIndex(args));
    case 'moveQueue': return inOrderEdit(() => moveQueueTrack(args));
    case 'queueAdd': {
      const add = addCollector.take(args); // parts are collected as they arrive
      if (add) inOrderEdit(() => applyQueueAdd(add));
      return;
    }
    case 'removeQueue': return inOrderEdit(() => removeQueuePositions(args));
    case 'moveQueueItems': return inOrderEdit(() => moveQueuePositions(args));
    case 'clearQueue': return inOrderEdit(() => p.clearQueue());
    case 'clearQueueExceptCurrent': return inOrderEdit(() => p.clearQueueExceptCurrent());
    case 'pruneUpcoming': return inOrderEdit(() => p.pruneUpcomingToCurrent());
    case 'undoQueue': return inOrderEdit(() => { remotePlayback.restoreQueueHistoryKeepingTrack('undo'); });
    case 'redoQueue': return inOrderEdit(() => { remotePlayback.restoreQueueHistoryKeepingTrack('redo'); });
    case 'playItem': return void playLibraryItem(args);
    case 'play': return p.resume();
    case 'pause': return p.pause();
    case 'toggle': return p.togglePlay();
    case 'next': return p.next(true);
    case 'prev': return p.previous();
    case 'seek': {
      // Prefer absolute seconds (precise); fall back to a 0-1 fraction.
      const sec = Number(args?.positionSec);
      const dur = p.currentTrack?.duration ?? 0;
      if (Number.isFinite(sec) && dur > 0) {
        p.seek(Math.min(1, Math.max(0, sec / dur)));
        return;
      }
      const v = Number(args?.progress);
      if (Number.isFinite(v)) p.seek(Math.min(1, Math.max(0, v)));
      return;
    }
    case 'volume': {
      const v = Number(args?.volume);
      if (Number.isFinite(v)) p.setVolume(Math.min(1, Math.max(0, v)));
      return;
    }
    case 'shuffleQueue': return inOrderEdit(() => p.shuffleQueue());
    case 'shuffleUpcomingQueue': return inOrderEdit(() => p.shuffleUpcomingQueue());
    case 'shuffle': {
      if (usePlayerStore.getState().shuffleMode !== (args?.value === true)) p.toggleShuffleMode();
      return;
    }
    case 'repeat': {
      const want = String(args?.value);
      for (let i = 0; i < 3 && usePlayerStore.getState().repeatMode !== want; i++) p.toggleRepeat();
      return;
    }
  }
}
