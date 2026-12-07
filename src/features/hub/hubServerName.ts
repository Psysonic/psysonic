import type { ServerProfile } from '@/store/authStoreTypes';
import { shortHostFromServerUrl } from '@/lib/server/serverDisplayName';

/**
 * The name the hub shows for this device's music server (its "room"): the name the user gave the
 * server in Psysonic, never the address or the user name (docs/PROTOCOL.md, "Handshake" and
 * "Rooms", in Psysonic/psysonic-hub). Without a name of its own nothing is sent and the hub shows
 * its word for "Music server".
 *
 * New servers are often named after their address (sign-in falls back to the address, invites to
 * the host), so a name that is or contains the address or host, or equals the user name, counts as
 * no name.
 */
export const MAX_HUB_SERVER_NAME = 40;

type NamedServer = Pick<ServerProfile, 'name' | 'url' | 'username'> & Partial<Pick<ServerProfile, 'alternateUrl'>>;

/** What of an address could show up in a name: the address itself, host with port, host alone. */
function addressForms(raw: string | undefined): string[] {
  const url = (raw ?? '').trim().toLowerCase();
  if (!url) return [];
  const host = shortHostFromServerUrl(url).toLowerCase();
  const hostname = host.replace(/:\d+$/, '');
  const bare = url.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '');
  return [url, bare, host, hostname].filter(s => s.length > 0);
}

export function hubServerName(server: NamedServer | null | undefined): string | undefined {
  if (!server) return undefined;
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is dropped here
  const name = (server.name ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  if (!name) return undefined;
  const lower = name.toLowerCase();
  const user = (server.username ?? '').trim().toLowerCase();
  if (user && lower === user) return undefined;
  const addresses = [...addressForms(server.url), ...addressForms(server.alternateUrl)];
  if (addresses.some(a => lower.includes(a))) return undefined;
  // Cut by characters, not UTF-16 units, so an emoji or a CJK character is never split in half.
  return Array.from(name).slice(0, MAX_HUB_SERVER_NAME).join('').trim();
}
