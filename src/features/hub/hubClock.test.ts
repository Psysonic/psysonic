import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { remotePlayback } from '@/features/playback';
import { clockNow, clockPlayingChanged, emitMine, guardTicks, isEmittingMine, setClock, takeEngineTick } from './hubClock';

describe('hub playback clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setClock(0, false);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('runs only once real engine ticks flow, and stops at the true position on pause', () => {
    setClock(10, true);
    vi.advanceTimersByTime(3_000);
    expect(clockNow()).toBe(10); // not live yet: the audio may still be loading

    expect(takeEngineTick(10, true)).toEqual({ wasLive: false });
    vi.advanceTimersByTime(3_000);
    expect(clockNow()).toBeCloseTo(13);

    clockPlayingChanged(false);
    vi.advanceTimersByTime(5_000);
    expect(clockNow()).toBeCloseTo(13);

    clockPlayingChanged(true);
    vi.advanceTimersByTime(5_000);
    expect(clockNow()).toBeCloseTo(13); // resumed, but not live until the next tick
  });

  it('ignores ticks far from the clock right after a seek, and reports when it was live already', () => {
    setClock(40, true);
    guardTicks(800);
    expect(takeEngineTick(5, true)).toBeNull(); // still the position before the seek
    expect(clockNow()).toBe(40);
    expect(takeEngineTick(40.2, true)).toEqual({ wasLive: false });
    expect(takeEngineTick(40.4, true)).toEqual({ wasLive: true });

    vi.advanceTimersByTime(1_000);
    expect(takeEngineTick(5, true)).toEqual({ wasLive: true }); // the guard has run out
  });

  it('marks its own writes to the shared progress clock', () => {
    const seen: boolean[] = [];
    vi.spyOn(remotePlayback, 'emitProgress').mockImplementation(() => { seen.push(isEmittingMine()); });

    emitMine(30, 120);

    expect(seen).toEqual([true]);
    expect(isEmittingMine()).toBe(false);
  });
});
