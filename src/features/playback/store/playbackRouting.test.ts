import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { usePlayerStore } from '@/features/playback/store/playerStore';
import { resetAllStores } from '@/test/helpers/storeReset';
import { onInvoke } from '@/test/mocks/tauri';
import {
  ROUTED_QUEUE_ACTIONS,
  ROUTED_TRANSPORT_ACTIONS,
  _resetPlaybackRouterForTest,
  getLocalPlaybackActions,
  setPlaybackRouter,
  withPlaybackRouting,
} from './playbackRouting';

describe('playback routing', () => {
  beforeEach(() => {
    resetAllStores();
    _resetPlaybackRouterForTest();
    // setVolume forwards the level to the audio engine.
    onInvoke('audio_set_volume', () => undefined);
  });
  afterEach(() => {
    _resetPlaybackRouterForTest();
  });

  it('runs every action locally while no router is registered', () => {
    usePlayerStore.getState().setVolume(0.25);
    expect(usePlayerStore.getState().volume).toBe(0.25);
  });

  it('lets a registered router take a call over, and returns what the router returns', () => {
    const route = vi.fn(() => ({ value: 'handled' }));
    setPlaybackRouter({ route });
    const before = usePlayerStore.getState().volume;

    const result = (usePlayerStore.getState().setVolume as unknown as (v: number) => unknown)(0.9);

    expect(route).toHaveBeenCalledWith('setVolume', [0.9]);
    expect(result).toBe('handled');
    expect(usePlayerStore.getState().volume).toBe(before);
  });

  it('runs the action locally when the router declines it', () => {
    const route = vi.fn(() => null);
    setPlaybackRouter({ route });

    usePlayerStore.getState().setVolume(0.4);

    expect(route).toHaveBeenCalledWith('setVolume', [0.4]);
    expect(usePlayerStore.getState().volume).toBe(0.4);
  });

  it('also routes an action that was read from the store before the router came', () => {
    const setVolume = usePlayerStore.getState().setVolume;
    const route = vi.fn(() => ({}));
    setPlaybackRouter({ route });

    setVolume(0.7);

    expect(route).toHaveBeenCalledWith('setVolume', [0.7]);
  });

  it('never routes the local actions', () => {
    const route = vi.fn(() => ({}));
    setPlaybackRouter({ route });

    getLocalPlaybackActions().setVolume(0.3 as never);

    expect(route).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().volume).toBe(0.3);
  });

  it('removes only its own router', () => {
    const first = vi.fn(() => ({}));
    const second = vi.fn(() => ({}));
    const removeFirst = setPlaybackRouter({ route: first });
    const removeSecond = setPlaybackRouter({ route: second });

    removeFirst(); // replaced already: must not remove the second one
    usePlayerStore.getState().setVolume(0.6);
    expect(second).toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();

    removeSecond();
    usePlayerStore.getState().setVolume(0.65);
    expect(usePlayerStore.getState().volume).toBe(0.65);
  });

  it('wraps exactly the listed actions, all of which exist on the player store', () => {
    const route = vi.fn(() => ({}));
    setPlaybackRouter({ route });
    const state = usePlayerStore.getState() as unknown as Record<string, unknown>;

    for (const name of [...ROUTED_TRANSPORT_ACTIONS, ...ROUTED_QUEUE_ACTIONS]) {
      expect(typeof state[name], name).toBe('function');
      expect(typeof (getLocalPlaybackActions() as Record<string, unknown>)[name], name).toBe('function');
    }
    // An action that is not listed is never offered to the router.
    usePlayerStore.getState().setQueueVisible(false);
    expect(route).not.toHaveBeenCalled();
  });

  it('refuses a store that lacks one of the listed actions', () => {
    expect(() => withPlaybackRouting({} as never)).toThrow(/missing/);
  });
});
