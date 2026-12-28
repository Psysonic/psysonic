// Playtrail serves the ListenBrainz API under /apis/listenbrainz. These tests
// pin the addresses it is called at, from connect through to the submitted
// listen, and how its two answers to a wrong key are reported.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { MusicNetworkState } from '../../../core/accounts';
import type { ScrobbleEvent } from '../../../core/types';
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

function connect(runtime: MusicNetworkRuntime, baseUrl = 'https://playtrail.example.com') {
  return runtime.connect('playtrail', { fields: { baseUrl, token: 'test-key' } });
}

beforeEach(() => {
  registerBuiltinWires();
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ valid: true });
});

describe('Playtrail preset', () => {
  it('checks the key, then sends now playing and the scrobble below /apis/listenbrainz', async () => {
    const runtime = createRuntime();
    await connect(runtime, 'https://playtrail.example.com/');
    await runtime.dispatchNowPlaying(EVENT);
    await runtime.dispatchScrobble(EVENT);

    const request = { baseUrl: 'https://playtrail.example.com/apis/listenbrainz', authToken: 'test-key' };
    const submitted = (listenType: string) => expect.objectContaining({ listen_type: listenType });
    expect(invokeMock.mock.calls).toEqual([
      ['listenbrainz_request', { ...request, path: '/1/validate-token', jsonBody: null }],
      ['listenbrainz_request', { ...request, path: '/1/submit-listens', jsonBody: submitted('playing_now') }],
      ['listenbrainz_request', { ...request, path: '/1/submit-listens', jsonBody: submitted('single') }],
    ]);
  });

  it('reports a wrong key on connect, which Playtrail answers with 200 and valid: false', async () => {
    invokeMock.mockResolvedValue({ code: 401, message: 'Invalid authorization token.', valid: false });
    const account = await connect(createRuntime());
    expect(account.capabilities.scrobble).toEqual({ status: 'error', message: 'Token invalid' });
  });

  it('asks for a reconnect when a scrobble is refused with 401', async () => {
    const runtime = createRuntime();
    await connect(runtime);
    invokeMock.mockRejectedValue('ListenBrainz 401 Invalid authorization token.');
    await runtime.dispatchScrobble(EVENT);
    expect(runtime.getAccount('account-1')?.sessionError).toBe(true);
  });
});
