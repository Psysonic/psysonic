import { getPlaylistForServer, getPlaylistsForServer, updatePlaylist } from '@/lib/api/subsonicPlaylists';
import { type OrbitOutboxMeta } from '@/features/orbit/api/orbit';
import { parseOutboxPlaylistName } from '@/features/orbit/utils/helpers';
import { type OutboxSnapshot } from '@/features/orbit/utils/stateMath';
import { ORBIT_OUTBOX_SUGGESTION_LIMIT } from '@/features/orbit/utils/constants';
import { normalizeNavidromeExternalId } from '@/lib/server/navidromeCanonicalExternalId';

/**
 * Host: list all guest outbox playlists for the current session.
 * Skips the host's own outbox — that's heartbeat-only, not a suggestion channel.
 */
async function listGuestOutboxes(
  sid: string,
  hostUsername: string,
  serverId: string,
): Promise<Array<{ id: string; name: string; user: string }>> {
  const all = await getPlaylistsForServer(serverId, true).catch(() => []);
  const result: Array<{ id: string; name: string; user: string }> = [];
  for (const p of all) {
    const user = parseOutboxPlaylistName(p.name, sid);
    if (!user || user === hostUsername) continue;
    result.push({ id: p.id, name: p.name, user });
  }
  return result;
}

/**
 * Host: read one outbox's contents (suggested tracks from the track list and comment + heartbeat ts).
 */
async function readOutbox(
  playlistId: string,
  serverId: string,
): Promise<{ trackIds: string[]; listed: number; lastHeartbeat: number }> {
  try {
    const { playlist, songs } = await getPlaylistForServer(serverId, playlistId);
    let ts = 0;
    let commented: string[] = [];
    if (playlist.comment) {
      try {
        const meta = JSON.parse(playlist.comment) as Partial<OrbitOutboxMeta>;
        if (typeof meta.ts === 'number') ts = meta.ts;
        // Guest-written: keep only id-sized strings, as many as a guest sends at once.
        if (Array.isArray(meta.s)) {
          commented = meta.s
            .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128)
            .slice(0, ORBIT_OUTBOX_SUGGESTION_LIMIT)
            .map(id => normalizeNavidromeExternalId(serverId, id));
        }
      } catch { /* malformed — treat as no heartbeat */ }
    }
    return { trackIds: [...songs.map(s => s.id), ...commented], listed: songs.length, lastHeartbeat: ts };
  } catch {
    return { trackIds: [], listed: 0, lastHeartbeat: 0 };
  }
}

/**
 * Host: sweep every guest outbox once.
 *
 *   - Collects suggested track IDs from each outbox (returns them so the
 *     caller can wire them into the state queue with `addedBy` = user).
 *   - Captures the latest heartbeat ts per user for the participants list.
 *   - Clears the outbox track list after reading — a single-pass consume
 *     semantic: once the host has seen a track, the guest doesn't need to
 *     show it as "pending" any longer. The outbox's comment is left untouched:
 *     the guest rewrites it and drops suggestions once they are recorded.
 *
 * Returns a list of snapshots, one per live guest outbox. Errors on
 * individual outboxes are swallowed — best-effort.
 */
export async function sweepGuestOutboxes(
  sid: string,
  hostUsername: string,
  serverId: string,
): Promise<OutboxSnapshot[]> {
  const outboxes = await listGuestOutboxes(sid, hostUsername, serverId);
  const snaps: OutboxSnapshot[] = [];
  for (const ob of outboxes) {
    const { trackIds, listed, lastHeartbeat } = await readOutbox(ob.id, serverId);
    snaps.push({ user: ob.user, outboxPlaylistId: ob.id, trackIds, lastHeartbeat });
    if (listed > 0) {
      // Clear the outbox tracks. Leaves the heartbeat comment untouched.
      try { await updatePlaylist(ob.id, [], listed, serverId); } catch { /* best-effort */ }
    }
  }
  return snaps;
}
