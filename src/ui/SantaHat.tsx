import type React from 'react';

interface Props {
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Santa hat for the seasonal wordmark decoration. Inline SVG so the theme can
 * recolour it through `--hat-*` custom properties; the fallbacks are Mocha.
 */
export default function SantaHat({ className, style }: Props) {
  return (
    <svg
      viewBox="0 0 100 84"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M14 62 C17 38 34 14 62 9 C76 6.5 87 12 91 24 C92.5 28.5 92 31 90.5 33 C87 26 81 22.5 75 24 C67 27 66 37 70 48 C72 53 75 57.5 78 61 Z"
        fill="var(--hat-red, #f38ba8)"
      />
      <path
        d="M62 9 C76 6.5 87 12 91 24 C92.5 28.5 92 31 90.5 33 C87 26 81 22.5 75 24 C67 27 66 37 70 48 C72 53 75 57.5 78 61 L64 61 C58 50 56 38 60 26 C62 19 66 14 71 11 C68 10 65 9.5 62 9 Z"
        fill="var(--hat-red-shade, #d4708e)"
      />
      <path
        d="M6 64 C6 58 10 55 16 55 C28 54.5 40 53 52 52 C62 51 72 50.5 80 51.5 C86 52.5 88 56 88 60 C88 65 85 68 79 68 C68 68.5 56 69.5 44 70.5 C32 71.5 22 73 15 73 C9 73 6 69.5 6 64 Z"
        fill="var(--hat-trim, #f5f5f7)"
        stroke="var(--hat-trim-line, none)"
        strokeWidth="1.5"
      />
      <circle
        cx="90"
        cy="33"
        r="9"
        fill="var(--hat-trim, #f5f5f7)"
        stroke="var(--hat-trim-line, none)"
        strokeWidth="1.5"
      />
      <path
        d="M7 66 C9 70 12 73 15 73 C22 73 32 71.5 44 70.5 C56 69.5 68 68.5 79 68 C84 68 87 65.5 87.8 62 C85 64.5 82 65 78 65.2 C66 65.8 54 66.8 42 67.8 C30 68.8 20 70 14 70 C10.5 70 8.5 68.5 7 66 Z"
        fill="var(--hat-trim-shade, #d9d9e3)"
      />
      <path
        d="M83 37 C85.5 40.5 89 42 92 42 C95.5 42 98 39.5 99 36 C97 38.5 94.5 39.5 92 39.5 C88.5 39.5 85.5 38.5 83 37 Z"
        fill="var(--hat-trim-shade, #d9d9e3)"
      />
    </svg>
  );
}
