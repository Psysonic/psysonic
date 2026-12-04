import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { FsVolume } from './FsVolume';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { resetAllStores } from '@/test/helpers/storeReset';
import { onInvoke } from '@/test/mocks/tauri';
import { useHubStore } from '@/features/hub';

beforeEach(() => {
  resetAllStores();
  // `setVolume` pushes the level to the audio backend; stub the invoke so the
  // store update runs instead of rejecting on an uninitialised bridge.
  onInvoke('audio_set_volume', () => undefined);
});

describe('FsVolume', () => {
  it('renders the mute toggle and a slider reflecting the current volume', () => {
    usePlayerStore.setState({ volume: 0.6 });
    const { getByLabelText } = renderWithProviders(<FsVolume />);
    expect(getByLabelText('Mute')).toBeInTheDocument();
    const slider = getByLabelText('Volume') as HTMLInputElement;
    expect(slider.value).toBe('0.6');
    // Screen readers announce a meaningful percentage, not a bare 0–1 number.
    expect(slider).toHaveAttribute('aria-valuetext', '60%');
  });

  it('dragging the slider sets the volume', () => {
    usePlayerStore.setState({ volume: 0.6 });
    const { getByLabelText } = renderWithProviders(<FsVolume />);
    fireEvent.change(getByLabelText('Volume'), { target: { value: '0.25' } });
    expect(usePlayerStore.getState().volume).toBe(0.25);
  });

  it('mutes, then restores the previous level on unmute', () => {
    usePlayerStore.setState({ volume: 0.8 });
    const { getByLabelText } = renderWithProviders(<FsVolume />);
    fireEvent.click(getByLabelText('Mute'));
    expect(usePlayerStore.getState().volume).toBe(0);
    fireEvent.click(getByLabelText('Unmute'));
    expect(usePlayerStore.getState().volume).toBe(0.8);
  });

  it('adds a hover tooltip on the mute button only when asked', () => {
    const { getByLabelText, rerender } = renderWithProviders(<FsVolume />);
    expect(getByLabelText('Mute')).not.toHaveAttribute('data-tooltip');
    rerender(<FsVolume showTooltip />);
    expect(getByLabelText('Mute')).toHaveAttribute('data-tooltip', 'Mute');
  });

  it('greys the slider out with a note while a phone or TV plays through the hub', () => {
    useHubStore.setState({
      status: 'connected', joined: true, deviceId: 'desk-me',
      devices: [{ id: 'tv', name: 'TV', kind: 'tv', active: true, fixedVolume: true }],
      remoteState: { from: 'tv', ts: 1, trackId: 't', playing: true, volume: 0.7 },
    });
    const { getByLabelText, getByText } = renderWithProviders(<FsVolume className="fs-volume" />);
    const slider = getByLabelText('Volume') as HTMLInputElement;
    expect(slider).toBeDisabled();
    expect(getByLabelText('Mute')).toBeDisabled();
    expect(slider).toHaveAccessibleDescription('Adjust volume on the device');
    expect(getByText('Adjust volume on the device')).toBeInTheDocument();
    expect(slider.closest('.fs-volume')).toHaveClass('fs-volume--fixed');
  });

  it('passes each mode its own class names so the styling attaches', () => {
    const { container, getByLabelText } = renderWithProviders(
      <FsVolume className="fs-volume" buttonClassName="fs-btn" sliderClassName="fs-volume-slider" />,
    );
    expect(container.querySelector('.fs-volume')).not.toBeNull();
    expect(getByLabelText('Mute')).toHaveClass('fs-btn');
    expect(getByLabelText('Volume')).toHaveClass('fs-volume-slider');
  });
});
