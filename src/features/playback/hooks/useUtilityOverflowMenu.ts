import React, { useEffect, useRef, useState } from 'react';
import { INITIAL_FLOATING_BAR_FIT, nextFloatingBarFit } from '@/features/playback/hooks/floatingBarOverflow';
import { TRANSIENT_UI_CLOSE_EVENT } from '@/lib/dom/transientUi';

function measureFloatingBar(bar: HTMLElement, maxWidth: number) {
  const style = getComputedStyle(bar);
  const rect = bar.getBoundingClientRect();
  const contentRight = rect.right
    - (parseFloat(style.borderRightWidth) || 0)
    - (parseFloat(style.paddingRight) || 0);
  const lastRight = bar.lastElementChild?.getBoundingClientRect().right ?? contentRight;
  return { available: maxWidth, width: rect.width, overflow: lastRight - contentRight };
}

/** Wires the utility-overflow Ellipsis button + its portaled menu:
 *  - watches the player-bar width via ResizeObserver and flips `utilityOverflow`:
 *    docked below 1140 px, floating when the controls do not fit
 *  - owns the menu open state and the 'full' vs. 'volume' display mode
 *  - closes the menu on outside click or Escape
 *  - re-positions the menu (fixed, above the trigger) on resize/scroll
 *  - exposes a volumeWheelMenuTimerRef so the volume-wheel auto-hide handler
 *    can reuse the same timer. */
export function useUtilityOverflowMenu(
  playerBarRef: React.RefObject<HTMLElement | null>,
  floatingPlayerBar: boolean,
  /** Widest the floating bar may get; undefined until it has been positioned. */
  floatingMaxWidth?: number,
) {
  const [utilityOverflow, setUtilityOverflow] = useState(false);
  const [utilityMenuOpen, setUtilityMenuOpen] = useState(false);
  const [utilityMenuMode, setUtilityMenuMode] = useState<'full' | 'volume'>('full');
  const [utilityMenuStyle, setUtilityMenuStyle] = useState<React.CSSProperties>({});
  const [suppressOverflowTooltip, setSuppressOverflowTooltip] = useState(false);
  const utilityMenuRef = useRef<HTMLDivElement>(null);
  const utilityBtnRef = useRef<HTMLButtonElement>(null);
  const volumeWheelMenuTimerRef = useRef<number | null>(null);
  const floatingFitRef = useRef(INITIAL_FLOATING_BAR_FIT);

  useEffect(() => {
    const el = playerBarRef.current;
    if (!floatingPlayerBar) floatingFitRef.current = INITIAL_FLOATING_BAR_FIT;
    const updateOverflow = () => {
      if (!floatingPlayerBar) {
        setUtilityOverflow((el?.clientWidth ?? window.innerWidth) < 1140);
        return;
      }
      if (!el || floatingMaxWidth === undefined) return;
      // The rendered controls still lag behind the last decision: wait for them.
      if (floatingFitRef.current.collapsed !== utilityOverflow) {
        setUtilityOverflow(floatingFitRef.current.collapsed);
        return;
      }
      const fit = nextFloatingBarFit(floatingFitRef.current, measureFloatingBar(el, floatingMaxWidth));
      floatingFitRef.current = fit;
      setUtilityOverflow(fit.collapsed);
    };

    updateOverflow();
    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(updateOverflow)
      : null;
    if (ro && el) {
      ro.observe(el);
      // At its maximum width the bar no longer resizes when a control grows.
      if (floatingPlayerBar) for (const child of el.children) ro.observe(child);
    }
    window.addEventListener('resize', updateOverflow);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateOverflow);
    };
  }, [floatingPlayerBar, floatingMaxWidth, utilityOverflow, playerBarRef]);

  useEffect(() => {
    const closeTransientUi = () => {
      setUtilityMenuOpen(false);
      setSuppressOverflowTooltip(false);
      if (volumeWheelMenuTimerRef.current != null) {
        window.clearTimeout(volumeWheelMenuTimerRef.current);
        volumeWheelMenuTimerRef.current = null;
      }
    };
    window.addEventListener(TRANSIENT_UI_CLOSE_EVENT, closeTransientUi);
    return () => window.removeEventListener(TRANSIENT_UI_CLOSE_EVENT, closeTransientUi);
  }, []);

  useEffect(() => {
    // React Compiler set-state-in-effect rule: state set from a DOM/layout measurement.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!utilityOverflow) setUtilityMenuOpen(false);
    if (!utilityOverflow && volumeWheelMenuTimerRef.current != null) {
      window.clearTimeout(volumeWheelMenuTimerRef.current);
      volumeWheelMenuTimerRef.current = null;
    }
  }, [utilityOverflow]);

  useEffect(() => {
    if (!utilityMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (utilityBtnRef.current?.contains(target)) return;
      if (utilityMenuRef.current?.contains(target)) return;
      setUtilityMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUtilityMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [utilityMenuOpen]);

  useEffect(() => () => {
    if (volumeWheelMenuTimerRef.current != null) {
      window.clearTimeout(volumeWheelMenuTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (!utilityMenuOpen) return;
    const MENU_WIDTH = utilityMenuMode === 'volume' ? 238 : 320;
    const MARGIN = 8;
    const updateMenuPos = () => {
      const btn = utilityBtnRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      const left = Math.min(
        Math.max(r.right - MENU_WIDTH, MARGIN),
        window.innerWidth - MENU_WIDTH - MARGIN,
      );
      setUtilityMenuStyle({
        position: 'fixed',
        left,
        width: MENU_WIDTH,
        bottom: window.innerHeight - r.top + 8,
        zIndex: 10050,
      });
    };
    updateMenuPos();
    window.addEventListener('resize', updateMenuPos);
    window.addEventListener('scroll', updateMenuPos, true);
    return () => {
      window.removeEventListener('resize', updateMenuPos);
      window.removeEventListener('scroll', updateMenuPos, true);
    };
  }, [utilityMenuOpen, utilityMenuMode]);

  return {
    utilityOverflow,
    utilityMenuOpen,
    setUtilityMenuOpen,
    utilityMenuMode,
    setUtilityMenuMode,
    utilityMenuStyle,
    utilityMenuRef,
    utilityBtnRef,
    volumeWheelMenuTimerRef,
    suppressOverflowTooltip,
    setSuppressOverflowTooltip,
  };
}
