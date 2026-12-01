import { audioscrobblerCall } from '@/music-network/wires/audioscrobbler/client';
import { getPreset } from '@/music-network/registry/presetRegistry';

/**
 * Artist info that Psysonic fills in from Last.fm when the server has none.
 *
 * Calls go out with the app's bundled Last.fm key, unsigned, so no Last.fm
 * account is needed. Each part (bio, similar artists) is loaded only when the
 * page is missing it. Results stay on this device in a small localStorage
 * cache and are never written back to the server.
 */

const CACHE_KEY = 'psysonic_artist_info_fill_cache';
const HIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 600;

type Part = 'bio' | 'similar';

interface CacheEntry {
  /** Bio HTML, similar artist names, or `null` when Last.fm had nothing. */
  v: string | string[] | null;
  at: number;
}

type Cache = Record<string, CacheEntry>;

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function readCache(): Cache {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Cache : {};
  } catch {
    return {};
  }
}

function writeEntry(key: string, v: CacheEntry['v']): void {
  const cache = readCache();
  cache[key] = { v, at: Date.now() };
  const keys = Object.keys(cache);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => (cache[a]?.at ?? 0) - (cache[b]?.at ?? 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach(k => { delete cache[k]; });
  }
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Storage full or unavailable: the fill still works, it just is not remembered.
  }
}

function readEntry(key: string, now: number): CacheEntry | null {
  const entry = readCache()[key];
  if (!entry || typeof entry.at !== 'number') return null;
  const empty = entry.v == null || (Array.isArray(entry.v) && entry.v.length === 0);
  return now - entry.at < (empty ? MISS_TTL_MS : HIT_TTL_MS) ? entry : null;
}

function lastfmEndpoint() {
  const preset = getPreset('lastfm');
  if (!preset?.bundled) return null;
  return {
    baseUrl: preset.manifest.endpoints?.apiBase ?? 'https://ws.audioscrobbler.com/2.0/',
    apiKey: preset.bundled.apiKey,
    apiSecret: preset.bundled.apiSecret,
  };
}

type Endpoint = NonNullable<ReturnType<typeof lastfmEndpoint>>;

/** The app language as Last.fm expects it: a two-letter ISO 639-1 code. */
export function lastfmLanguage(appLanguage: string | undefined): string {
  const code = (appLanguage ?? 'en').toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2}$/.test(code) ? code : 'en';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- external Last.fm JSON
function toArray(value: any): any[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

async function fetchBio(ep: Endpoint, name: string, lang: string): Promise<string | null> {
  const params: Record<string, string> = { method: 'artist.getInfo', artist: name, autocorrect: '1' };
  if (lang !== 'en') params.lang = lang;
  const data = await audioscrobblerCall(ep, params, false, true);
  // The summary is what servers showed from Last.fm before (Navidrome's agent
  // reads it too), so a filled-in page reads the way it used to.
  const bio = String(data?.artist?.bio?.summary ?? '').trim();
  return bio || null;
}

async function fetchSimilar(ep: Endpoint, name: string): Promise<string[]> {
  const data = await audioscrobblerCall(
    ep,
    { method: 'artist.getSimilar', artist: name, autocorrect: '1', limit: '50' },
    false,
    true,
  );
  return toArray(data?.similarartists?.artist)
    .map(a => String(a?.name ?? '').trim())
    .filter(n => n.length > 0);
}

const inflight = new Map<string, Promise<unknown>>();

function cached<T extends CacheEntry['v']>(key: string, load: (ep: Endpoint) => Promise<T>): Promise<T | null> {
  const hit = readEntry(key, Date.now());
  if (hit) return Promise.resolve(hit.v as T | null);
  const running = inflight.get(key) as Promise<T | null> | undefined;
  if (running) return running;
  const ep = lastfmEndpoint();
  if (!ep) return Promise.resolve(null);
  // A failed call is not cached, so the next visit tries again.
  const task = load(ep)
    .then(v => { writeEntry(key, v); return v; })
    .finally(() => { inflight.delete(key); });
  inflight.set(key, task);
  return task;
}

function partKey(part: Part, name: string, lang = ''): string {
  return `${part}:${lang}:${normalizeName(name)}`;
}

/** Bio in the app language, English when Last.fm has none in it; `null` when it has none at all. */
export function loadFilledArtistBio(name: string, appLanguage: string | undefined): Promise<string | null> {
  const lang = lastfmLanguage(appLanguage);
  return cached(partKey('bio', name, lang), async ep => {
    const bio = await fetchBio(ep, name, lang);
    if (bio || lang === 'en') return bio;
    return fetchBio(ep, name, 'en');
  });
}

/** Similar artist names, most similar first. */
export async function loadFilledSimilarArtistNames(name: string): Promise<string[]> {
  return (await cached(partKey('similar', name), ep => fetchSimilar(ep, name))) ?? [];
}

export function _clearArtistInfoFillForTest(): void {
  inflight.clear();
  try { window.localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
}
