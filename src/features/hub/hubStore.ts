import type { HubQueue } from './hubQueue';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Track } from '@/lib/media/trackTypes';
import { defaultHubDeviceName } from './deviceKind';

export type HubStatus =
  | 'off'
  | 'connecting'
  | 'connected'
  | 'unauthorized'
  | 'incompatible'
  | 'error';

export interface HubDevice {
  id: string;
  name: string;
  kind: 'desktop' | 'phone' | 'tv' | 'web';
  active: boolean;
  follower?: boolean;
  groupCapable?: boolean;
  castFrom?: string;
  /** Phones and TVs set their volume with their own buttons; the hub drops volume commands to them. */
  fixedVolume?: boolean;
  /** Hashes of the music server + account this device uses (see hubServerKeys.ts). */
  server?: string[];
  /** The player's room: one music server + account (see hubRooms.ts). */
  room?: string;
}

/**
 * One music server + account on the hub (docs/PROTOCOL.md, "Rooms", in Psysonic/psysonic-hub).
 * Each plays on its own, with its own active device.
 */
export interface HubRoom {
  id: string;
  /** The name the user gave the server in the app; missing when no device sent one. */
  name?: string;
  /** Set when several rooms carry the same name: shown after it, "Music server (2)". */
  n?: number;
  /** The room's active device, or null. */
  active: string | null;
}

/** Playback state as reported by another device through the hub. */
export interface HubRemoteState {
  from: string;
  ts: number;
  trackId?: string;
  title?: string;
  artist?: string;
  album?: string;
  albumId?: string;
  artistId?: string;
  coverArt?: string;
  durationSec?: number;
  positionSec?: number;
  playing?: boolean;
  volume?: number;
  shuffle?: boolean;
  repeat?: 'off' | 'all' | 'one';
}

/** Build a Track-like object from what another device reported. */
export function trackFromRemoteState(st: HubRemoteState): Track | null {
  if (!st.trackId) return null;
  return {
    id: st.trackId,
    title: st.title ?? '',
    artist: st.artist ?? '',
    album: st.album ?? '',
    albumId: st.albumId ?? '',
    artistId: st.artistId,
    duration: st.durationSec ?? 0,
    coverArt: st.coverArt,
  };
}

interface HubStore {
  // persisted settings
  enabled: boolean;
  url: string;
  token: string;
  deviceId: string;
  deviceName: string;
  setEnabled: (v: boolean) => void;
  setUrl: (v: string) => void;
  setToken: (v: string) => void;
  setDeviceName: (v: string) => void;
  /**
   * Under hub control (the default). Off, this device plays on its own: it watches the hub to show
   * what the others play, but they can't see, pause or control it, and it never becomes a remote.
   */
  joined: boolean;
  setJoined: (v: boolean) => void;
  /** Keep crossfade / AutoDJ / gapless etc. identical on all devices. */
  syncPlaybackSettings: boolean;
  setSyncPlaybackSettings: (v: boolean) => void;
  // runtime only (not persisted)
  status: HubStatus;
  devices: HubDevice[];
  /** The hub's rooms, in its order; empty from a hub without rooms. */
  rooms: HubRoom[];
  /** This device's room as the welcome named it (for a watcher: the hub's default room). */
  room: string | null;
  /** The hub refuses handoffs between different music servers/accounts (HUB_SERVER_CHECK). */
  serverCheck: boolean;
  remoteState: HubRemoteState | null;
  /** Local receive time of remoteState (ms), used to extrapolate position. */
  remoteStateAt: number;
  /** remoteState as a Track; keeps its identity while the track itself is unchanged. */
  remoteTrack: Track | null;
  remoteQueues: Record<string, HubQueue>;
  setRuntime: (p: Partial<Pick<HubStore, 'status' | 'devices' | 'rooms' | 'room' | 'serverCheck' | 'remoteState' | 'remoteStateAt' | 'remoteQueues'>>) => void;
}

const newDeviceId = () =>
  `desk-${(globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)).slice(0, 12)}`;

export const useHubStore = create<HubStore>()(
  persist(
    set => ({
      enabled: false,
      url: '',
      token: '',
      deviceId: newDeviceId(),
      deviceName: defaultHubDeviceName(),
      syncPlaybackSettings: true,
      joined: true,
      setJoined: joined => set({ joined }),
      setEnabled: enabled => set({ enabled }),
      setUrl: url => set({ url }),
      setToken: token => set({ token }),
      setDeviceName: deviceName => set({ deviceName }),
      setSyncPlaybackSettings: syncPlaybackSettings => set({ syncPlaybackSettings }),
      status: 'off',
      devices: [],
      rooms: [],
      room: null,
      serverCheck: true,
      remoteState: null,
      remoteStateAt: 0,
      remoteTrack: null,
      remoteQueues: {},
      setRuntime: p => set(s => {
        if (!('remoteState' in p)) return p;
        const t = p.remoteState ? trackFromRemoteState(p.remoteState) : null;
        const same = !!s.remoteTrack && !!t && JSON.stringify(s.remoteTrack) === JSON.stringify(t);
        return { ...p, remoteTrack: same ? s.remoteTrack : t };
      }),
    }),
    {
      name: 'psysonic_hub_settings',
      partialize: s => ({
        enabled: s.enabled,
        url: s.url,
        token: s.token,
        deviceId: s.deviceId,
        deviceName: s.deviceName,
        syncPlaybackSettings: s.syncPlaybackSettings,
        joined: s.joined,
      }),
    },
  ),
);
