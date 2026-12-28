import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Download, Pause, Play, X } from 'lucide-react';
import { savePngBlob } from '@/lib/dom/saveCanvasPng';
import { showToast } from '@/lib/dom/toast';
import { usableLocale } from '@/lib/format/localeTag';
import type { YearRecapData } from '@/features/stats/hooks/useYearRecapData';
import RecapSlideView from '@/features/stats/components/RecapSlideView';
import { nextFunFact } from '@/features/stats/utils/recapSlides/funFacts';
import { buildRecapSlides, type RecapSlide } from '@/features/stats/utils/recapSlides/model';
import { renderRecapSlideBlob } from '@/features/stats/utils/recapSlides/render';

/** How long each slide stays before the story moves on by itself. */
export const SLIDE_DURATION_MS = 7000;
/** A press longer than this is a hold (pause), not a tap (navigate). */
const HOLD_MS = 250;

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

interface Props {
  data: YearRecapData;
  onClose: () => void;
}

/**
 * Rewind as a slide story: one topic per 9:16 slide, then an overview where
 * every slide can be saved as its own image. Slides advance by themselves
 * like a story (paused from the start with reduced motion); the pause button,
 * Space or holding a slide stops it. Navigation by buttons, arrow keys, swipe
 * (native scroll snapping) or a tap on the left/right of a slide.
 */
export default function YearRecapStory({ data, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const locale = usableLocale(i18n.resolvedLanguage ?? i18n.language) ?? 'en';
  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [funFact] = useState(() => nextFunFact(data.recap.totalListenedSec));
  const [index, setIndex] = useState(0);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const [holding, setHolding] = useState(false);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const pressStartRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);

  const slides = useMemo<RecapSlide[]>(
    () => buildRecapSlides(data, { t, locale, funFact }),
    [data, t, locale, funFact],
  );
  const total = slides.length + 1;
  const onOverview = index >= slides.length;
  const current = Math.min(index, total - 1);
  const currentName = onOverview ? t('statistics.recapOverviewName') : slides[current].name;
  const running = playing && !holding && !hidden && !onOverview;

  const scrollToSlide = useCallback((i: number, instant = false) => {
    const track = trackRef.current;
    const child = track?.children[i] as HTMLElement | undefined;
    if (!track || !child) return;
    track.scrollTo({ left: child.offsetLeft, behavior: instant ? 'auto' : undefined });
  }, []);

  const go = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(total - 1, next));
      setIndex(clamped);
      if (clamped < slides.length) scrollToSlide(clamped);
    },
    [total, slides.length, scrollToSlide],
  );

  // Coming back from the overview remounts the track at slide 0 — jump to the last slide.
  useEffect(() => {
    if (!onOverview) scrollToSlide(index, true);
    // Only when the track appears again, not on every swipe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOverview]);

  useEffect(() => {
    (onOverview ? rootRef.current?.querySelector<HTMLElement>('.year-recap-overview') : trackRef.current)?.focus();
  }, [onOverview]);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const onButton = e.target instanceof HTMLElement && e.target.closest('button') !== null;
      if (e.key === 'Escape') onClose();
      else if (e.key === ' ' && !onButton && !onOverview) setPlaying(p => !p);
      else if (e.key === 'ArrowRight') go(current + 1);
      else if (e.key === 'ArrowLeft') go(current - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, go, current, onOverview]);

  const onTrackScroll = () => {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    const i = Math.round(track.scrollLeft / track.clientWidth);
    if (i !== index && i < slides.length) setIndex(i);
  };

  const onPressStart = () => {
    pressStartRef.current = performance.now();
    setHolding(true);
  };
  const onPressEnd = () => {
    if (pressStartRef.current !== null) {
      suppressClickRef.current = performance.now() - pressStartRef.current > HOLD_MS;
    }
    pressStartRef.current = null;
    setHolding(false);
  };

  const onTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    go(e.clientX - rect.left < rect.width / 3 ? current - 1 : current + 1);
  };

  const saveSlide = async (slide: RecapSlide, position: number) => {
    if (savingKey) return;
    setSavingKey(slide.key);
    try {
      const blob = await renderRecapSlideBlob(slide);
      await savePngBlob(blob, `psysonic-rewind-${data.year}-${position}-${slide.key}.png`, {
        dialogTitle: t('statistics.exportSave'),
        savedToast: t('statistics.exportSaved'),
        failedToast: t('statistics.exportSaveFailed'),
      });
    } catch (err) {
      console.error('[rewind-export] render failed', err);
      showToast(t('statistics.exportSaveFailed'), 3200, 'error');
    } finally {
      setSavingKey(null);
    }
  };

  return createPortal(
    <div
      ref={rootRef}
      className="year-recap-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t('statistics.recapCardTitle', { year: data.year })}
    >
      <button
        type="button"
        className="btn btn-surface year-recap-close"
        onClick={onClose}
        aria-label={t('statistics.recapClose')}
      >
        <X size={18} />
      </button>

      {onOverview ? (
        <section className="year-recap-overview" tabIndex={-1} aria-labelledby="year-recap-overview-title">
          <h2 id="year-recap-overview-title">{t('statistics.recapFinaleTitle', { year: data.year })}</h2>
          <p>{t('statistics.recapOverviewTitle')}</p>
          <ul className="year-recap-sheet">
            {slides.map((slide, i) => (
              <li key={slide.key}>
                <div className="year-recap-thumb" aria-hidden="true">
                  <RecapSlideView slide={slide} />
                </div>
                <span className="year-recap-thumb-caption">{`${i + 1} · ${slide.name}`}</span>
                <button
                  type="button"
                  className="btn btn-surface"
                  onClick={() => saveSlide(slide, i + 1)}
                  disabled={savingKey !== null}
                  aria-label={t('statistics.recapSaveSlideAria', { name: slide.name })}
                >
                  <Download size={16} />
                  {savingKey === slide.key ? t('statistics.exportSaving') : t('statistics.recapShareCta')}
                </button>
              </li>
            ))}
          </ul>
          <p className="year-recap-thumb-caption" style={{ marginTop: '1.25rem' }}>{t(data.source === 'hub' ? 'statistics.recapPrivacyHub' : 'statistics.recapPrivacy')}</p>
        </section>
      ) : (
        <div className="year-recap-frame">
          <div className="year-recap-progress" aria-hidden="true">
            {Array.from({ length: total }, (_, i) => (
              <span key={i}>
                {i < current ? <i className="is-full" /> : null}
                {i === current ? (
                  <i
                    // Remount per slide so the fill restarts after any jump.
                    key={`fill-${current}`}
                    className="is-filling"
                    style={{
                      animationDuration: `${SLIDE_DURATION_MS}ms`,
                      animationPlayState: running ? 'running' : 'paused',
                    }}
                    onAnimationEnd={() => go(current + 1)}
                  />
                ) : null}
              </span>
            ))}
          </div>
          <div
            ref={trackRef}
            className="year-recap-track"
            tabIndex={0}
            role="region"
            aria-label={t('statistics.recapCardTitle', { year: data.year })}
            onScroll={onTrackScroll}
            onClick={onTrackClick}
            onPointerDown={onPressStart}
            onPointerUp={onPressEnd}
            onPointerCancel={onPressEnd}
            onPointerLeave={() => holding && onPressEnd()}
          >
            {slides.map((slide, i) => (
              <div
                key={slide.key}
                className="recap-slide"
                role="group"
                aria-label={`${t('statistics.recapPosition', { current: i + 1, total })}: ${slide.name}`}
                aria-hidden={i !== current}
              >
                <RecapSlideView slide={slide} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="year-recap-nav">
        <button
          type="button"
          className="btn btn-surface"
          onClick={() => go(current - 1)}
          disabled={current === 0}
          aria-label={t('statistics.recapPrev')}
        >
          <ChevronLeft size={18} />
          {t('statistics.recapPrev')}
        </button>
        <span className="year-recap-position" aria-live={running ? 'off' : 'polite'}>
          {`${t('statistics.recapPosition', { current: current + 1, total })} · ${currentName}`}
        </span>
        {!onOverview ? (
          <button
            type="button"
            className="btn btn-surface year-recap-playpause"
            onClick={() => setPlaying(p => !p)}
            aria-label={playing ? t('statistics.recapPause') : t('statistics.recapPlay')}
            data-tooltip={playing ? t('statistics.recapPause') : t('statistics.recapPlay')}
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => go(current + 1)}
          disabled={onOverview}
          aria-label={t('statistics.recapNext')}
        >
          {t('statistics.recapNext')}
          <ChevronRight size={18} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
