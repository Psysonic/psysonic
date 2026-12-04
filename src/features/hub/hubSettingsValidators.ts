import type {
  AuthState,
  FullscreenPlayerStyle,
  LoudnessLufsPreset,
  LyricsSourceId,
  LyricsWordHighlightMode,
  NormalizationEngine,
  SeekbarStyle,
  WindowButtonStyle,
} from '@/store/authStoreTypes';
import type { ThemeSchedulerMode, TrackRowPlayClick } from '@/store/themeStore';
import { FULLSCREEN_AUTO_OPEN_MINUTE_OPTIONS } from '@/store/authStoreDefaults';
import { PAUSE_RESUME_FADE_MAX_SECS, PAUSE_RESUME_FADE_MIN_SECS } from '@/lib/audio/pauseResumeFade';
import { AUTODJ_OVERLAP_CAP_MAX_SEC, AUTODJ_OVERLAP_CAP_MIN_SEC } from '@/lib/audio/autodjOverlapCap';
import { EQ_BANDS } from '@/store/eqStore';

/**
 * One parser per synced setting. Values arrive from the hub, so from another
 * device or from whoever runs or impersonates the hub, and are written into
 * persisted stores. A parser returns the value to store, or `REJECT` when the
 * value is not one this app could have produced itself. A key without a parser
 * is never applied.
 */

export const REJECT = Symbol('reject');

/** Own-property check that ignores anything inherited (`constructor`, `__proto__`, ...). */
export const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);
export type Parsed = unknown | typeof REJECT;
export type Parser = (value: unknown) => Parsed;

const bool: Parser = v => (typeof v === 'boolean' ? v : REJECT);

const numberIn = (min: number, max: number): Parser => v =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : REJECT;

/**
 * Accepts exactly the members of `T`. Leaving one out is a compile error, so a
 * new enum member cannot be forgotten here and then silently never sync.
 */
const oneOf = <T extends string | number>() =>
  <const U extends readonly T[]>(...values: U & ([T] extends [U[number]] ? unknown : never)): Parser => {
    const allowed = new Set<unknown>(values);
    return v => (allowed.has(v) ? v : REJECT);
  };

/** Preset and theme names: the app sets no limit of its own, so this only keeps out absurd values. */
const MAX_NAME_LENGTH = 1000;
const MAX_CUSTOM_PRESETS = 200;
const MAX_BINDING_LENGTH = 64;

const shortString = (max: number) => (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;

const isName = shortString(MAX_NAME_LENGTH);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const LYRICS_SOURCE_IDS: readonly LyricsSourceId[] = ['server', 'lrclib', 'netease'];

/**
 * Known sources, each at most once, as `{ id, enabled }`; anything else on the
 * entries is dropped. A shorter list is fine: an install from before a source
 * was added still holds one.
 */
const lyricsSources: Parser = v => {
  if (!Array.isArray(v) || v.length > LYRICS_SOURCE_IDS.length) return REJECT;
  const seen = new Set<string>();
  const out: Array<{ id: LyricsSourceId; enabled: boolean }> = [];
  for (const entry of v) {
    if (!isPlainObject(entry)) return REJECT;
    const { id, enabled } = entry;
    if (typeof enabled !== 'boolean') return REJECT;
    if (!LYRICS_SOURCE_IDS.includes(id as LyricsSourceId) || seen.has(id as string)) return REJECT;
    seen.add(id as string);
    out.push({ id: id as LyricsSourceId, enabled });
  }
  return out;
};

const EQ_GAIN_MIN = -12;
const EQ_GAIN_MAX = 12;

const eqGains: Parser = v => {
  if (!Array.isArray(v) || v.length !== EQ_BANDS.length) return REJECT;
  const gain = numberIn(EQ_GAIN_MIN, EQ_GAIN_MAX);
  return v.every(g => gain(g) !== REJECT) ? [...v] : REJECT;
};

const eqCustomPresets: Parser = v => {
  if (!Array.isArray(v) || v.length > MAX_CUSTOM_PRESETS) return REJECT;
  const out: Array<{ name: string; gains: number[]; builtin: false }> = [];
  for (const entry of v) {
    if (!isPlainObject(entry) || !isName(entry.name)) return REJECT;
    const gains = eqGains(entry.gains);
    if (gains === REJECT) return REJECT;
    out.push({ name: entry.name, gains: gains as number[], builtin: false });
  }
  return out;
};

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
const clockTime: Parser = v => (typeof v === 'string' && HH_MM.test(v) ? v : REJECT);

/** A theme id; whether this device has that theme is checked where it is applied. */
const themeId: Parser = v => (isName(v) ? v : REJECT);

export const HUB_SETTING_PARSERS: Readonly<Record<string, Parser>> = {
  // playback
  crossfadeEnabled: bool,
  crossfadeSecs: numberIn(0.1, 10),
  crossfadeTrimSilence: bool,
  autodjSmoothSkip: bool,
  autodjOverlapCapMode: oneOf<AuthState['autodjOverlapCapMode']>()('auto', 'limit'),
  autodjOverlapCapSec: numberIn(AUTODJ_OVERLAP_CAP_MIN_SEC, AUTODJ_OVERLAP_CAP_MAX_SEC),
  gaplessEnabled: bool,
  pauseResumeFadeEnabled: bool,
  pauseResumeFadeSecs: numberIn(PAUSE_RESUME_FADE_MIN_SECS, PAUSE_RESUME_FADE_MAX_SECS),
  infiniteQueueEnabled: bool,
  smartShuffleEnabled: bool,
  preservePlayNextOrder: bool,

  // loudness
  replayGainEnabled: bool,
  normalizationEngine: oneOf<NormalizationEngine>()('off', 'replaygain', 'loudness'),
  loudnessTargetLufs: oneOf<LoudnessLufsPreset>()(-16, -14, -12, -10),
  loudnessPreAnalysisAttenuationDb: numberIn(-24, 0),
  replayGainMode: oneOf<AuthState['replayGainMode']>()('track', 'album', 'auto'),
  replayGainPreGainDb: numberIn(0, 6),
  replayGainFallbackDb: numberIn(-6, 0),

  // lyrics
  lyricsServerFirst: bool,
  lyricsSources,
  lyricsStaticOnly: bool,
  lyricsRomanizationEnabled: bool,
  lyricsTranslationEnabled: bool,
  lyricsWordHighlightMode: oneOf<LyricsWordHighlightMode>()('step', 'smooth', 'flowing'),
  sidebarLyricsStyle: oneOf<AuthState['sidebarLyricsStyle']>()('classic', 'apple'),

  // appearance (theme store)
  theme: themeId,
  followDesktopTheme: bool,
  enableThemeScheduler: bool,
  schedulerMode: oneOf<ThemeSchedulerMode>()('time', 'system'),
  themeDay: themeId,
  themeNight: themeId,
  timeDayStart: clockTime,
  timeNightStart: clockTime,
  enableCoverArtBackground: bool,
  enablePlaylistCoverPhoto: bool,
  trackListCoverArtOnPages: bool,
  showBitrate: bool,
  showExplicitBadges: bool,
  blurExplicitCovers: bool,
  showCardTooltips: bool,
  trackRowPlayClick: oneOf<TrackRowPlayClick>()('single', 'double'),
  showRemainingTime: bool,
  floatingPlayerBar: bool,
  squareCorners: bool,

  // appearance (auth store)
  queueTrackListCovers: bool,
  showArtistImages: bool,
  showOrbitTrigger: bool,
  preloadMiniPlayer: bool,
  windowButtonStyle: oneOf<WindowButtonStyle>()('dots', 'dotsGlyph', 'flat', 'pill', 'outline', 'glyph'),
  showMinimizeButton: bool,
  fullscreenPlayerStyle: oneOf<FullscreenPlayerStyle>()('minimal', 'minimalEnhanced', 'immersive', 'prism'),
  fullscreenAutoOpenMinutes: v =>
    typeof v === 'number' && FULLSCREEN_AUTO_OPEN_MINUTE_OPTIONS.includes(v) ? v : REJECT,
  seekbarStyle: oneOf<SeekbarStyle>()(
    'truewave', 'finewave', 'pseudowave', 'linedot', 'bar', 'thick', 'segmented',
    'neon', 'pulsewave', 'fullwave', 'particletrail', 'liquidfill', 'retrotape',
  ),

  // eq
  gains: eqGains,
  enabled: bool,
  preGain: numberIn(-30, 6),
  activePreset: v => (v === null || isName(v) ? v : REJECT),
  customPresets: eqCustomPresets,
};

/** The value to store for `key`, or `REJECT`. Keys without a parser are always rejected. */
export function parseHubSetting(key: string, value: unknown): Parsed {
  const parser = hasOwn(HUB_SETTING_PARSERS, key) ? HUB_SETTING_PARSERS[key] : undefined;
  return parser ? parser(value) : REJECT;
}

/** A key binding from the hub: a short chord string, or null for "unbound". */
export function parseHubBinding(value: unknown): string | null | typeof REJECT {
  if (value === null) return null;
  return shortString(MAX_BINDING_LENGTH)(value) ? value : REJECT;
}

/** A settings payload is an object keyed by setting name; anything else carries nothing. */
export function asSettingsObject(value: unknown): Record<string, unknown> | null {
  return isPlainObject(value) ? value : null;
}
