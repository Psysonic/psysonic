/** What the floating bar remembers between measurements. */
export interface FloatingBarFit {
  collapsed: boolean;
  /** Width the bar needs with every control shown, as last measured. */
  fullWidth: number;
  /** How much wider the full bar is than the collapsed one; null until measured. */
  extraWidth: number | null;
}

export interface FloatingBarMeasurement {
  /** Widest the bar may get in the main column. */
  available: number;
  /** Current width of the bar. */
  width: number;
  /** How far the last control reaches past the content box; 0 or less when it fits. */
  overflow: number;
}

export const INITIAL_FLOATING_BAR_FIT: FloatingBarFit = {
  collapsed: false,
  fullWidth: 0,
  extraWidth: null,
};

/**
 * Decides whether the floating bar has to move its utility controls into the
 * overflow menu. The bar shrink-wraps, so its own width says nothing about the
 * room it could use: collapsing makes it narrower, and it would never expand
 * again. Compare the width it needs with the width available instead.
 */
export function nextFloatingBarFit(
  fit: FloatingBarFit,
  { available, width, overflow }: FloatingBarMeasurement,
): FloatingBarFit {
  if (!fit.collapsed) {
    // Half a pixel of slack for fractional layout widths.
    if (overflow <= 0.5) return fit;
    return { collapsed: true, fullWidth: width + overflow, extraWidth: null };
  }
  // First measurement after collapsing: learn what the hidden controls take up,
  // so a longer or shorter title updates the needed width from here on.
  const extraWidth = fit.extraWidth ?? Math.max(0, fit.fullWidth - width);
  const fullWidth = width + extraWidth;
  return { collapsed: fullWidth > available, fullWidth, extraWidth };
}
