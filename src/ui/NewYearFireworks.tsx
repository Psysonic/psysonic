import type React from 'react';

interface Props {
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Fireworks for the seasonal wordmark decoration. Inline SVG so the theme can
 * recolour it through `--fw-*` custom properties; the fallbacks are Mocha.
 */
export default function NewYearFireworks({ className, style }: Props) {
  return (
    <svg
      viewBox="0 0 100 70"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M59.0 40.0 L76.0 40.0 M57.3 45.3 L71.0 55.3 M52.8 48.6 L58.0 64.7 M47.2 48.6 L42.0 64.7 M42.7 45.3 L29.0 55.3 M41.0 40.0 L24.0 40.0 M42.7 34.7 L29.0 24.7 M47.2 31.4 L42.0 15.3 M52.8 31.4 L58.0 15.3 M57.3 34.7 L71.0 24.7"
        fill="none"
        stroke="var(--fw-1, #fab387)"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M22.6 23.9 L30.9 27.5 M19.9 26.6 L23.3 35.0 M16.1 26.6 L12.5 34.9 M13.4 23.9 L5.0 27.3 M13.4 20.1 L5.1 16.5 M16.1 17.4 L12.7 9.0 M19.9 17.4 L23.5 9.1 M22.6 20.1 L31.0 16.7"
        fill="none"
        stroke="var(--fw-2, #f9e2af)"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <path
        d="M87.9 16.8 L94.8 18.2 M86.2 19.3 L90.1 25.2 M83.2 19.9 L81.8 26.8 M80.7 18.2 L74.8 22.1 M80.1 15.2 L73.2 13.8 M81.8 12.7 L77.9 6.8 M84.8 12.1 L86.2 5.2 M87.3 13.8 L93.2 9.9"
        fill="none"
        stroke="var(--fw-3, #f5c2e7)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="50" cy="40" r="3.5" fill="var(--fw-1, #fab387)" />
    </svg>
  );
}
