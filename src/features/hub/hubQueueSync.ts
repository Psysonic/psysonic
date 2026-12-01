// Live queue sync. The queue itself travels through the Subsonic play queue;
// the hub only says "the queue changed, go look". Whoever edits the queue pushes
// it to the server right away and signals; the others merge it in WITHOUT touching
// what is currently playing (projection merge).

import { usePlayerStore, remotePlayback } from '@/features/playback';
import { useAuthStore } from '@/store/authStore';
import { getPlayQueueForServer, savePlayQueue } from '@/lib/api/subsonicPlayQueue';
import { songToTrack } from '@/lib/media/songToTrack';
import { resolveServerIdForIndexKey } from '@/lib/server/serverLookup';
import { NAVIDROME_PUBLIC_SHARE_SERVER_ID } from '@/lib/share/navidromePublicSharePlayback';
import type { QueueItemRef } from '@/lib/media/trackTypes';
import { profileIdFromQueueRef } from '@/lib/media/trackServerScope';
import { useHubStore } from './hubStore';
import { activeProfileId, hubSession, queueWritesAllowed, watching } from './hubSession';
import { clockNow } from './hubClock';

let lastAppliedQueue: unknown = null;
/** Remember the current queue array as "not a user edit" so it is not pushed back. */
export function markQueueApplied() {
  lastAppliedQueue = usePlayerStore.getState().queueItems;
}
/** Whether this queue array is the one last applied from the server (not a user edit). */
export const isAppliedQueue = (items: readonly QueueItemRef[]) => items === lastAppliedQueue;

/** The queue went from tracks to none through an edit here, and that is not saved yet. */
let queueCleared = false;

/** A queue edit here: remember whether it emptied a queue that had tracks (and is not saved yet). */
export function noteQueueEdit(prevLength: number, nextLength: number) {
  queueCleared = nextLength === 0 && (prevLength > 0 || queueCleared);
}

/** Save this device's queue as the shared one and tell the others. Only the player (or, with none, anyone) may. */
export async function pushQueueAndSignal() {
  // On its own, this device's queue is its own business: saving it would overwrite the shared one.
  if (watching() || hubSession.takingOver || !queueWritesAllowed() || !remotePlayback.queueSyncEnabled() || useHubStore.getState().status !== 'connected') return;
  const p = usePlayerStore.getState();
  try {
    if (p.queueItems.length === 0) {
      // Only a queue someone just cleared is saved empty. An empty queue that was never filled
      // (a device that just started) must not wipe the shared one.
      if (!queueCleared) return;
      // The flush below would skip an empty queue (and cancel the pending clear), so the others
      // would pull the old one. Save it empty right away.
      const profileId = activeProfileId();
      if (!profileId) return;
      await savePlayQueue([], undefined, undefined, profileId);
      queueCleared = false;
    } else {
      await remotePlayback.saveQueue(p.queueItems, p.currentTrack, clockNow());
    }
    hubSession.send?.({ t: 'queue-changed' });
  } catch (e) {
    console.error('[psysonic-hub] queue push failed', e);
  }
}

/**
 * Drop queue entries of music servers that are not set up on this device (left over from a server
 * that was removed). They cannot play here, are not part of the shared queue, and would otherwise
 * stay in the queue next to it. Runs with forceLocal set by the caller, so it is not saved as an edit.
 */
export function dropEntriesOfMissingServers() {
  const { servers } = useAuthStore.getState();
  if (!servers.length) return;
  const known = new Set(servers.map(server => server.id));
  const s = usePlayerStore.getState();
  const keep = s.queueItems.filter(ref =>
    !ref.serverId || ref.serverId === NAVIDROME_PUBLIC_SHARE_SERVER_ID || known.has(profileIdFromQueueRef(ref)));
  if (keep.length === s.queueItems.length) return;
  const current = s.queueItems[s.queueIndex];
  const index = current ? keep.indexOf(current) : -1;
  remotePlayback.keepQueueItems(keep, index);
  markQueueApplied();
}

/**
 * @param emptyClears the player signalled a change: an empty shared queue means it cleared its queue,
 *   so clear here too. On a catch-up an empty shared queue only means nothing is shared yet.
 * @returns true when the local queue now matches the shared one (loaded, already equal, or none shared).
 */
export async function refreshQueueFromServer(emptyClears = false): Promise<boolean> {
  if (!remotePlayback.queueSyncEnabled()) return true; // nothing is shared, so nothing to catch up with
  if (hubSession.forceLocal) return false;
  const serverId = useAuthStore.getState().activeServerId;
  if (!serverId) return false;
  const profileId = resolveServerIdForIndexKey(serverId) || serverId;
  const startedIn = hubSession.membership;
  try {
    const q = await getPlayQueueForServer(profileId);
    if (startedIn !== hubSession.membership) return false; // hub control changed meanwhile: this answer is not for us now
    hubSession.forceLocal = true;
    try {
      dropEntriesOfMissingServers();
    } finally {
      hubSession.forceLocal = false;
    }
    // Tracks and current track only: the playing device saves a new position with every push, and
    // re-applying an unchanged queue for that would make a fresh queue array each time.
    if (q.songs.length > 0
        && !remotePlayback.queueMatchesServer(q)) {
      const mapped = q.songs.map(song => ({ ...songToTrack(song), serverId: profileId }));
      // The store notifies its subscribers inside setState, before markQueueApplied below runs:
      // without forceLocal the queue taken from the server would count as a user edit and be
      // saved and signalled again, and every device would answer every other one.
      hubSession.forceLocal = true;
      try {
        // No engine load here: a load still running when a takeover comes would replace the engine
        // mid-handoff. The takeover loads the engine itself.
        remotePlayback.adoptServerQueue(mapped, q, profileId);
      } finally {
        hubSession.forceLocal = false;
      }
      markQueueApplied();
    } else if (q.songs.length === 0 && emptyClears && usePlayerStore.getState().queueItems.length > 0) {
      hubSession.forceLocal = true;
      try {
        remotePlayback.emptyQueue();
      } finally {
        hubSession.forceLocal = false;
      }
      markQueueApplied();
    }
    hubSession.queueBehind = false;
    return true;
  } catch (e) {
    console.error('[psysonic-hub] queue refresh failed', e);
    return false;
  }
}

/** The playback state this device reports to the hub. */
export function snapshot(): Record<string, unknown> {
  const p = usePlayerStore.getState();
  const t = p.currentTrack;
  return {
    trackId: t?.id,
    title: t?.title,
    artist: t?.artist,
    album: t?.album,
    albumId: t?.albumId,
    artistId: t?.artistId,
    coverArt: t?.coverArt,
    durationSec: t?.duration,
    positionSec: clockNow(),
    playing: p.isPlaying,
    volume: p.volume,
    shuffle: p.shuffleMode,
    repeat: p.repeatMode,
  };
}
