import {
  usePlayerStore,
  getQueueTracksView,
  subscribePlaybackProgress,
  remotePlayback,
} from '@/features/playback';
import { useAuthStore } from '@/store/authStore';
import { hubDeviceKind } from './deviceKind';
import { trackFromRemoteState, useHubStore } from './hubStore';
import type { HubDevice, HubRemoteState, HubRoom } from './hubStore';
import { getHubRemote } from './useHubRemote';
import { createSettingsSync } from './hubSettingsSync';
import { buildCoverArtUrl } from '@/lib/api/subsonicStreamUrl';
import { currentServerKeys, currentServerName } from './hubServerKeys';
import { hubQueueWindow, type HubQueue } from './hubQueue';
import { hubArtwork, hubBrowse, readHubBrowseRequest } from './hubLibrary';
import { MAX_HUB_FRAME_CHARS, readHubDevices, readHubFrame, readHubRemoteState, readHubRoomId, readHubRooms } from './hubMessages';
import { toHubWsUrl } from './hubAddress';
import { runHistoryImport } from './hubHistoryImport';
import { activeServerHasPlayHistory } from './hubNavidromeImport';
import { otherActiveInRoom } from './hubRooms';
import {
  anotherDevicePlays,
  hubSession,
  localPlayer,
  queueWritesAllowed,
  watcherId,
  watching,
} from './hubSession';
import { clockNow, clockPlayingChanged, guardTicks, isEmittingMine, setClock, takeEngineTick } from './hubClock';
import { isAppliedQueue, noteQueueEdit, pushQueueAndSignal, refreshQueueFromServer, snapshot } from './hubQueueSync';
import { catchUpOnceAudible, handleTakeover, handleYield, reportTransferFailed } from './hubHandoff';
import { installRemoteRouting } from './hubRemoteRouting';
import { applyCommand, dropPendingQueueAdds } from './hubCommands';

/**
 * Optional realtime hub client (psysonic-hub). Does nothing unless the user
 * enabled it AND entered a hub URL + token in Settings. The existing Subsonic
 * play-queue sync keeps running untouched; this only adds a push channel.
 *
 * This file holds the connection: it opens the socket, reads what the hub sends and reports
 * this device's state. The rest lives next to it: hubSession (shared state), hubClock,
 * hubQueueSync, hubHandoff, hubRemoteRouting (controller side) and hubCommands (player side).
 */

const PROTOCOL = 1;
const HEARTBEAT_MS = 5_000;
const CATCH_UP_RETRY_MS = 5_000;
/** Oldest playback state a takeover still extrapolates from. */
const MAX_STATE_AGE_MS = 60_000;
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/** What the hub sends us (fields differ per message type). */
interface HubMsg {
  t?: string;
  state?: HubRemoteState | null;
  devices?: HubDevice[];
  rooms?: HubRoom[];
  room?: string | null;
  args?: Record<string, unknown> | null;
  ageMs?: number;
  fresh?: boolean;
  [key: string]: unknown;
}

/** Starts the client; returns a stop function. Safe to call once at app start. */
export function startHubClient(): () => void {
  let uninstallRouting: (() => void) | null = null;

const syncRemoteRouting = () => {
  const { enabled, url, token } = useHubStore.getState();
  const shouldInstall = enabled && !!token.trim() && !!toHubWsUrl(url);

  if (shouldInstall && !uninstallRouting) {
    uninstallRouting = installRemoteRouting();
  } else if (!shouldInstall && uninstallRouting) {
    uninstallRouting();
    uninstallRouting = null;
  }
};

  let ws: WebSocket | null = null;
  let attempt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let gaveUp = false; // auth/protocol failure: don't hammer the hub
  let settingsConnectTimer: ReturnType<typeof setTimeout> | undefined;
  const SETTINGS_CONNECT_DEBOUNCE_MS = 1000;

  const setRuntime = useHubStore.getState().setRuntime;

  const send = (msg: unknown) => {
    if (watching() && (msg as { t?: unknown })?.t !== 'hello') return; // a watcher only says hello
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  hubSession.send = send;
  let following = false;
  function stopFollowing() {
    if (following) localPlayer().pause();
    following = false;
  }
  function follow(state: HubRemoteState) {
    const player = localPlayer();
    const track = trackFromRemoteState(state);
    if (typeof state.volume === 'number' && state.volume !== player.volume) player.setVolume(state.volume);
    if (!track || !state.playing) {
      if (player.isPlaying) player.pause();
      if (track && player.currentTrack?.id === track.id && track.duration > 0 && typeof state.positionSec === 'number'
          && Math.abs(clockNow() - state.positionSec) > 0.35) player.seek(Math.min(1, state.positionSec / track.duration));
      return;
    }
    const position = state.positionSec ?? 0;
    if (player.currentTrack?.id !== track.id) {
      const index = player.queueItems.findIndex(item => item.trackId === track.id);
      player.playTrack(track, undefined, undefined, undefined, index >= 0 ? index : undefined);
      catchUpOnceAudible(track, position);
    } else {
      if (!player.isPlaying) player.resume();
      if (track.duration > 0 && Math.abs(clockNow() - position) > 0.35) {
        player.seek(Math.min(1, position / track.duration));
      }
    }
  }
  const sendState = () => { if (!following) send({ t: 'state', state: snapshot() }); };
  // Remotes show the queue of the playing device. A controller's local queue is only a mirror, so it stays quiet.
  // The last window sent, so a track resolving outside it (or the same data again) sends nothing.
  let lastQueueJson = '';
  const sendQueue = () => {
    if (getHubRemote()) return;
    const p = usePlayerStore.getState();
    const queue = hubQueueWindow(getQueueTracksView(p.queueItems), p.queueIndex);
    const json = JSON.stringify(queue);
    if (json === lastQueueJson) return;
    lastQueueJson = json;
    send({ t: 'queue', queue });
  };
  const answerBrowse = async (rid: unknown, raw: unknown) => {
    const req = readHubBrowseRequest(raw);
    if (!req) {
      send({ t: 'browse-result', rid, error: 'bad_request' });
      return;
    }
    try {
      send({ t: 'browse-result', rid, result: await hubBrowse(req) });
    } catch (e) {
      console.error('[psysonic-hub] browse failed', e);
      send({ t: 'browse-result', rid, error: 'lookup_failed' });
    }
  };
  const answerArt = async (rid: unknown, coverArt: unknown, size: unknown) => {
    const art = await hubArtwork(coverArt, size);
    send({ t: 'art', rid, ...(art ?? {}) });
  };

  // The playing device shares its current cover with the hub (for the web page and REST clients).
  // The hub never talks to your music server, so the image comes from here.
  let coverSentFor = '';
  let lastServer = '';
  const describeServer = async () => {
    const server = await currentServerKeys();
    const serverName = currentServerName();
    return { server, ...(serverName ? { serverName } : {}), ...(activeServerHasPlayHistory() ? { playHistory: true } : {}) };
  };
  const toBase64 = (bytes: Uint8Array) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const sendCover = async () => {
    if (
  !useHubStore.getState().enabled ||
  useHubStore.getState().status !== 'connected' ||
  ws?.readyState !== WebSocket.OPEN
) return;
    const track = usePlayerStore.getState().currentTrack;
    if (!track?.coverArt || track.id === coverSentFor || getHubRemote()) return;
    coverSentFor = track.id;
    try {
      const resp = await fetch(buildCoverArtUrl(track.coverArt, 400));
      if (!resp.ok) return;
      const blob = await resp.blob();
      if (blob.size > 700_000 || !/^image\/(jpeg|png|webp)$/.test(blob.type)) return;
      if (usePlayerStore.getState().currentTrack?.id !== track.id) return; // skipped meanwhile
      send({ t: 'cover', trackId: track.id, mime: blob.type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) });
    } catch { /* no cover is fine */ }
  };

  // Joined (or reconnected): the shared queue and this device's queue must agree before anyone edits.
  // Playing here, this device's queue is the one that counts; mirroring another, take the shared one.
  // Until a load succeeds every queue write stays held; a failed load is tried again.
  let catchUpTimer: ReturnType<typeof setTimeout> | undefined;
  const catchUpQueue = () => {
    clearTimeout(catchUpTimer);
    const hub = useHubStore.getState();
    if (hub.status !== 'connected') return; // still held; the next welcome catches up
    // Go by who the hub says is active, not by its "now playing": right after a handoff the new player is
    // already active while the state still comes from the previous one, so getHubRemote() is briefly null.
    const otherActive = !!otherActiveInRoom(hub);
    if (!otherActive || usePlayerStore.getState().isPlaying) {
      hubSession.queueBehind = false;
      if (usePlayerStore.getState().isPlaying) void pushQueueAndSignal();
      return;
    }
    hubSession.queueBehind = true;
    const startedIn = hubSession.membership;
    void refreshQueueFromServer().then(ok => {
      if (!ok && hubSession.queueBehind && startedIn === hubSession.membership) catchUpTimer = setTimeout(catchUpQueue, CATCH_UP_RETRY_MS);
    });
  };

  const settingsSync = createSettingsSync({
    send,
    isConnected: () => useHubStore.getState().status === 'connected' && ws?.readyState === WebSocket.OPEN,
    isEnabled: () => useHubStore.getState().syncPlaybackSettings,
  });

  const teardown = () => {
    stopFollowing();
    clearTimeout(retryTimer);
    clearInterval(heartbeat);
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      ws.close();
      ws = null;
    }
  };

  const connect = () => {
    teardown();
    const { enabled, url, token, deviceId, deviceName } = useHubStore.getState();
    const wsUrl = toHubWsUrl(url);
    if (stopped || !enabled || !wsUrl || !token) {
      setRuntime({ status: 'off', devices: [], rooms: [], room: null, remoteState: null, remoteQueues: {} });
      return;
    }
    setRuntime({ status: 'connecting' });
    const sock = new WebSocket(wsUrl);
    ws = sock;

    sock.onopen = () => {
      if (watching()) {
        send({ t: 'hello', v: PROTOCOL, token, deviceId: watcherId(deviceId), name: deviceName, kind: 'web' });
        return;
      }
      void describeServer().then(server => {
        if (ws !== sock) return; // replaced meanwhile (hub control switched off, settings changed)
        lastServer = JSON.stringify(server);
        send({ t: 'hello', v: PROTOCOL, token, deviceId, name: deviceName, kind: hubDeviceKind(), groupCapable: true, ...server });
      });
    };

    // Watching: only who is there and what plays matter; commands, queues and settings are not ours.
    const onWatchMessage = (m: HubMsg) => {
      if (m?.t === 'welcome') {
        attempt = 0;
        clearInterval(heartbeat);
        setRuntime({
          status: 'connected',
          devices: m.devices ?? [],
          rooms: m.rooms ?? [],
          room: m.room ?? null,
          serverCheck: m.serverCheck !== false,
          remoteState: m.state ?? null,
          remoteStateAt: Date.now(),
        });
      } else if (m?.t === 'devices') {
        setRuntime({ devices: m.devices ?? [], rooms: m.rooms ?? [] });
      } else if (m?.t === 'state') {
        setRuntime({ remoteState: m.state ?? null, remoteStateAt: Date.now() });
      } else if (m?.t === 'stats-import') {
        void runHistoryImport(m.id, m.source, watcherId(deviceId));
      }
    };

    const onFrame = (m: HubMsg) => {
      if (watching()) return onWatchMessage(m);
      switch (m?.t) {
        case 'welcome':
          attempt = 0;
          setRuntime({
            status: 'connected',
            devices: m.devices ?? [],
            rooms: m.rooms ?? [],
            room: m.room ?? null,
            serverCheck: m.serverCheck !== false,
            remoteQueues: (m.queues ?? {}) as Record<string, HubQueue>,
            remoteState: m.state && m.state.from !== deviceId ? m.state : null,
            remoteStateAt: Date.now(),
          });
          sendState();
          lastQueueJson = ''; // a (re)connected hub has no queue yet
          sendQueue();
          coverSentFor = ''; // nor a cover
          if (usePlayerStore.getState().isPlaying) void sendCover();
          catchUpQueue();
          settingsSync.onWelcome(m.settings, m.syncConfig);
          clearInterval(heartbeat);
          heartbeat = setInterval(() => {
            if (usePlayerStore.getState().isPlaying) sendState();
          }, HEARTBEAT_MS);
          break;
        case 'group-stop':
          stopFollowing();
          break;
        case 'group-promote':
          following = false;
          break;
        case 'devices': {
          const devices: HubDevice[] = m.devices ?? [];
          const queues = useHubStore.getState().remoteQueues;
          const remoteQueues = Object.fromEntries(
            devices.flatMap(device => queues[device.id] ? [[device.id, queues[device.id]]] : []),
          );
          following = !!m.devices?.find(d => d.id === deviceId)?.follower;
          setRuntime({ devices, rooms: m.rooms ?? [], remoteQueues });
          break;
        }
        case 'state': {
          if (following && m.state) follow(m.state);
          setRuntime({ remoteState: m.state ?? null, remoteStateAt: Date.now() });
          // Controller: keep the queue panel highlighting what the active device plays.
          const tid = m.state?.trackId;
          if (tid && getHubRemote()) {
            const ps = usePlayerStore.getState();
            const idx = ps.queueItems.findIndex(r => r.trackId === tid);
            if (idx >= 0) remotePlayback.highlightQueueIndex(idx);
          }
          break;
        }
        case 'queue': {
          const queue = m.queue as HubQueue | undefined;
          if (typeof m.from === 'string' && m.from !== deviceId && Array.isArray(queue?.tracks)) {
            setRuntime({ remoteQueues: { ...useHubStore.getState().remoteQueues, [m.from]: queue } });
          }
          break;
        }
        case 'queue-changed':
          void refreshQueueFromServer(true);
          break;
        case 'settings':
          settingsSync.onSettings(m.category, m.value);
          break;
        case 'sync-config':
          settingsSync.onConfig(m.config);
          break;
        case 'command':
          applyCommand(String(m.action), m.args ?? null);
          break;
        case 'yield':
          void handleYield(String(m.to), send);
          break;
        case 'takeover':
          // Set before anything is awaited: the hub names this device the player right after this
          // message, and that must not save the queue this device had before it loads the handed-over one.
          hubSession.takingOver++;
          void handleTakeover(
            m.state ?? null,
            // Only added to the position of a playing device, which reports every few seconds.
            typeof m.ageMs === 'number' && Number.isFinite(m.ageMs) ? Math.min(MAX_STATE_AGE_MS, Math.max(0, m.ageMs)) : 0,
            m.fresh === true,
            Array.isArray(m.server)
              ? m.server.filter((k): k is string => typeof k === 'string' && k.length <= 128).slice(0, 8)
              : [],
            send,
          ).finally(() => { hubSession.takingOver--; });
          break;
        case 'transfer-failed':
          reportTransferFailed(String(m.reason));
          break;
        case 'browse':
          void answerBrowse(m.rid, m.req);
          break;
        case 'stats-import':
          void runHistoryImport(m.id, m.source, deviceId);
          break;
        case 'art-request':
          void answerArt(m.rid, m.coverArt, m.size);
          break;
      }
    };

    sock.onmessage = ev => {
      const frame = readHubFrame(ev.data);
      if (!frame) {
        if (typeof ev.data === 'string' && ev.data.length > MAX_HUB_FRAME_CHARS) {
          console.error('[psysonic-hub] dropped an oversized message', ev.data.length);
        }
        return;
      }
      // Device lists and playback states are rendered by the player bar, so they are reduced to
      // their documented shape before they reach the store (see hubMessages.ts).
      const m: HubMsg = {
        ...frame,
        t: frame.t as string,
        state: readHubRemoteState(frame.state),
        devices: 'devices' in frame ? readHubDevices(frame.devices) : undefined,
        rooms: 'rooms' in frame ? readHubRooms(frame.rooms) : undefined,
        room: 'room' in frame ? readHubRoomId(frame.room) : undefined,
        args: typeof frame.args === 'object' && frame.args !== null && !Array.isArray(frame.args)
          ? frame.args as Record<string, unknown>
          : null,
      };
      // One message this client cannot handle must not end the handling of every later one.
      try {
        onFrame(m);
      } catch (e) {
        console.error('[psysonic-hub] dropped a message', e);
      }
    };

    sock.onclose = ev => {
      if (stopped || ws !== sock) return;
      stopFollowing();
      clearInterval(heartbeat);
      if (ev.code === 4005) { gaveUp = true; setRuntime({ status: 'unauthorized', devices: [], rooms: [], room: null }); return; }
      if (ev.code === 4004) { gaveUp = true; setRuntime({ status: 'incompatible', devices: [], rooms: [], room: null }); return; }
      setRuntime({ status: 'error', devices: [], rooms: [], room: null });
      // 4011 = this address is locked out, 4010 = too many connections: asking again right away
      // only gets refused again, so wait a full minute.
      const refused = ev.code === 4011 || ev.code === 4010;
      const delay = refused ? 60_000 : BACKOFF_MS[Math.min(attempt++, BACKOFF_MS.length - 1)];
      retryTimer = setTimeout(connect, delay);
    };
    sock.onerror = () => { /* onclose handles retry */ };
  };

  // Reconnect when connection settings change, but don't attempt a connection
  // for every keystroke while the user is typing.
  const unsubSettings = useHubStore.subscribe((s, prev) => {
    if (s.syncPlaybackSettings !== prev.syncPlaybackSettings) {
      settingsSync.refresh();
   }

   if (s.enabled !== prev.enabled || s.joined !== prev.joined) {
     hubSession.membership++;
     clearTimeout(catchUpTimer);
     // Back from playing on its own: hold queue writes until the welcome lines the queue up.
     hubSession.queueBehind = s.enabled && s.joined && !prev.joined;
     clearTimeout(settingsConnectTimer);
      settingsConnectTimer = undefined;
      gaveUp = false;
     attempt = 0;
      connect();
      return;
   }

    if (
      s.url !== prev.url ||
      s.token !== prev.token ||
      s.deviceName !== prev.deviceName
    ) {
      clearTimeout(settingsConnectTimer);
      settingsConnectTimer = setTimeout(() => {
       settingsConnectTimer = undefined;
        gaveUp = false;
        attempt = 0;
        connect();
      }, SETTINGS_CONNECT_DEBOUNCE_MS);
    }
  });

  // Push state on meaningful changes only (not on every progress tick).
  let lastKey = '';
  let wasPlaying = usePlayerStore.getState().isPlaying;
  let lastTrackId = usePlayerStore.getState().currentTrack?.id;
  let seekTimer: ReturnType<typeof setTimeout> | undefined;
  let queueTimer: ReturnType<typeof setTimeout> | undefined;
  let queueWindowTimer: ReturnType<typeof setTimeout> | undefined;
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleQueue = () => {
    if (gaveUp) return;
    clearTimeout(queueWindowTimer);
    queueWindowTimer = setTimeout(sendQueue, 300);
  };
  const unsubPlayer = usePlayerStore.subscribe((s, prev) => {
    // Keep our clock exact across pause/resume and track changes.
    if (s.isPlaying !== wasPlaying) {
      clockPlayingChanged(s.isPlaying);
      wasPlaying = s.isPlaying;
    }
    if (s.currentTrack?.id !== lastTrackId) {
      lastTrackId = s.currentTrack?.id;
      setClock(s.currentTime, s.isPlaying);
    }

    const key = `${s.currentTrack?.id ?? ''}|${s.isPlaying}|${s.volume}|${s.shuffleMode}|${s.repeatMode}`;
    if (key !== lastKey) {
      lastKey = key;
      if (!gaveUp) sendState();
    }

    // The playing device shares its cover art with the hub.
    if (s.isPlaying && s.currentTrack?.id && s.currentTrack.id !== coverSentFor && !gaveUp) void sendCover();

    // Remotes see the queue window; a new current track moves it too. Starting to play counts as
    // well: a device that was idle may never have sent its queue, and it is the one remotes show now.
    if (s.queueItems !== prev.queueItems || s.queueIndex !== prev.queueIndex || (s.isPlaying && !prev.isPlaying)) {
      scheduleQueue();
    }

    // A real queue edit (not one we applied from the server): push + signal the others.
    if (s.queueItems !== prev.queueItems && !isAppliedQueue(s.queueItems) && !hubSession.forceLocal) {
      noteQueueEdit(prev.queueItems.length, s.queueItems.length);
      clearTimeout(queueTimer);
      queueTimer = setTimeout(() => { void pushQueueAndSignal(); }, 400);
    }
  });
  // Real engine ticks keep the clock honest (ignoring our own writes).
  const unsubProgress = subscribePlaybackProgress(next => {
    if (isEmittingMine() || (!following && getHubRemote())) return;
    const playing = usePlayerStore.getState().isPlaying;
    const tick = takeEngineTick(next.currentTime, playing);
    if (!tick) return; // stale pre-seek tick
    // Audio really started (after a resume, seek or handoff, which can take a second or two to load).
    // Until now other devices extrapolated from a position that was not advancing yet, so tell them the
    // true position, otherwise their bar runs ahead and snaps back at the next heartbeat.
    if (!tick.wasLive && playing && !gaveUp) {
      clearTimeout(liveTimer);
      liveTimer = setTimeout(sendState, 60);
    }
  });
  // Seeks announce themselves (exact target), so no guessing from position jumps.
  const unsubSeek = remotePlayback.onSeek(sec => {
    setClock(sec);
    guardTicks(800);
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => { if (!gaveUp) sendState(); }, 120); // debounce drags
  });

  // While another device played, this one stayed quiet about its queue (it only mirrored). Once it is
  // no longer mirroring (it took over, or the other device stopped), its own queue is the real one again.
  // A restored queue starts with placeholders for tracks not looked up yet; resend once they resolve.
  const unsubResolver = remotePlayback.onTracksResolved(scheduleQueue);

  let wasMirroring = !!getHubRemote();
  // A device that started playing while another was the player could not save its queue until the
  // hub named it the player. Save it once that happens (a takeover loads the queue instead).
  let ownerElsewhere = anotherDevicePlays();
  const unsubRemote = useHubStore.subscribe(() => {
    const mirroring = !!getHubRemote();
    if (wasMirroring && !mirroring) scheduleQueue();
    wasMirroring = mirroring;
    const elsewhere = anotherDevicePlays();
    if (ownerElsewhere && !elsewhere && !hubSession.forceLocal && !hubSession.takingOver && usePlayerStore.getState().isPlaying) {
      void pushQueueAndSignal();
    }
    ownerElsewhere = elsewhere;
  });

  // The user switched music server / account, or renamed the server, or its version became known: tell the hub.
  let serverTimer: ReturnType<typeof setTimeout> | undefined;
  const unsubServer = useAuthStore.subscribe((s, prev) => {
    if (s.activeServerId === prev.activeServerId && s.servers === prev.servers
      && s.subsonicServerIdentityByServer === prev.subsonicServerIdentityByServer) return;
    clearTimeout(serverTimer);
    serverTimer = setTimeout(() => {
      void describeServer().then(server => {
        const json = JSON.stringify(server);
        if (json === lastServer) return;
        lastServer = json;
        send({ t: 'server', ...server });
      });
    }, 300);
  });

  const removeQueueGate = remotePlayback.holdQueueSaves(queueWritesAllowed);
  // Under hub control a background pull still picks up queues saved outside the hub, but it must not
  // load the engine: a load that lands during a takeover replaces the engine mid-handoff (it once
  // moved on to the next track). The takeover loads the engine itself.
  const removeIdlePullGate = remotePlayback.holdIdlePullEngineLoads(() => {
    const { enabled, joined, status } = useHubStore.getState();
    return !(enabled && joined && status === 'connected');
  });

  syncRemoteRouting();

  connect();

  return () => {
    stopped = true;
    hubSession.send = null;
    dropPendingQueueAdds();
    removeQueueGate();
    removeIdlePullGate();
    clearTimeout(catchUpTimer);
    hubSession.queueBehind = false;
    uninstallRouting?.();
    uninstallRouting = null;
    unsubSettings();
    unsubPlayer();
    unsubSeek();
    unsubProgress();
    settingsSync.dispose();
    unsubServer();
    unsubRemote();
    unsubResolver();
    clearTimeout(serverTimer);
    clearTimeout(seekTimer);
    clearTimeout(queueTimer);
    clearTimeout(queueWindowTimer);
    clearTimeout(liveTimer);
    clearTimeout(settingsConnectTimer);
    teardown();
  };
}
