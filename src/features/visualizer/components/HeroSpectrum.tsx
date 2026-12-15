import { useEffect, useRef, useState } from 'react';
import { usePlayerStore } from '@/features/playback';
import VisualizerCanvas from '@/features/visualizer/components/LazyVisualizerCanvas';

/**
 * Subscribes to playback only while the slot is on screen. A paused player and
 * the fullscreen player, which covers the hero, both release the canvas and
 * with it the spectrum feed. No cover is passed, so the bars take their colours
 * from the active theme.
 */
function PlayingBars(): React.ReactElement | null {
  const active = usePlayerStore(s => s.isPlaying && !s.isFullscreenOpen);
  if (!active) return null;
  return <VisualizerCanvas artUrl="" artKey="" mode="bars" />;
}

/**
 * Optional spectrum slot in the Mainstage hero. The app ships it hidden
 * (`display: none` in hero.css) and a theme opts in by displaying it. An
 * element without a layout box never intersects, so for every other theme this
 * stays one empty div: no canvas, no renderer download and no FFT in Rust.
 * Showing or hiding it on a live theme switch is reported by the same observer.
 */
export default function HeroSpectrum(): React.ReactElement {
  const slotRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      setVisible(
        entry.isIntersecting
        && entry.intersectionRatio > 0
        && getComputedStyle(slot).display !== 'none',
      );
    }, { threshold: 0.001 });
    observer.observe(slot);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={slotRef} className="hero-spectrum" aria-hidden="true">
      {visible && (
        <div className="hero-spectrum-display">
          <PlayingBars />
        </div>
      )}
    </div>
  );
}
