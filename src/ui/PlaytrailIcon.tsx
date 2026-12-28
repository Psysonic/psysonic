/**
 * Playtrail's mark (app/web/static/icons/mark.svg in limcrfudeag51/playtrail,
 * AGPL-3.0), drawn in `currentColor` instead of its red gradient so it follows
 * the theme like the other preset icons.
 */
export default function PlaytrailIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="86 86 340 340"
      fill="none"
      stroke="currentColor"
      strokeWidth="44"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M112 336V214a40 40 0 0 1 80 0v84A40 40 0 0 0 252.2 332.6L399.3 247.5L272 174V318" />
    </svg>
  );
}
