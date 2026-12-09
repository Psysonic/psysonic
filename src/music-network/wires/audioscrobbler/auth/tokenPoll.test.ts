import { invoke } from '@tauri-apps/api/core';
import { expect, it, vi } from 'vitest';
import { audioscrobblerWire } from '../AudioscrobblerWire';
import { sonospherePreset } from '../presets/sonosphere';

it('connects Sonosphere through the shared signed browser authorization flow', async () => {
  vi.useFakeTimers();
  try {
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockResolvedValueOnce({ token: 'request-token' });
    invokeMock.mockResolvedValueOnce({ session: { key: 'session-key', name: 'listener' } });
    const openExternal = vi.fn().mockResolvedValue(undefined);
    const { manifest } = sonospherePreset;
    const connection = audioscrobblerWire.connect({
      presetId: manifest.presetId,
      wireId: manifest.wireId,
      authStrategy: manifest.authStrategy,
      baseUrl: manifest.endpoints?.apiBase ?? '',
      authBase: manifest.endpoints?.authBase ?? '',
      apiKey: 'key',
      apiSecret: 'secret',
      fields: {},
      openExternal,
    });

    await vi.advanceTimersByTimeAsync(2000);
    await expect(connection).resolves.toEqual({ sessionKey: 'session-key', username: 'listener' });
    expect(openExternal).toHaveBeenCalledWith(
      'https://sonosphere.fm/api/auth?api_key=key&token=request-token',
    );
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'audioscrobbler_request', {
      baseUrl: 'https://sonosphere.fm/2.0/',
      params: [['method', 'auth.getToken']],
      sign: true,
      get: true,
      apiKey: 'key',
      apiSecret: 'secret',
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'audioscrobbler_request', {
      baseUrl: 'https://sonosphere.fm/2.0/',
      params: [['method', 'auth.getSession'], ['token', 'request-token']],
      sign: true,
      get: false,
      apiKey: 'key',
      apiSecret: 'secret',
    });
  } finally {
    vi.useRealTimers();
  }
});
