import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';

vi.mock('@/ui/CachedImage', async () => {
  const actual = await vi.importActual<typeof import('@/ui/CachedImage')>('@/ui/CachedImage');
  return { ...actual, useCachedUrl: vi.fn((url: string) => (url ? `mock://${url}` : '')) };
});
const viz = vi.hoisted(() => ({ enabled: true }));
vi.mock('@/features/visualizer', () => ({
  // Like the real panel, renders nothing while the fullscreen visualizer is off.
  VisualizerPanel: ({ paused }: { paused?: boolean }) => (viz.enabled
    ? <div role="region" aria-label="Visualizer" data-paused={paused ? 'true' : 'false'} />
    : null),
}));

vi.mock('@/features/fullscreenPlayer/components/FsLyricsApple', () => ({
  FsLyricsApple: () => <div role="region" aria-label="Lyrics" />,
}));

import FullscreenPlayerStatic from './FullscreenPlayerStatic';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { useAuthStore } from '@/store/authStore';
import { resetAllStores } from '@/test/helpers/storeReset';
import { makeTrack } from '@/test/helpers/factories';
import { onInvoke, registerDefaultCoverInvokeHandlers } from '@/test/mocks/tauri';
import { TRANSIENT_UI_OPEN_EVENT } from '@/lib/dom/transientUi';

beforeEach(() => {
  viz.enabled = true;
  resetAllStores();
  const id = useAuthStore.getState().addServer({
    name: 'T', url: 'https://x.test', username: 'u', password: 'p',
  });
  useAuthStore.getState().setActiveServer(id);
  useAuthStore.setState({ fullscreenPlayerStyle: 'minimal' });
  registerDefaultCoverInvokeHandlers();
  onInvoke('audio_stop', () => undefined);
  onInvoke('audio_get_state', () => ({ playing: false }));
});

describe('FullscreenPlayerStatic', () => {
  it('renders the labelled fullscreen dialog and close button', () => {
    usePlayerStore.setState({ currentTrack: makeTrack() });
    const { container, getByLabelText } = renderWithProviders(<FullscreenPlayerStatic onClose={() => {}} />);
    expect(getByLabelText('Fullscreen Player')).toBeInTheDocument();
    expect(getByLabelText('Close Fullscreen')).toBeInTheDocument();
    expect(getByLabelText('Visualizer')).toBeInTheDocument();
    expect(
      container.querySelector('.waveform-seek-container')
        ?.closest('[data-visualizer-overlay-exempt="fullscreen"]'),
    ).not.toBeNull();
  });

  it('clicking Close calls the onClose prop', () => {
    usePlayerStore.setState({ currentTrack: makeTrack() });
    const onClose = vi.fn();
    const { getByLabelText } = renderWithProviders(<FullscreenPlayerStatic onClose={onClose} />);
    fireEvent.click(getByLabelText('Close Fullscreen'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clicking an artist link closes the fullscreen player', () => {
    usePlayerStore.setState({
      currentTrack: makeTrack({
        artist: 'Primary feat. Guest',
        artistId: 'primary-id',
        artists: [{ id: 'primary-id', name: 'Primary' }, { id: 'guest-id', name: 'Guest' }],
      }),
    });
    const onClose = vi.fn();
    const { getByRole } = renderWithProviders(<FullscreenPlayerStatic onClose={onClose} />);
    fireEvent.click(getByRole('link', { name: 'Guest' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('publishes the foot height the lyrics overlay ends above', () => {
    usePlayerStore.setState({ currentTrack: makeTrack() });
    const { container } = renderWithProviders(<FullscreenPlayerStatic onClose={() => {}} />);

    // jsdom has no layout, so the value is 0px — what matters here is that the
    // measurement is wired up at all. Without it the overlay falls back to the
    // fixed reserve that made it sit on the title (issue #1546).
    const root = container.querySelector('.fsp') as HTMLElement;
    expect(root.style.getPropertyValue('--fsp-foot-h')).not.toBe('');
  });

  it('announces before opening the queue overlay', () => {
    usePlayerStore.setState({ currentTrack: makeTrack() });
    const onTransientOpen = vi.fn();
    window.addEventListener(TRANSIENT_UI_OPEN_EVENT, onTransientOpen);
    const { getByLabelText } = renderWithProviders(<FullscreenPlayerStatic onClose={() => {}} />);

    fireEvent.click(getByLabelText('Queue'));

    expect(onTransientOpen).toHaveBeenCalledTimes(1);
    window.removeEventListener(TRANSIENT_UI_OPEN_EVENT, onTransientOpen);
  });

  /**
   * Minimal keeps its bottom bar with the visualizer strip and opens the
   * lyrics as an overlay. Minimal Enhanced (`layout="band"`) is opt-in and
   * must not leak into it.
   */
  it('keeps the classic layout unless the band layout is asked for', () => {
    usePlayerStore.setState({ currentTrack: makeTrack() });
    const { container, getByLabelText } = renderWithProviders(<FullscreenPlayerStatic onClose={() => {}} />);

    expect(container.querySelector('.fsp')).not.toHaveClass('fsp--band');
    expect(container.querySelector('.fsp-stage')).toBeNull();
    expect(container.querySelector('.fsp-foot .fsp-info-row .fsp-title')).not.toBeNull();

    fireEvent.click(getByLabelText('Lyrics'));

    expect(container.querySelector('.fsp-lyrics-overlay')).not.toBeNull();
    expect(getByLabelText('Visualizer')).toBeInTheDocument();
  });

  it('puts the track info in the band and the lyrics in place of the visualizer', () => {
    usePlayerStore.setState({ currentTrack: makeTrack() });
    const { container, getByLabelText, queryByRole } = renderWithProviders(
      <FullscreenPlayerStatic onClose={() => {}} layout="band" />,
    );

    expect(container.querySelector('.fsp')).toHaveClass('fsp--band');
    expect(container.querySelector('.fsp-stage .fsp-center .fsp-title')).not.toBeNull();
    expect(container.querySelector('.fsp-stage .fsp-side')).toContainElement(getByLabelText('Visualizer'));
    // Waveform and controls share the dock below the band.
    const foot = container.querySelector('.fsp-foot') as HTMLElement;
    expect(foot.querySelector('.waveform-seek-container')).not.toBeNull();
    expect(foot.querySelector('.fsp-controls')).not.toBeNull();
    expect(foot.querySelector('.fsp-info-row')).toBeNull();

    fireEvent.click(getByLabelText('Lyrics'));

    expect(container.querySelector('.fsp-side .fsp-lyrics-panel')).not.toBeNull();
    expect(container.querySelector('.fsp-lyrics-overlay')).toBeNull();
    expect(queryByRole('region', { name: 'Visualizer' })).toBeNull();
  });

  /** The stylesheet collapses the band to one column when the side is empty. */
  it('leaves the side column empty while the fullscreen visualizer is off', () => {
    viz.enabled = false;
    usePlayerStore.setState({ currentTrack: makeTrack() });
    const { container } = renderWithProviders(<FullscreenPlayerStatic onClose={() => {}} layout="band" />);

    const side = container.querySelector('.fsp-stage .fsp-side') as HTMLElement;
    expect(side.childNodes).toHaveLength(0);
  });
});
