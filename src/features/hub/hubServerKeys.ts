import { useAuthStore } from '@/store/authStore';
import type { ServerProfile } from '@/store/authStoreTypes';
import { useHubStore } from './hubStore';
import { hubServerName } from './hubServerName';

/**
 * Opaque identifiers for "which music server + account is this device using".
 * The hub compares them to refuse handing playback to a device that would load a different
 * queue. Only keys leave the device: never the address, the user name or the password.
 * One key per address (main and alternate) so a device that reaches the same server over
 * its LAN address still matches one that uses the public address.
 *
 * The format is fixed by the hub: docs/PROTOCOL.md, "Server keys", in Psysonic/psysonic-hub.
 * PBKDF2-HMAC-SHA256 over `normalizedUrl + "\n" + user`, salted with the hub token
 * (one value per hub, shared by all its devices), 100 000 iterations, 32 bytes, hex.
 */
const SALT_PREFIX = 'psysonic-hub-server-key:';
const ITERATIONS = 100_000;

/** The slow hash runs once per token + address + user; later calls take the cached key. */
const cache = new Map<string, Promise<string>>();
const CACHE_LIMIT = 16;

async function pbkdf2Hex(secret: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: ITERATIONS },
    key,
    256,
  );
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return raw.trim().toLowerCase().replace(/\/+$/, '');
  }
}

/** The server key of one address + user name for the hub with this token. */
export function serverKey(url: string, username: string, token: string): Promise<string> {
  // Subsonic servers match user names without regard to case, so "Name" and "name" are one account.
  const secret = `${normalizeUrl(url)}\n${username.trim().toLowerCase()}`;
  const salt = `${SALT_PREFIX}${token.trim()}`;
  const id = `${salt}\u0000${secret}`;
  let key = cache.get(id);
  if (!key) {
    if (cache.size >= CACHE_LIMIT) cache.clear();
    key = pbkdf2Hex(secret, salt);
    cache.set(id, key);
    key.catch(() => cache.delete(id));
  }
  return key;
}

/** One key per address of the server. */
export function serverKeysOf({ url, alternateUrl, username }: Pick<ServerProfile, 'url' | 'alternateUrl' | 'username'>): Promise<string[]> {
  const token = useHubStore.getState().token;
  const urls = [url, alternateUrl].filter((u): u is string => !!u && !!u.trim());
  return Promise.all(urls.map(u => serverKey(u, username ?? '', token)));
}

export async function currentServerKeys(): Promise<string[]> {
  try {
    const server = useAuthStore.getState().getActiveServer();
    return server ? await serverKeysOf(server) : [];
  } catch {
    return []; // unknown: the hub treats that as compatible
  }
}

/** The name the hub shows for this device's music server, or undefined when it has none of its own. */
export function currentServerName(): string | undefined {
  try {
    return hubServerName(useAuthStore.getState().getActiveServer());
  } catch {
    return undefined;
  }
}
