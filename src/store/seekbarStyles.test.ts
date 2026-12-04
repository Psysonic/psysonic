import { describe, expect, it } from 'vitest';
import type { SeekbarStyle } from '@/store/authStoreTypes';
import { REMOVED_SEEKBAR_STYLES, SEEKBAR_STYLES, normalizeSeekbarStyle } from '@/store/seekbarStyles';
import { settings as enSettings } from '@/locales/en/settings';

// Fails to compile when a style is added to the type but not to the list.
type MissingStyle = Exclude<SeekbarStyle, (typeof SEEKBAR_STYLES)[number]>;
const NO_STYLE_MISSING: [MissingStyle] extends [never] ? true : false = true;

describe('seek bar styles', () => {
  it('lists every style once', () => {
    expect(new Set(SEEKBAR_STYLES).size).toBe(SEEKBAR_STYLES.length);
    expect(NO_STYLE_MISSING).toBe(true);
  });

  it('keeps current styles as they are', () => {
    for (const style of SEEKBAR_STYLES) expect(normalizeSeekbarStyle(style)).toBe(style);
  });

  it('moves removed styles to their replacement', () => {
    expect(normalizeSeekbarStyle('pseudowave')).toBe('linedot');
    expect(normalizeSeekbarStyle('pulsewave')).toBe('fullwave');
    for (const replacement of Object.values(REMOVED_SEEKBAR_STYLES)) {
      expect(SEEKBAR_STYLES).toContain(replacement);
    }
  });

  it('gives null for anything else', () => {
    for (const value of ['waveform', '', 'constructor', 'toString', undefined, null, 3]) {
      expect(normalizeSeekbarStyle(value)).toBeNull();
    }
  });

  it('has a settings label for every style', () => {
    for (const style of SEEKBAR_STYLES) {
      const key = `seekbar${style.charAt(0).toUpperCase()}${style.slice(1)}`;
      expect(enSettings).toHaveProperty(key);
    }
  });
});
