import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { HubDevice } from './hubStore';
import { activeInRoom, hubRoomLabel, inOwnRoom, otherActiveInRoom, ownRoom } from './hubRooms';
import { rejoinConflict } from './hubRejoin';
import { selectHubRemote } from './useHubRemote';

// The test value of docs/PROTOCOL.md, "Rooms" (Psysonic/psysonic-hub).
const A = 'r-5a80d5bd7179';
const B = 'r-0d955ec0cd18';
const device = (id: string, room: string | undefined, active = false, kind: HubDevice['kind'] = 'desktop'): HubDevice =>
  ({ id, name: id, kind, active, ...(room ? { room } : {}) });
const pc = device('pc', A);
const tv = device('tv', A);
const phone = device('phone', B, true, 'phone');
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction;

describe('rooms on the hub', () => {
  it("finds this device's room in the device list, else in the welcome", () => {
    expect(ownRoom({ devices: [pc, tv, phone], deviceId: 'pc' })).toBe(A);
    expect(ownRoom({ devices: [phone], deviceId: 'pc-watch', room: B })).toBe(B);
    expect(ownRoom({ devices: [phone], deviceId: 'pc' })).toBeNull();
  });

  it('counts only players of its own room; without rooms every device counts', () => {
    const s = { devices: [pc, tv, phone], deviceId: 'pc' };
    expect([pc, tv, phone].filter(d => inOwnRoom(s, d)).map(d => d.id)).toEqual(['pc', 'tv']);
    const old = { devices: [device('pc', undefined), device('phone', undefined, true)], deviceId: 'pc' };
    expect(old.devices.filter(d => inOwnRoom(old, d))).toHaveLength(2);
  });

  it('a player on another server is never this room’s player', () => {
    const s = { devices: [pc, tv, phone], deviceId: 'pc' };
    expect(otherActiveInRoom(s)).toBeUndefined();
    expect(activeInRoom(s)).toBeUndefined();

    const tvPlays = { devices: [pc, { ...tv, active: true }, phone], deviceId: 'pc' };
    expect(otherActiveInRoom(tvPlays)?.id).toBe('tv');
    expect(activeInRoom(tvPlays)?.id).toBe('tv');
  });

  it('does not mirror or ask about a player of another server', () => {
    const remoteState = { from: 'phone', ts: 0, title: 'Song', playing: true };
    const snap = { status: 'connected', joined: true, devices: [pc, tv, phone], deviceId: 'pc', remoteState, remoteStateAt: 0 };
    expect(selectHubRemote(snap)).toBeNull();
    expect(rejoinConflict({ joined: false, devices: [pc, tv, phone], deviceId: 'pc', remoteState }, true)).toBeNull();
  });

  it('labels a room with the name the user gave it, else the word for music server, numbered when names repeat', () => {
    expect(hubRoomLabel({ name: 'Server A' }, t)).toBe('Server A');
    expect(hubRoomLabel({}, t)).toBe('player.hubRoomUnnamed');
    expect(hubRoomLabel({ name: 'Server A', n: 2 }, t)).toBe('player.hubRoomNumbered {"name":"Server A","n":2}');
    expect(hubRoomLabel({ n: 1 }, t)).toBe('player.hubRoomNumbered {"name":"player.hubRoomUnnamed","n":1}');
  });
});
