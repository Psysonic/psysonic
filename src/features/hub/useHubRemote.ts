import { useHubStore, trackFromRemoteState } from './hubStore';
import type { HubDevice, HubRemoteState } from './hubStore';
import { otherActiveInRoom } from './hubRooms';

export { trackFromRemoteState };

export interface HubRemote {
  device: HubDevice;
  state: HubRemoteState;
  stateAt: number;
}

type Snap = {
  status: string;
  /** Off: this device plays on its own and never mirrors another one. */
  joined: boolean;
  devices: HubDevice[];
  deviceId: string;
  /** This device's room as the welcome named it (see hubRooms.ts). */
  room?: string | null;
  remoteState: HubRemoteState | null;
  remoteStateAt: number;
};

/** Non-null while ANOTHER device is the active player of this device's room (Spotify Connect style). */
export function selectHubRemote(s: Snap): HubRemote | null {
  if (s.status !== 'connected' || !s.joined) return null;
  const device = otherActiveInRoom(s);
  if (!device || !s.remoteState || s.remoteState.from !== device.id) return null;
  return { device, state: s.remoteState, stateAt: s.remoteStateAt };
}

export const getHubRemote = () => selectHubRemote(useHubStore.getState());

/**
 * The active remote player sets its volume with its own buttons (phones and TVs, `fixedVolume`):
 * the hub drops volume commands to it, so no screen offers a usable volume slider for it.
 */
export const hubRemoteVolumeFixed = (remote: HubRemote | null): boolean => remote?.device.fixedVolume === true;

/** Position of the remote track right now, extrapolated while it is playing. */
export function remotePosition(state: HubRemoteState, stateAt: number, now = Date.now()): number {
  const base = (state.positionSec ?? 0) + (state.playing ? (now - stateAt) / 1000 : 0);
  const dur = state.durationSec ?? 0;
  return Math.max(0, dur > 0 ? Math.min(dur, base) : base);
}

/**
 * Remote mode for the REAL player bar: while another device plays, the bar
 * keeps its normal layout and shows `track` / `state` instead of the local player.
 */
export function useHubRemote() {
  const status = useHubStore(s => s.status);
  const joined = useHubStore(s => s.joined);
  const devices = useHubStore(s => s.devices);
  const deviceId = useHubStore(s => s.deviceId);
  const room = useHubStore(s => s.room);
  const remoteState = useHubStore(s => s.remoteState);
  const remoteStateAt = useHubStore(s => s.remoteStateAt);
  const remote = selectHubRemote({ status, joined, devices, deviceId, room, remoteState, remoteStateAt });

  const remoteTrack = useHubStore(s => s.remoteTrack);

  return remote ? { ...remote, track: remoteTrack } : null;
}
