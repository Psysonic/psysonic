import type { SeekbarStyle } from '@/store/authStoreTypes';

/** Every seek bar style, in the order the settings show them. */
export const SEEKBAR_STYLES = [
  'truewave', 'finewave', 'linedot', 'bar', 'thick', 'segmented',
  'neon', 'fullwave', 'particletrail', 'liquidfill', 'retrotape',
] as const satisfies readonly SeekbarStyle[];

/** Removed styles and the style that replaces each of them. */
export const REMOVED_SEEKBAR_STYLES: Readonly<Record<string, SeekbarStyle>> = {
  pseudowave: 'linedot',
  pulsewave: 'fullwave',
};

const VALID_SEEKBAR_STYLES = new Set<string>(SEEKBAR_STYLES);

/**
 * The stored or received value as a current style: a removed style maps to its
 * replacement, anything else that is not a style gives `null`.
 */
export function normalizeSeekbarStyle(value: unknown): SeekbarStyle | null {
  if (typeof value !== 'string') return null;
  if (VALID_SEEKBAR_STYLES.has(value)) return value as SeekbarStyle;
  return Object.prototype.hasOwnProperty.call(REMOVED_SEEKBAR_STYLES, value)
    ? REMOVED_SEEKBAR_STYLES[value]
    : null;
}
