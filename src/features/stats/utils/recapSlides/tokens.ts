/**
 * Rewind slide tokens. The slides are share artwork, so they keep one fixed
 * Catppuccin Mocha look with the Mauve accent regardless of the app theme.
 * The DOM slides (CSS variables) and the PNG export (canvas) both read these.
 */

export const SLIDE_COLORS = {
  base: '#1e1e2e',
  mantle: '#181825',
  surface0: '#313244',
  surface1: '#45475a',
  text: '#cdd6f4',
  subtext: '#a6adc8',
  overlay: '#6c7086',
  mauve: '#cba6f7',
  blue: '#89b4fa',
} as const;

/** Heatmap intensity levels 0–4, from empty surface to full Mauve. */
export const SLIDE_CALENDAR_LEVELS = ['#313244', '#45385f', '#6d4f9c', '#9d74d6', '#cba6f7'] as const;

/** Families registered by the fontsource packages the app already ships. */
export const SLIDE_FONT_DISPLAY = '"Space Grotesk Variable", "Inter Variable", system-ui, sans-serif';
export const SLIDE_FONT_TEXT = '"Inter Variable", system-ui, sans-serif';

/** Exported image size (9:16 story). */
export const SLIDE_EXPORT_SIZE = { w: 1080, h: 1920 } as const;
