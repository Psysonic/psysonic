// Earlog serves the ListenBrainz API at the root of the site, Koito under
// /apis/listenbrainz. Both ride the same wire, so these tests pin the address
// each one is called at, from connect through to the submitted listen.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { MusicNetworkState } from '../../../core/accounts';
import type { PresetId, ScrobbleEvent } from '../../../core/types';
import { registerBuiltinWires } from '../../../registry/registerBuiltinWires';
import { MusicNetworkRuntime } from '../../../runtime/MusicNetworkRuntime';
import type { MusicNetworkStore } from '../../../runtime/store';

const invokeMock = vi.mocked(invoke);

const EVENT: ScrobbleEvent = {
  title: 'Title',
  artist: 'Band',
  album: 'Album',
  duration: 200,
  timestamp: 1_700_000_000_000,
};

function createRuntime(): MusicNetworkRuntime {
  let state: MusicNetworkState = {
    scrobblingMasterEnabled: true,
    enrichmentPrimaryId: null,
    accounts: [],
    scrobbleQueue: [],
  };
  const store: MusicNetworkStore = {
    getState: () => state,
    setAccounts: accounts => { state = { ...state, accounts }; },
    setEnrichmentPrimaryId: enrichmentPrimaryId => { state = { ...state, enrichmentPrimaryId }; },
    setScrobbleQueue: scrobbleQueue => { state = { ...state, scrobbleQueue }; },
  };
  return new MusicNetworkRuntime(store, { openExternal: async () => {}, newId: () => 'account-1' });
}

/** Every request the wire made, as the full URL it resolves to. */
function requests() {
  return invokeMock.mock.calls.map(([command, args]) => {
    const { baseUrl, path, authToken, jsonBody } = args as {
      baseUrl: string;
      path: string;
      authToken: string;
      jsonBody: { listen_type: string } | null;
    };
    return { command, url: `${baseUrl}${path}`, authToken, listenType: jsonBody?.listen_type };
  });
}

async function connectAndPlay(presetId: PresetId, baseUrl: string) {
  const runtime = createRuntime();
  await runtime.connect(presetId, { fields: { baseUrl, token: 'test-token' } });
  await runtime.dispatchNowPlaying(EVENT);
  await runtime.dispatchScrobble(EVENT);
  return requests();
}

beforeEach(() => {
  registerBuiltinWires();
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ valid: true });
});

describe('Earlog preset', () => {
  it('checks the token, then sends now playing and the scrobble to /1/ on the entered address', async () => {
    const sent = await connectAndPlay('earlog', 'https://earlog.example.com/');
    const request = { command: 'listenbrainz_request', authToken: 'test-token' };
    expect(sent).toEqual([
      { ...request, url: 'https://earlog.example.com/1/validate-token', listenType: undefined },
      { ...request, url: 'https://earlog.example.com/1/submit-listens', listenType: 'playing_now' },
      { ...request, url: 'https://earlog.example.com/1/submit-listens', listenType: 'single' },
    ]);
  });

  it('reports a wrong token on connect, which Earlog answers with 200 and valid: false', async () => {
    invokeMock.mockResolvedValue({ code: 200, message: 'Token invalid.', valid: false });
    const account = await createRuntime().connect('earlog', {
      fields: { baseUrl: 'https://earlog.example.com', token: 'wrong' },
    });
    expect(account.capabilities.scrobble).toEqual({ status: 'error', message: 'Token invalid' });
  });

  it('asks for a reconnect when a scrobble is refused with 401', async () => {
    const runtime = createRuntime();
    await runtime.connect('earlog', {
      fields: { baseUrl: 'https://earlog.example.com', token: 'revoked' },
    });
    invokeMock.mockRejectedValue('ListenBrainz 401 Invalid authorization token.');
    await runtime.dispatchScrobble(EVENT);
    expect(runtime.getAccount('account-1')?.sessionError).toBe(true);
  });
});

describe('Koito preset', () => {
  it('keeps using the /apis/listenbrainz path', async () => {
    const sent = await connectAndPlay('koito', 'https://koito.example.com');
    expect(sent.map(r => r.url)).toEqual([
      'https://koito.example.com/apis/listenbrainz/1/validate-token',
      'https://koito.example.com/apis/listenbrainz/1/submit-listens',
      'https://koito.example.com/apis/listenbrainz/1/submit-listens',
    ]);
  });
});
