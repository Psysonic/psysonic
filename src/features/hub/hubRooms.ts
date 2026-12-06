import type { TFunction } from 'i18next';
import type { HubDevice, HubRoom } from './hubStore';

/**
 * Rooms: the hub groups players by music server + account, and each room plays on its own with
 * its own active device (docs/PROTOCOL.md, "Rooms", in Psysonic/psysonic-hub). This device only
 * hands playback to, mirrors and controls players of its own room; a player on another server is
 * shown, never taken for this room's player.
 *
 * Without rooms (an older hub, or devices that name none) every device counts as one room.
 */
interface RoomSnap {
  devices: HubDevice[];
  deviceId?: string;
  /** The room the welcome named (a watcher has no entry of its own in the device list). */
  room?: string | null;
}

/** This device's room: its own entry in the device list, else what the welcome said. */
export function ownRoom(s: RoomSnap): string | null {
  return s.devices.find(d => d.id === s.deviceId)?.room ?? s.room ?? null;
}

/** Whether a device plays in this device's room. Unknown rooms count as the same one. */
export function inOwnRoom(s: RoomSnap, device: Pick<HubDevice, 'room'>): boolean {
  const room = ownRoom(s);
  return !room || !device.room || device.room === room;
}

/** The player that plays for this device's room, other than this device; undefined when none. */
export function otherActiveInRoom(s: RoomSnap): HubDevice | undefined {
  return s.devices.find(d => d.active && d.id !== s.deviceId && d.kind !== 'web' && inOwnRoom(s, d));
}

/** The active player of this device's room, this device included; undefined when none. */
export function activeInRoom(s: RoomSnap): HubDevice | undefined {
  return s.devices.find(d => d.active && d.kind !== 'web' && inOwnRoom(s, d));
}

/**
 * A room's heading: exactly the name the user gave the music server, else the word for "Music
 * server", numbered when names repeat. The hub never sends an address or a user name.
 */
export function hubRoomLabel(room: Pick<HubRoom, 'name' | 'n'>, t: TFunction): string {
  const name = room.name ?? t('player.hubRoomUnnamed');
  return room.n ? t('player.hubRoomNumbered', { name, n: room.n }) : name;
}
