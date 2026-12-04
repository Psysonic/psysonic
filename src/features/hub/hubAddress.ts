import { isLocalHubHost } from './hubHost';

/** True when the address names no scheme and so gets one chosen for it. */
export const hubAddressHasScheme = (input: string): boolean => /^[a-z]+:\/\//i.test(input.trim());

/**
 * The address with a scheme: its own, or `http` for a host on the local network and `https` for
 * any other. Parsed once per candidate, since re-labelling a parsed URL would lose a port that
 * happens to be the first scheme's default (`nas:443`).
 */
function withHubScheme(raw: string): string {
  if (hubAddressHasScheme(raw)) return raw;
  const secure = `https://${raw}`;
  return isLocalHubHost(new URL(secure).hostname) ? `http://${raw}` : secure;
}

/** A schemeless address that is not on the local network: it connects encrypted, which the user may not expect. */
export function hubAddressEncryptedByDefault(input: string): boolean {
  const raw = input.trim();
  if (!raw || hubAddressHasScheme(raw)) return false;
  try {
    return !isLocalHubHost(new URL(`https://${raw}`).hostname);
  } catch {
    return false;
  }
}

/**
 * The hub's HTTP address for `route` (e.g. `/quick-connect/check`), from the address the user typed:
 * the same scheme choice as the socket, ws(s) read as http(s), and a `/ws` path left out.
 */
export function toHubHttpUrl(input: string, route: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const u = new URL(withHubScheme(raw));
    if (u.protocol === 'ws:') u.protocol = 'http:';
    else if (u.protocol === 'wss:') u.protocol = 'https:';
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const base = u.pathname.replace(/\/+$/, '').replace(/\/ws$/, '');
    u.pathname = `${base}/${route.replace(/^\/+/, '')}`;
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * http(s)://host:port -> ws(s)://host:port/ws ; accepts ws(s):// as-is.
 * An address without a scheme connects encrypted, except to a host on the
 * local network: the hello frame carries the token.
 */
export function toHubWsUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const u = new URL(withHubScheme(raw));
    if (u.protocol === 'http:') u.protocol = 'ws:';
    else if (u.protocol === 'https:') u.protocol = 'wss:';
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
    if (!u.pathname || u.pathname === '/') u.pathname = '/ws';
    return u.toString();
  } catch {
    return null;
  }
}
