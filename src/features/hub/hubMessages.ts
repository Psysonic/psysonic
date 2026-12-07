import type { HubDevice, HubRemoteState, HubRoom } from './hubStore';

/**
 * Readers for what arrives from the hub. Everything on the socket comes from
 * another device, or from whoever runs or impersonates the hub, and ends up in
 * stores that the player bar and the device lists render. A field of the wrong
 * shape there throws during render and takes the whole window down, so each
 * message is reduced to the documented shape first and anything else is dropped.
 */

/**
 * Largest frame the client parses. A hub's welcome carries every player's queue window and the
 * stored settings, so this leaves room for a large household; beyond it a frame is dropped and logged.
 */
export const MAX_HUB_FRAME_CHARS = 4_000_000;

/** The hub's own upper limit for connected devices (its MAX_DEVICES setting). */
const MAX_DEVICES = 1000;
const MAX_ID_LENGTH = 200;
const MAX_TEXT_LENGTH = 512;
const MAX_SERVER_KEYS = 8;
/** The hub cuts server names at 40 characters; a little room for a hub that allows more. */
const MAX_ROOM_NAME_LENGTH = 80;
const MAX_ROOM_NUMBER = 10_000;

const DEVICE_KINDS: readonly HubDevice['kind'][] = ['desktop', 'phone', 'tv', 'web'];
const REPEAT_MODES: readonly NonNullable<HubRemoteState['repeat']>[] = ['off', 'all', 'one'];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LENGTH;

const text = (v: unknown): string | undefined =>
  typeof v === 'string' ? v.slice(0, MAX_TEXT_LENGTH) : undefined;

const id = (v: unknown): string | undefined => (isId(v) ? v : undefined);

const finite = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

const flag = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

/** Drop keys whose value is undefined, so an absent field stays absent. */
function compact<T extends object>(obj: T): T {
  for (const k of Object.keys(obj) as Array<keyof T>) {
    if (obj[k] === undefined) delete obj[k];
  }
  return obj;
}

function readDevice(raw: unknown): HubDevice | null {
  if (!isObject(raw) || !isId(raw.id)) return null;
  const kind = DEVICE_KINDS.find(k => k === raw.kind) ?? 'desktop';
  const server = Array.isArray(raw.server)
    ? raw.server.filter(isId).slice(0, MAX_SERVER_KEYS)
    : undefined;
  return compact({
    id: raw.id,
    name: text(raw.name) ?? '',
    kind,
    active: raw.active === true,
    follower: flag(raw.follower),
    groupCapable: flag(raw.groupCapable),
    castFrom: text(raw.castFrom),
    fixedVolume: flag(raw.fixedVolume),
    server,
    room: id(raw.room),
  });
}

/** The device list of a `welcome` or `devices` message; malformed entries are left out. */
export function readHubDevices(raw: unknown): HubDevice[] {
  if (!Array.isArray(raw)) return [];
  const out: HubDevice[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= MAX_DEVICES) break;
    const device = readDevice(entry);
    if (!device || seen.has(device.id)) continue;
    seen.add(device.id);
    out.push(device);
  }
  return out;
}

function readRoom(raw: unknown): HubRoom | null {
  if (!isObject(raw) || !isId(raw.id)) return null;
  const name = typeof raw.name === 'string' ? raw.name.slice(0, MAX_ROOM_NAME_LENGTH).trim() : '';
  const n = finite(raw.n);
  return compact({
    id: raw.id,
    name: name || undefined,
    n: n !== undefined && Number.isInteger(n) && n > 0 && n <= MAX_ROOM_NUMBER ? n : undefined,
    active: id(raw.active) ?? null,
  });
}

/** The room list of a `welcome` or `devices` message (docs/PROTOCOL.md, "Rooms"); malformed entries are left out. */
export function readHubRooms(raw: unknown): HubRoom[] {
  if (!Array.isArray(raw)) return [];
  const out: HubRoom[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= MAX_DEVICES) break;
    const room = readRoom(entry);
    if (!room || seen.has(room.id)) continue;
    seen.add(room.id);
    out.push(room);
  }
  return out;
}

/** A room id as the hub sent it, or null. */
export function readHubRoomId(raw: unknown): string | null {
  return id(raw) ?? null;
}

/** The playback state another device reported, or null when there is none or it is malformed. */
export function readHubRemoteState(raw: unknown): HubRemoteState | null {
  if (!isObject(raw) || !isId(raw.from)) return null;
  const duration = finite(raw.durationSec);
  const position = finite(raw.positionSec);
  const volume = finite(raw.volume);
  return compact({
    from: raw.from,
    ts: finite(raw.ts) ?? 0,
    trackId: id(raw.trackId),
    title: text(raw.title),
    artist: text(raw.artist),
    album: text(raw.album),
    albumId: id(raw.albumId),
    artistId: id(raw.artistId),
    coverArt: id(raw.coverArt),
    durationSec: duration === undefined ? undefined : Math.max(0, duration),
    positionSec: position === undefined ? undefined : Math.max(0, position),
    playing: flag(raw.playing),
    volume: volume === undefined ? undefined : Math.min(1, Math.max(0, volume)),
    shuffle: flag(raw.shuffle),
    repeat: REPEAT_MODES.find(m => m === raw.repeat),
  });
}

/** A parsed hub frame: an object with a string `t`, or null for anything else. */
export function readHubFrame(data: unknown): Record<string, unknown> | null {
  if (typeof data !== 'string' || data.length > MAX_HUB_FRAME_CHARS) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  return isObject(parsed) && typeof parsed.t === 'string' ? parsed : null;
}
