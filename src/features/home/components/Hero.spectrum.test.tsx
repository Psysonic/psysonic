import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { latestIntersectionObserver, latestResizeObserver } from '@/test/mocks/browser';
import { sampleEmptyAlbum } from '@/test/mocks/subsonic';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { useThemeStore } from '@/store/themeStore';
import Hero from './Hero';

vi.mock('@/features/home/hooks/useHeroTitleFit', () => ({ useHeroTitleFit: () => {} }));
vi.mock('@/cover/useLibraryCoverRef', () => ({ useAlbumCoverRef: () => null }));
// Mounting this wrapper is what starts the download, so a synchronous stand-in
// makes "never mounted" mean "never requested" without waiting for a chunk.
vi.mock('@/features/visualizer/components/LazyVisualizerCanvas', () => ({
  default: ({ mode, artUrl }: { mode?: string; artUrl: string }) => (
    <canvas data-testid="spectrum" data-mode={mode} data-art={artUrl} />
  ),
}));

const heroCss = readFileSync(resolve('src/styles/components/hero.css'), 'utf8');
const themeOptIn = '.hero > .hero-spectrum { display: block; }';
const styles = document.createElement('style');
const initialPlayer = usePlayerStore.getState();
const initialBackdrop = useThemeStore.getState().backdrops.mainstageHero.enabled;

function setTheme(optIn: boolean): void {
  styles.textContent = heroCss + (optIn ? themeOptIn : '');
}

function mountHero({ optIn, backdrop = true }: { optIn: boolean; backdrop?: boolean }) {
  setTheme(optIn);
  useThemeStore.getState().setBackdropEnabled('mainstageHero', backdrop);
  renderWithProviders(<Hero albums={[sampleEmptyAlbum]} />);
  const hero = screen.getByRole('banner');
  const slot = hero.querySelector<HTMLElement>(':scope > .hero-spectrum')!;
  const slotObserver = latestIntersectionObserver()!;
  expect(slotObserver.observe).toHaveBeenCalledWith(slot);
  // Bring the hero itself into view, which is what mounts its backdrop.
  Object.defineProperty(hero, 'clientHeight', { configurable: true, value: 360 });
  act(() => latestResizeObserver()!.emit());
  act(() => latestIntersectionObserver()!.emit(true));
  expect(hero.querySelector('.hero-overlay') !== null).toBe(backdrop);
  return { slot, slotObserver };
}

describe('Hero spectrum slot', () => {
  beforeEach(() => {
    document.head.append(styles);
    usePlayerStore.setState({ isPlaying: true, isFullscreenOpen: false });
  });

  afterEach(() => {
    styles.remove();
    useThemeStore.getState().setBackdropEnabled('mainstageHero', initialBackdrop);
    usePlayerStore.setState({
      isPlaying: initialPlayer.isPlaying,
      isFullscreenOpen: initialPlayer.isFullscreenOpen,
    });
  });

  it('stays an empty hidden element unless the theme displays it', () => {
    const { slot, slotObserver } = mountHero({ optIn: false });
    expect(getComputedStyle(slot).display).toBe('none');
    act(() => slotObserver.emit(true));
    expect(slot).toBeEmptyDOMElement();
  });

  it.each([true, false])('draws theme-coloured bars during playback with backdrop=%s', backdrop => {
    const { slot, slotObserver } = mountHero({ optIn: true, backdrop });
    act(() => slotObserver.emit(true));
    const canvas = screen.getByTestId('spectrum');
    expect(slot.querySelector('.hero-spectrum-display')).toContainElement(canvas);
    expect(canvas).toHaveAttribute('data-mode', 'bars');
    expect(canvas).toHaveAttribute('data-art', '');
  });

  it('keeps the display but drops the canvas while playback is paused', () => {
    const { slot, slotObserver } = mountHero({ optIn: true });
    act(() => usePlayerStore.setState({ isPlaying: false }));
    act(() => slotObserver.emit(true));
    expect(slot.querySelector('.hero-spectrum-display')).toBeEmptyDOMElement();
    act(() => usePlayerStore.setState({ isPlaying: true }));
    expect(screen.getByTestId('spectrum')).toBeInTheDocument();
    act(() => usePlayerStore.setState({ isPlaying: false }));
    expect(screen.queryByTestId('spectrum')).toBeNull();
  });

  it('drops the canvas while the fullscreen player covers the hero', () => {
    const { slotObserver } = mountHero({ optIn: true });
    act(() => slotObserver.emit(true));
    act(() => usePlayerStore.setState({ isFullscreenOpen: true }));
    expect(screen.queryByTestId('spectrum')).toBeNull();
    act(() => usePlayerStore.setState({ isFullscreenOpen: false }));
    expect(screen.getByTestId('spectrum')).toBeInTheDocument();
  });

  it('follows a theme switch and scrolling during playback', () => {
    const { slot, slotObserver } = mountHero({ optIn: false });
    setTheme(true);
    act(() => slotObserver.emit(true));
    expect(screen.getByTestId('spectrum')).toBeInTheDocument();
    act(() => slotObserver.emit(false));
    expect(slot).toBeEmptyDOMElement();
  });
});
