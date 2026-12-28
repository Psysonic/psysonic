// The generic ListenBrainz entry takes whatever address a service documents, so
// these tests pin the URL it is called at and the name the account gets.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { MusicNetworkState, PersistedAccount } from '../../../core/accounts';
import { registerBuiltinWires } from '../../../registry/registerBuiltinWires';
import { sanitizeAccounts } from '../../../runtime/accountPersistence';
import { MusicNetworkRuntime } from '../../../runtime/MusicNetworkRuntime';

const invokeMock = vi.mocked(invoke);

function createRuntime(accounts: PersistedAccount[] = []) {
  let state: MusicNetworkState = {
    scrobblingMasterEnabled: true,
    enrichmentPrimaryId: null,
    accounts,
    scrobbleQueue: [],
  };
  return new MusicNetworkRuntime({
    getState: () => state,
    setAccounts: next => { state = { ...state, accounts: next }; },
    setEnrichmentPrimaryId: enrichmentPrimaryId => { state = { ...state, enrichmentPrimaryId }; },
    setScrobbleQueue: scrobbleQueue => { state = { ...state, scrobbleQueue }; },
  }, { openExternal: async () => {}, newId: () => 'new-account' });
}

const connect = (baseUrl: string) =>
  createRuntime().connect('custom_listenbrainz', { fields: { baseUrl, token: 'test-token' } });

beforeEach(() => {
  registerBuiltinWires();
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ valid: true });
});

describe('generic ListenBrainz preset', () => {
  it.each([
    ['https://music.example.com', 'https://music.example.com'],
    ['https://music.example.com/1/', 'https://music.example.com'],
    ['https://music.example.com/apis/listenbrainz', 'https://music.example.com/apis/listenbrainz'],
    ['https://music.example.com/apis/listenbrainz/1', 'https://music.example.com/apis/listenbrainz'],
    ['https://music.example.com/apis/listenbrainz/1/submit-listens', 'https://music.example.com/apis/listenbrainz'],
    ['https://music.example.com/v1', 'https://music.example.com/v1'],
  ])('calls %s at the right path', async (entered, base) => {
    const account = await connect(entered);
    expect(account.baseUrl).toBe(base);
    expect(invokeMock.mock.calls[0]).toEqual([
      'listenbrainz_request',
      expect.objectContaining({ baseUrl: base, path: '/1/validate-token' }),
    ]);
  });

  it('names the account after the host, with the port when there is one', async () => {
    expect((await connect('https://music.example.com/apis/listenbrainz')).label).toBe('music.example.com');
    expect((await connect('http://music.example.com:4110')).label).toBe('music.example.com:4110');
  });

  it('falls back to the preset name when the address has no readable host', async () => {
    expect((await connect('music')).label).toBe('ListenBrainz server');
  });
});

describe('accounts connected earlier', () => {
  it('keeps all three Maloja modes and their addresses as they were saved', () => {
    const saved = ([
      ['maloja_native', 'maloja_native', 'Maloja', ''],
      ['maloja_compat', 'audioscrobbler_v2', 'Maloja (Audioscrobbler API)', '/apis/audioscrobbler'],
      ['maloja_listenbrainz', 'listenbrainz', 'Maloja (ListenBrainz API)', '/apis/listenbrainz'],
    ] as const).map(([presetId, wireId, label, path]): PersistedAccount => ({
      id: presetId, presetId, wireId, label,
      baseUrl: `https://maloja.example.com${path}`,
      scrobbleEnabled: true, sessionKey: 'key', username: '', apiKey: '', apiSecret: '',
      sessionError: false, capabilities: {},
    }));
    const listed = createRuntime(sanitizeAccounts(saved)).listAccounts();
    expect(listed.map(({ roles: _roles, ...account }) => account)).toEqual(saved);
  });
});
