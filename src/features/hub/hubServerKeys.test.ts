import { beforeEach, describe, expect, it, vi } from 'vitest';

const active = vi.hoisted(() => ({ server: null as null | { url: string; alternateUrl?: string; username?: string } }));

vi.mock('@/store/authStore', () => ({
  useAuthStore: { getState: () => ({ getActiveServer: () => active.server }) },
}));

import { useHubStore } from './hubStore';
import { currentServerKeys, serverKey } from './hubServerKeys';

describe('currentServerKeys', () => {
  beforeEach(() => {
    active.server = null;
    useHubStore.setState({ token: 'test-token' });
  });

  // Test vector of the hub protocol (Psysonic/psysonic-hub, docs/PROTOCOL.md, "Server keys"):
  // every device of one hub must compute exactly this key.
  it('matches the test vector of the hub protocol', async () => {
    useHubStore.setState({ token: '0123456789abcdef0123456789abcdef0123456789abcdef' });
    active.server = { url: 'https://Music.Example.com:4533/navidrome/', username: ' Alice ' };
    expect(await currentServerKeys()).toEqual(['aeb898a40daab0329dcebcc2a3d0fbb27614e59b05750dc805232be20a5ae3d7']);
  });

  it('salts the key with the hub token', async () => {
    const a = await serverKey('https://music.example.test', 'listener', 'token-a');
    const b = await serverKey('https://music.example.test', 'listener', 'token-b');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).not.toEqual(a);
    expect(await serverKey('https://music.example.test', 'listener', ' token-a ')).toEqual(a);
  });

  it('returns nothing without an active server', async () => {
    expect(await currentServerKeys()).toEqual([]);
  });

  it('gives the same key whatever the case of the user name', async () => {
    active.server = { url: 'https://music.example.test', username: 'Listener' };
    const upper = await currentServerKeys();
    active.server = { url: 'https://music.example.test', username: ' listener ' };
    const lower = await currentServerKeys();
    expect(upper).toHaveLength(1);
    expect(lower).toEqual(upper);
  });

  it('still tells different accounts apart', async () => {
    active.server = { url: 'https://music.example.test', username: 'listener' };
    const a = await currentServerKeys();
    active.server = { url: 'https://music.example.test', username: 'guest' };
    expect(await currentServerKeys()).not.toEqual(a);
  });

  it('hashes the alternate address too', async () => {
    active.server = { url: 'https://music.example.test', alternateUrl: 'http://192.0.2.10:4533/', username: 'listener' };
    const keys = await currentServerKeys();
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toEqual(keys[1]);
  });
});
