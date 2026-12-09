import { getSongForServer } from '@/lib/api/subsonicLibrary';
import { songToTrack } from '@/lib/media/songToTrack';
import type { Track } from '@/lib/media/trackTypes';

/**
 * Fetch a session track under the id it entered the session with. A streaming proxy answers
 * for a track it has since downloaded with the new library id; keeping the session id keeps
 * attribution, the pending row and the guest's sync matching the host's state.
 */
export async function fetchSessionTrack(serverId: string, trackId: string): Promise<Track | null> {
  const song = await getSongForServer(serverId, trackId);
  return song ? { ...songToTrack(song), id: trackId } : null;
}
