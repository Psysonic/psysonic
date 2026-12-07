/**
 * Finds the library artist behind the recap's top artist so the artist slide
 * can show the artist image. The recap groups artists by name across servers,
 * so the lookup goes by exact name through the local index, trying the
 * servers the artist's top albums and tracks came from first.
 */

import { libraryLiveSearch, type PlaySessionYearRecap } from '@/lib/api/library';
import type { RecapArtistImage } from './model';

const sameName = (a: string, b: string) => a.trim().localeCompare(b.trim(), undefined, { sensitivity: 'base' }) === 0;

/** Servers to try, most likely first, without duplicates. */
export function artistImageServerOrder(
  recap: PlaySessionYearRecap,
  artistName: string,
  activeServerId: string | null,
  allServerIds: string[],
): string[] {
  const fromItems = [...recap.topAlbums, ...recap.topTracks, ...recap.topArtistTracks]
    .filter(item => item.serverId && item.secondary && sameName(item.secondary, artistName))
    .map(item => item.serverId as string);
  const ordered = [...fromItems, ...(activeServerId ? [activeServerId] : []), ...allServerIds];
  return [...new Set(ordered)];
}

export async function resolveRecapArtistImage(
  recap: PlaySessionYearRecap,
  activeServerId: string | null,
  allServerIds: string[],
): Promise<RecapArtistImage | null> {
  const name = recap.topArtists[0]?.name;
  if (!name) return null;
  for (const serverId of artistImageServerOrder(recap, name, activeServerId, allServerIds)) {
    try {
      const res = await libraryLiveSearch({ serverId, query: name, artistLimit: 10, albumLimit: 0, songLimit: 0 });
      const hit = res.artists.find(a => sameName(a.name, name));
      if (hit) return { artistId: hit.id, serverId: hit.serverId };
    } catch {
      // Index not ready on this server — try the next one.
    }
  }
  return null;
}
