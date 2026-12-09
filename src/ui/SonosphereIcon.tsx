import { useId } from 'react';

/**
 * Sonosphere's planet mark (brand/mark.svg in sonosphere-fm/sonosphere), drawn in
 * `currentColor` so it follows the theme like the other preset icons. The ring
 * passes behind the planet at the top and in front of it at the bottom.
 */
export default function SonosphereIcon({ size = 16 }: { size?: number }) {
  const id = `sonosphere-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const behind = `${id}-behind`;
  const gap = `${id}-gap`;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <defs>
        <mask id={behind} maskUnits="userSpaceOnUse" x="-2" y="0" width="44" height="40">
          <rect x="-2" width="44" height="40" fill="white" />
          <circle cx="20" cy="20" r="12.2" fill="black" />
        </mask>
        <mask id={gap} maskUnits="userSpaceOnUse" x="0" y="0" width="40" height="40">
          <rect width="40" height="40" fill="white" />
          <path d="M1.5 20A18.5 7 0 0 0 38.5 20" stroke="black" strokeWidth="6" />
        </mask>
      </defs>
      <g transform="rotate(-22 20 20)" stroke="currentColor" strokeWidth="3.6">
        <path d="M1.5 20A18.5 7 0 0 1 38.5 20" mask={`url(#${behind})`} />
        <circle cx="20" cy="20" r="11" fill="currentColor" stroke="none" mask={`url(#${gap})`} />
        <path d="M1.5 20A18.5 7 0 0 0 38.5 20" />
      </g>
    </svg>
  );
}
