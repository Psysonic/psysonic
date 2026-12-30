/**
 * Radio volume on macOS with the equalizer on. WKWebView plays live streams past
 * the Web Audio graph, so the element's own volume has to stay in charge.
 * Uses the real EQ graph module; only Web Audio and the player store are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/util/platform', () => ({ IS_LINUX: false, IS_MACOS: true, IS_WINDOWS: false }));
vi.mock('@/lib/dom/toast', () => ({ showToast: vi.fn() }));
vi.mock('@/features/playback/store/playerStore', () => ({
  usePlayerStore: {
    getState: () => ({ currentRadio: { id: 'station' } }),
    setState: vi.fn(),
  },
}));

import { useEqStore } from '@/store/eqStore';
import {
  _radioAudioForTest,
  _resetRadioPlayerForTest,
  bindRadioEqAttachOnEnable,
  playRadioStream,
  setRadioVolume,
} from '@/features/playback/store/radioPlayer';
import { _resetRadioEqGraphForTest } from '@/features/playback/utils/audio/radioEqGraph';

const audio = _radioAudioForTest();
const createMediaElementSource = vi.fn(() => ({ connect: vi.fn() }));

function audioNode() {
  return {
    gain: { value: 1 },
    frequency: { value: 0 },
    Q: { value: 0 },
    connect: vi.fn(),
  };
}

class FakeAudioContext {
  state = 'running';
  sampleRate = 48_000;
  destination = {};
  createGain = audioNode;
  createBiquadFilter = audioNode;
  createMediaElementSource = createMediaElementSource;
  resume = async () => {};
  close = async () => {};
}

beforeEach(() => {
  createMediaElementSource.mockClear();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.spyOn(audio, 'play').mockResolvedValue(undefined);
  vi.spyOn(audio, 'pause').mockImplementation(() => {});
  useEqStore.setState({ enabled: false });
});

afterEach(() => {
  _resetRadioPlayerForTest();
  _resetRadioEqGraphForTest();
  useEqStore.setState({ enabled: false });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('radio volume on macOS', () => {
  it('follows the slider and mute while the equalizer is on', async () => {
    useEqStore.setState({ enabled: true });
    await playRadioStream('https://radio.example.test/live', 0.8);
    expect(audio.volume).toBeCloseTo(0.8);

    setRadioVolume(0.2);
    expect(audio.volume).toBeCloseTo(0.2);
    setRadioVolume(0);
    expect(audio.volume).toBe(0);
    expect(createMediaElementSource).not.toHaveBeenCalled();
  });

  it('keeps following the slider when the equalizer is switched on during playback', async () => {
    const unbind = bindRadioEqAttachOnEnable();
    await playRadioStream('https://radio.example.test/live', 0.8);
    useEqStore.setState({ enabled: true });
    await new Promise(resolve => setTimeout(resolve, 0));

    setRadioVolume(0.2);
    expect(audio.volume).toBeCloseTo(0.2);
    expect(audio.hasAttribute('crossorigin')).toBe(false);
    expect(createMediaElementSource).not.toHaveBeenCalled();
    unbind();
  });
});
