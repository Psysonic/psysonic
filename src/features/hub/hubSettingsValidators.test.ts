import { describe, expect, it } from 'vitest';

import { HUB_SETTINGS_CATEGORIES } from './hubSettingsStores';
import {
  HUB_SETTING_PARSERS,
  REJECT,
  asSettingsObject,
  parseHubBinding,
  parseHubSetting,
} from './hubSettingsValidators';

/** Every setting name the categories read from their stores (appearance is nested one level). */
function syncedKeys(): string[] {
  const keys: string[] = [];
  for (const cat of HUB_SETTINGS_CATEGORIES) {
    if (cat.id === 'keybindings') continue;
    const value = cat.read();
    if (cat.id === 'appearance') {
      for (const part of Object.values(value)) keys.push(...Object.keys(part as object));
    } else {
      keys.push(...Object.keys(value));
    }
  }
  return keys;
}

describe('hub setting parsers', () => {
  it('has a parser for every synced setting, and the value the app holds passes it', () => {
    const keys = syncedKeys();
    expect(keys.length).toBeGreaterThan(40);

    for (const cat of HUB_SETTINGS_CATEGORIES) {
      if (cat.id === 'keybindings') continue;
      const value = cat.read();
      const flat = cat.id === 'appearance'
        ? Object.assign({}, ...Object.values(value) as object[]) as Record<string, unknown>
        : value;
      for (const [key, current] of Object.entries(flat)) {
        expect(key in HUB_SETTING_PARSERS, `no parser for ${key}`).toBe(true);
        expect(parseHubSetting(key, current), `own value of ${key} rejected`).toEqual(current);
      }
    }
  });

  it('rejects a key without a parser, including inherited names', () => {
    expect(parseHubSetting('servers', [])).toBe(REJECT);
    expect(parseHubSetting('constructor', {})).toBe(REJECT);
    expect(parseHubSetting('__proto__', {})).toBe(REJECT);
  });

  it('keeps numbers inside the range the settings offer', () => {
    expect(parseHubSetting('crossfadeSecs', 4.5)).toBe(4.5);
    expect(parseHubSetting('crossfadeSecs', 9999)).toBe(REJECT);
    expect(parseHubSetting('crossfadeSecs', -1)).toBe(REJECT);
    expect(parseHubSetting('crossfadeSecs', Number.NaN)).toBe(REJECT);
    expect(parseHubSetting('pauseResumeFadeSecs', 60)).toBe(REJECT);
    expect(parseHubSetting('autodjOverlapCapSec', 1000)).toBe(REJECT);
    expect(parseHubSetting('replayGainPreGainDb', 40)).toBe(REJECT);
    expect(parseHubSetting('replayGainFallbackDb', 3)).toBe(REJECT);
    expect(parseHubSetting('preGain', 20)).toBe(REJECT);
    expect(parseHubSetting('loudnessTargetLufs', -13)).toBe(REJECT);
    expect(parseHubSetting('fullscreenAutoOpenMinutes', 7)).toBe(REJECT);
  });

  it('accepts only known choices for enum settings', () => {
    expect(parseHubSetting('seekbarStyle', 'neon')).toBe('neon');
    expect(parseHubSetting('seekbarStyle', 'finewave')).toBe('finewave');
    expect(parseHubSetting('seekbarStyle', 'made-up')).toBe(REJECT);
    expect(parseHubSetting('seekbarStyle', 'pseudowave')).toBe('linedot');
    expect(parseHubSetting('seekbarStyle', 'pulsewave')).toBe('fullwave');
    expect(parseHubSetting('normalizationEngine', 'loud')).toBe(REJECT);
    expect(parseHubSetting('autodjOverlapCapMode', 'constructor')).toBe(REJECT);
    expect(parseHubSetting('gaplessEnabled', 'yes')).toBe(REJECT);
    expect(parseHubSetting('timeDayStart', '25:00')).toBe(REJECT);
    expect(parseHubSetting('timeDayStart', '07:30')).toBe('07:30');
  });

  it('accepts a well-formed lyrics source list and nothing else', () => {
    const good = [{ id: 'lrclib', enabled: true }, { id: 'server', enabled: false }, { id: 'netease', enabled: true }];
    expect(parseHubSetting('lyricsSources', good)).toEqual(good);

    // A list from before a source was added is shorter and still valid.
    expect(parseHubSetting('lyricsSources', good.slice(0, 2))).toEqual(good.slice(0, 2));

    expect(parseHubSetting('lyricsSources', [null])).toBe(REJECT);
    expect(parseHubSetting('lyricsSources', 'server')).toBe(REJECT);
    expect(parseHubSetting('lyricsSources', [...good, { id: 'server', enabled: true }])).toBe(REJECT);
    expect(parseHubSetting('lyricsSources', [good[0], good[0], good[2]])).toBe(REJECT);
    expect(parseHubSetting('lyricsSources', [{ id: 'evil', enabled: true }, good[1], good[2]])).toBe(REJECT);
    expect(parseHubSetting('lyricsSources', [{ id: 'lrclib', enabled: 'yes' }, good[1], good[2]])).toBe(REJECT);
  });

  it('drops extra fields from lyrics sources and custom presets', () => {
    const sources = [
      { id: 'server', enabled: true, extra: '<img>' },
      { id: 'lrclib', enabled: true },
      { id: 'netease', enabled: false },
    ];
    expect(parseHubSetting('lyricsSources', sources)).toEqual([
      { id: 'server', enabled: true },
      { id: 'lrclib', enabled: true },
      { id: 'netease', enabled: false },
    ]);

    const gains = [0, 1, 2, 3, 4, 5, 6, -6, -3, 0];
    expect(parseHubSetting('customPresets', [{ name: 'Mine', gains, builtin: true, junk: 1 }]))
      .toEqual([{ name: 'Mine', gains, builtin: false }]);
  });

  it('accepts equalizer gains only as ten values in range', () => {
    const gains = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(parseHubSetting('gains', gains)).toEqual(gains);
    expect(parseHubSetting('gains', ['x'])).toBe(REJECT);
    expect(parseHubSetting('gains', gains.slice(1))).toBe(REJECT);
    expect(parseHubSetting('gains', [...gains.slice(1), 40])).toBe(REJECT);
    expect(parseHubSetting('customPresets', [null])).toBe(REJECT);
    expect(parseHubSetting('customPresets', [{ name: '', gains }])).toBe(REJECT);
    expect(parseHubSetting('customPresets', [{ name: 'x'.repeat(5000), gains }])).toBe(REJECT);
    // The app sets no limit on preset names, so a long one a user typed still syncs.
    expect(parseHubSetting('customPresets', [{ name: 'x'.repeat(300), gains }])).not.toBe(REJECT);
    expect(parseHubSetting('activePreset', 'x'.repeat(300))).not.toBe(REJECT);
    expect(parseHubSetting('activePreset', null)).toBeNull();
    expect(parseHubSetting('activePreset', 42)).toBe(REJECT);
  });

  it('accepts a key binding only as a short string or null', () => {
    expect(parseHubBinding('ctrl+shift+KeyJ')).toBe('ctrl+shift+KeyJ');
    expect(parseHubBinding(null)).toBeNull();
    expect(parseHubBinding(5)).toBe(REJECT);
    expect(parseHubBinding({})).toBe(REJECT);
    expect(parseHubBinding('k'.repeat(1000))).toBe(REJECT);
  });

  it('treats only plain objects as a settings payload', () => {
    expect(asSettingsObject({ a: 1 })).toEqual({ a: 1 });
    expect(asSettingsObject('text')).toBeNull();
    expect(asSettingsObject(7)).toBeNull();
    expect(asSettingsObject(null)).toBeNull();
    expect(asSettingsObject([1])).toBeNull();
  });
});
