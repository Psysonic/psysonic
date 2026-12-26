/**
 * Earlog's mark (public/assets/logo.svg in damsmcfly/earlog, © 2026 Damien
 * Gosset, AGPL-3.0), without its red tile and drawn in `currentColor` so it
 * follows the theme like the other preset icons.
 */
export default function EarlogIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="7.5" y="2.5" width="10" height="3" rx="1.5" />
      <rect x="3" y="6.5" width="18" height="3" rx="1.5" />
      <rect x="3" y="10.5" width="18" height="3" rx="1.5" />
      <rect x="3" y="14.5" width="7.5" height="3" rx="1.5" />
      <rect x="7.5" y="18.5" width="11" height="3" rx="1.5" />
    </svg>
  );
}
