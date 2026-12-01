/**
 * Whether a hub host is on the local network. A hub address typed without a
 * scheme connects unencrypted only to such a host: the token is sent in the
 * first frame, and over the internet that must not happen in clear text just
 * because `https://` was left out.
 */

const LOCAL_SUFFIXES = ['.local', '.lan', '.home', '.internal', '.home.arpa', '.localhost'];

function isLocalIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([a, b, Number(m[3]), Number(m[4])].some(n => n > 255)) return false;
  return a === 10
    || a === 127
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254)
    || (a === 100 && b >= 64 && b <= 127); // carrier-grade NAT, used by mesh VPNs
}

function isLocalIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!h.includes(':')) return false;
  return h === '::1'
    || /^f[cd][0-9a-f]{2}:/.test(h) // unique local fc00::/7
    || /^fe[89ab][0-9a-f]:/.test(h); // link-local fe80::/10
}

/** True for loopback, private and link-local addresses and for names that only resolve locally. */
export function isLocalHubHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (host === 'localhost' || isLocalIpv4(host) || isLocalIpv6(host)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return false; // any other IP
  if (!host.includes('.')) return true; // a bare machine name
  return LOCAL_SUFFIXES.some(suffix => host.endsWith(suffix));
}
