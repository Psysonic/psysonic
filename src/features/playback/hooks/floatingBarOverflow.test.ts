import { describe, expect, it } from 'vitest';
import {
  INITIAL_FLOATING_BAR_FIT,
  nextFloatingBarFit,
} from '@/features/playback/hooks/floatingBarOverflow';

describe('nextFloatingBarFit', () => {
  const collapse = () => {
    const fit = nextFloatingBarFit(INITIAL_FLOATING_BAR_FIT, { available: 1120, width: 1120, overflow: 45 });
    return nextFloatingBarFit(fit, { available: 1120, width: 865, overflow: -10 });
  };

  it('keeps every control while the content fits', () => {
    const fit = nextFloatingBarFit(INITIAL_FLOATING_BAR_FIT, { available: 1300, width: 1165, overflow: 0 });
    expect(fit.collapsed).toBe(false);
  });

  it('collapses as soon as the last control passes the content box', () => {
    const fit = nextFloatingBarFit(INITIAL_FLOATING_BAR_FIT, { available: 1120, width: 1120, overflow: 45 });
    expect(fit).toEqual({ collapsed: true, fullWidth: 1165, extraWidth: null });
  });

  it('stays collapsed although the collapsed bar has room to spare', () => {
    expect(collapse()).toEqual({ collapsed: true, fullWidth: 1165, extraWidth: 300 });
  });

  it('expands again once the full bar fits', () => {
    expect(nextFloatingBarFit(collapse(), { available: 1164, width: 865, overflow: 0 }).collapsed).toBe(true);
    expect(nextFloatingBarFit(collapse(), { available: 1165, width: 865, overflow: 0 }).collapsed).toBe(false);
  });

  it('follows a title change while collapsed', () => {
    expect(nextFloatingBarFit(collapse(), { available: 1120, width: 815, overflow: 0 }).collapsed).toBe(false);
  });
});
