import type { PlaySessionOutboxRow } from '@/lib/api/library';
import { toHubHttpUrl } from './hubAddress';

/** The hub's listening statistics (docs/PROTOCOL.md "Listening statistics", in Psysonic/psysonic-hub). */

const TIMEOUT_MS = 20_000;
/** Someone is looking at the page and waits. */
const REPORT_TIMEOUT_MS = 8_000;

export interface HubStatsTarget {
  url: string;
  token: string;
}

export type HubStatsReply =
  /** `rejected`: listens the hub cannot use. */
  | { kind: 'ok'; epoch: string; rejected: number }
  /** The stored listens were replaced since `epoch` was last seen. */
  | { kind: 'epochChanged'; epoch: string }
  | { kind: 'outdated' }
  | { kind: 'noDataDir' }
  | { kind: 'unauthorized' }
  | { kind: 'unreachable' };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

interface RequestOptions {
  body?: unknown;
  params?: Record<string, string | number>;
  timeoutMs?: number;
}

/** The bare answer, or null when none came. */
async function request(
  { url, token }: HubStatsTarget,
  route: string,
  { body, params, timeoutMs = TIMEOUT_MS }: RequestOptions = {},
): Promise<{ status: number; data: unknown } | null> {
  const endpoint = toHubHttpUrl(url, `/stats/${route}`);
  if (!endpoint) return null;
  const query = params ? `?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}` : '';
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const resp = await fetch(endpoint + query, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${token.trim()}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      signal: abort.signal,
    });
    return { status: resp.status, data: await resp.json().catch(() => null) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function ask(target: HubStatsTarget, route: string, body?: unknown): Promise<HubStatsReply> {
  const reply = await request(target, route, { body });
  if (reply?.status === 401) return { kind: 'unauthorized' };
  if (reply?.status === 404) return { kind: 'outdated' };
  if (!isObject(reply?.data)) return { kind: 'unreachable' };
  const { data, status } = reply;
  if (data.available === false || data.error === 'no_data_dir') return { kind: 'noDataDir' };
  if (typeof data.epoch !== 'string') return { kind: 'unreachable' };
  if (data.error === 'epoch_changed') return { kind: 'epochChanged', epoch: data.epoch };
  const rejected = typeof data.rejected === 'number' ? data.rejected : 0;
  return status === 200 ? { kind: 'ok', epoch: data.epoch, rejected } : { kind: 'unreachable' };
}

/** One of the hub's reports, as it sent it. Rejects when the hub gave none. */
export async function hubStatsReport<T>(
  target: HubStatsTarget,
  route: string,
  params: Record<string, string | number>,
): Promise<T> {
  const reply = await request(target, route, { params, timeoutMs: REPORT_TIMEOUT_MS });
  if (reply?.status !== 200 || !reply.data) throw new Error(`hub statistics: ${reply?.status ?? 'no answer'}`);
  return reply.data as T;
}

export const hubStatsStatus = (target: HubStatsTarget) => ask(target, 'status');

/**
 * One listen as the hub takes it. A device plays one track at a time, so the start names the listen; unlike
 * the row id it stays the same when the library database is built anew.
 */
export function hubStatsPlay(row: PlaySessionOutboxRow) {
  return {
    id: String(row.startedAtMs),
    startedAt: row.startedAtMs,
    tzOffsetMin: -new Date(row.startedAtMs).getTimezoneOffset(),
    listenedSec: row.listenedSec,
    durationSec: row.durationSec || undefined,
    completion: row.completion,
    endReason: row.endReason,
    title: row.title,
    artist: row.artist || row.albumArtist || undefined,
    album: row.album || undefined,
    albumArtist: row.albumArtist || undefined,
    genre: row.genre || undefined,
    year: row.year ?? undefined,
    coverArt: row.coverArtId || undefined,
  };
}

export const hubStatsSend = (
  target: HubStatsTarget,
  device: { id: string; name: string },
  epoch: string,
  rows: PlaySessionOutboxRow[],
) => ask(target, 'plays', { device: { ...device, kind: 'desktop' }, epoch, plays: rows.map(hubStatsPlay) });

export type HubImportSource = 'lastfm' | 'navidrome';

/** What the hub says to a step of a history import; `gone`: stopped, started anew, or given to another device. */
export type HubImportReply = { kind: 'ok'; before: number | null } | { kind: 'gone' } | { kind: 'unreachable' };

export async function hubImportStep(
  target: HubStatsTarget,
  source: HubImportSource,
  step: 'claim' | 'plays' | 'failed',
  body: Record<string, unknown>,
): Promise<HubImportReply> {
  const reply = await request(target, `import/${source}/${step}`, { body });
  if (!reply || reply.status >= 500 || reply.status === 429) return { kind: 'unreachable' };
  if (reply.status !== 200 || !isObject(reply.data)) return { kind: 'gone' };
  return { kind: 'ok', before: typeof reply.data.before === 'number' ? reply.data.before : null };
}
