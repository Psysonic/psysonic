/** Finds the library album behind the recap's top album when the numbers came without ids (from the hub). */

import { libraryLiveSearch, type PlaySessionYearRecap } from '@/lib/api/library';

const sameName = (a: string, b: string) => a.trim().localeCompare(b.trim(), undefined, { sensitivity: 'base' }) === 0;

export async function withTopAlbumCover(recap: PlaySessionYearRecap, serverIds: string[]): Promise<PlaySessionYearRecap> {
  const [lead, ...rest] = recap.topAlbums;
  if (!lead || lead.albumId) return recap;
  for (const serverId of serverIds) {
    try {
      const { albums } = await libraryLiveSearch({ serverId, query: lead.name, artistLimit: 0, albumLimit: 20, songLimit: 0 });
      const named = albums.filter(a => sameName(a.name, lead.name));
      const hit = named.find(a => lead.secondary && a.artist && sameName(a.artist, lead.secondary)) ?? named[0];
      if (hit) {
        const cover = { serverId: hit.serverId, albumId: hit.id, coverArtId: hit.coverArtId ?? null };
        return { ...recap, topAlbums: [{ ...lead, ...cover }, ...rest] };
      }
    } catch {
      // Index not ready on this server — try the next one.
    }
  }
  return recap;
}
