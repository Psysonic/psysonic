import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import { resetAllStores } from '@/test/helpers/storeReset';

const names = vi.hoisted(() => ({ current: 'Server A' as string | undefined }));
vi.mock('./hubServerKeys', () => ({
  currentServerKeys: () => Promise.resolve(['key']),
  currentServerName: () => names.current,
}));

import { startHubClient } from './hubClient';
import { anotherDevicePlays } from './hubSession';
import { useHubStore } from './hubStore';
import { getHubRemote } from './useHubRemote';

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

// The test value of docs/PROTOCOL.md, "Rooms" (Psysonic/psysonic-hub): PC and TV share server A,
// the phone uses another server.
const A = 'r-5a80d5bd7179';
const B = 'r-0d955ec0cd18';
const pc = { id: 'desk-me', name: 'PC', kind: 'desktop', active: false, room: A };
const tv = { id: 'tv', name: 'TV', kind: 'tv', active: false, room: A };
const phone = { id: 'phone', name: 'Phone', kind: 'phone', active: true, room: B };
const rooms = [{ id: A, name: 'Server A', active: null }, { id: B, active: 'phone' }];
const flush = () => new Promise(r => setTimeout(r, 0));

describe('hub client and rooms', () => {
  let stop: () => void;

  beforeEach(() => {
    resetAllStores();
    names.current = 'Server A';
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    useHubStore.setState({ enabled: true, url: 'http://hub.local:5533', token: 'tok', deviceId: 'desk-me', joined: true });
    stop = startHubClient();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says hello with the name the user gave the server', async () => {
    const ws = FakeSocket.all[0];
    ws.open();
    await flush();
    expect(ws.sent[0]).toMatchObject({ t: 'hello', server: ['key'], serverName: 'Server A' });
  });

  it('sends no server name when the server has none of its own', async () => {
    names.current = undefined;
    const ws = FakeSocket.all[0];
    ws.open();
    await flush();
    expect(ws.sent[0]).toMatchObject({ t: 'hello' });
    expect(ws.sent[0]).not.toHaveProperty('serverName');
  });

  it('tells the hub when the server is renamed', async () => {
    const ws = FakeSocket.all[0];
    ws.open();
    await flush();
    vi.useFakeTimers();
    names.current = 'Home';
    useAuthStore.setState({ servers: [...useAuthStore.getState().servers] });
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.sent[ws.sent.length - 1]).toEqual({ t: 'server', server: ['key'], serverName: 'Home' });
  });

  it('keeps the rooms and takes only a player of its own room for the player', async () => {
    const ws = FakeSocket.all[0];
    ws.open();
    await flush();
    ws.receive({ t: 'welcome', room: A, rooms, devices: [pc, tv, phone], state: { from: 'phone', title: 'Song', playing: true } });

    const hub = useHubStore.getState();
    expect(hub.room).toBe(A);
    expect(hub.rooms).toEqual(rooms);
    expect(hub.devices.map(d => d.room)).toEqual([A, A, B]);
    // The phone plays from another server: this PC is not its remote and keeps its own queue.
    expect(anotherDevicePlays()).toBe(false);
    expect(getHubRemote()).toBeNull();

    ws.receive({ t: 'devices', rooms: [{ id: A, name: 'Server A', active: 'tv' }, rooms[1]], devices: [pc, { ...tv, active: true }, phone] });
    expect(anotherDevicePlays()).toBe(true);
  });
});
