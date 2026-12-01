import { usePlayerStore, getLocalPlaybackActions } from '@/features/playback';
import { useAuthStore } from '@/store/authStore';
import { resolveServerIdForIndexKey } from '@/lib/server/serverLookup';
import { useHubStore } from './hubStore';
import type { HubRemoteState } from './hubStore';
import { remotePosition } from './useHubRemote';

/**
 * State the parts of the hub client share (connection, handoff, queue sync, routing, commands).
 * Plain fields on one object, so each part reads and sets the same value.
 */
export const hubSession = {
  /** Sends a message to the hub while the client runs; null when it is stopped. */
  send: null as ((msg: unknown) => void) | null,
  /** Bumped whenever the hub is switched on or off or hub control changes; work started before it is stale. */
  membership: 0,
  /**
   * Back under hub control, but the shared queue has not loaded here yet: the local queue is still the one
   * this device kept on its own, so nothing may save it to the server until a load succeeds.
   */
  queueBehind: false,
  /** A click-to-play here hands a new queue to the player: the hub holds the player back until it is saved. */
  handingOver: false,
  /** While true, player actions are never routed to the remote (we are applying things locally). */
  forceLocal: false,
  /** A takeover is being handled: this device loads the handed-over queue and must not save its own meanwhile. */
  takingOver: 0,
  /** While true, the remote position is not pushed into the shared progress clock. */
  holdProgress: false,
};

/**
 * Off hub control (hubStore.joined): this device only watches. It joins like a web page under its own
 * id, so the hub never takes it for the player, and sends nothing after its hello.
 */
export const watching = () => !useHubStore.getState().joined;
export const watcherId = (deviceId: string) => `${deviceId}-watch`;

/** Another device is the player. The player owns the shared queue: only it saves it. */
export const anotherDevicePlays = () => {
  const { devices, deviceId } = useHubStore.getState();
  return devices.some(d => d.active && d.id !== deviceId && d.kind !== 'web');
};

/**
 * Nothing may overwrite the shared server queue while this device plays on its own, is still catching
 * up, or another device is the player (edits made here go to that player as commands instead).
 */
export const queueWritesAllowed = () => {
  const { enabled, joined } = useHubStore.getState();
  return !enabled || (joined && !hubSession.queueBehind && (hubSession.handingOver || !anotherDevicePlays()));
};

/** Queue edits made here are sent to the player instead of being applied and saved here. */
export const queueOwnedElsewhere = () => {
  const { enabled, joined, status } = useHubStore.getState();
  return enabled && joined && status === 'connected' && anotherDevicePlays();
};

/** Whether this device's own player is playing (for the Hub control switch). */
export const isPlayingHere = () => usePlayerStore.getState().isPlaying;

/**
 * Back under hub control. "join": stop here and control what the hub plays. "playHere": keep playing;
 * on rejoining this device reports it is playing, so the hub makes it the player and pauses the other.
 */
export function rejoinHub(choice: 'join' | 'playHere' = 'playHere'): void {
  if (choice === 'join' && usePlayerStore.getState().isPlaying) usePlayerStore.getState().pause();
  useHubStore.getState().setJoined(true);
}

/** Ask the hub to move playback to another device (this one included). */
export function hubSelectOutput(to: string, enabled: boolean) {
  hubSession.send?.({ t: 'group-output', to, enabled });
}

export function hubTransferTo(deviceId: string) {
  hubSession.send?.({ t: 'transfer', to: deviceId });
}

/** Send a playback command (toggle, next, prev, seek, volume...) to the active remote device. */
export function hubCommand(action: string, args: Record<string, unknown> | null = null) {
  const { devices, deviceId } = useHubStore.getState();
  const to = devices.find(d => d.active && d.id !== deviceId && d.kind !== 'web')?.id;
  if (to) hubSession.send?.({ t: 'command', to, action, args });
}

/** The real local player: its own actions, never routed to another device. */
export function localPlayer() {
  return { ...usePlayerStore.getState(), ...getLocalPlaybackActions() };
}

/** Optimistic update so the bar reacts instantly; the remote's real state corrects it. */
export function patchRemote(patch: Partial<HubRemoteState>) {
  const { remoteState, remoteStateAt, setRuntime } = useHubStore.getState();
  if (!remoteState) return;
  const now = Date.now();
  setRuntime({
    remoteState: { ...remoteState, positionSec: remotePosition(remoteState, remoteStateAt, now), ...patch },
    remoteStateAt: now,
  });
}

/** The profile of the active music server, or null without one. */
export const activeProfileId = () => {
  const serverId = useAuthStore.getState().activeServerId;
  return serverId ? resolveServerIdForIndexKey(serverId) || serverId : null;
};
