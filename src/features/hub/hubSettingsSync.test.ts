import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/store/authStore';
import { resetAllStores } from '@/test/helpers/storeReset';
import { createSettingsSync, type SettingsSync } from './hubSettingsSync';

describe('hub settings sync and what the hub sends', () => {
  let sync: SettingsSync;
  let sent: Array<Record<string, unknown>>;

  beforeEach(() => {
    vi.useFakeTimers();
    resetAllStores();
    sent = [];
    sync = createSettingsSync({
      send: m => sent.push(m as Record<string, unknown>),
      isConnected: () => true,
      isEnabled: () => true,
    });
  });
  afterEach(() => {
    sync.dispose();
    vi.useRealTimers();
  });

  it('adopts a value for a category the hub has switched on', () => {
    const next = !useAuthStore.getState().lyricsStaticOnly;
    sync.onWelcome({}, { lyrics: true });
    sync.onSettings('lyrics', { lyricsStaticOnly: next });

    expect(useAuthStore.getState().lyricsStaticOnly).toBe(next);
  });

  it('leaves a category alone unless the hub switched it on with a plain true', () => {
    const before = useAuthStore.getState().lyricsStaticOnly;

    for (const config of [{ lyrics: 'yes' }, { lyrics: 1 }, 'all', null, ['lyrics'], { lyrics: {} }]) {
      sync.onWelcome({ lyrics: { lyricsStaticOnly: !before } }, config);
      sync.onSettings('lyrics', { lyricsStaticOnly: !before });
      expect(useAuthStore.getState().lyricsStaticOnly).toBe(before);
    }
  });

  it('ignores payloads that are not objects and categories it does not know', () => {
    const before = JSON.stringify(useAuthStore.getState());
    sync.onWelcome('settings', { lyrics: true, playback: true });
    sync.onWelcome({ lyrics: 'text', playback: [1, 2] }, { lyrics: true, playback: true });

    expect(() => {
      sync.onSettings('lyrics', 'text');
      sync.onSettings('lyrics', null);
      sync.onSettings('lyrics', [1]);
      sync.onSettings(42, {});
      sync.onSettings('servers', { url: 'https://evil.example' });
      sync.onSettings('__proto__', { polluted: true });
      sync.onSettings('constructor', { polluted: true });
      sync.onConfig({ __proto__: true, constructor: true });
    }).not.toThrow();

    expect(JSON.stringify(useAuthStore.getState())).toBe(before);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('offers its own values for a switched-on category the hub holds nothing for', () => {
    sync.onWelcome({}, { lyrics: true });

    expect(sent).toEqual([expect.objectContaining({ t: 'settings', category: 'lyrics', init: true })]);
  });
});
