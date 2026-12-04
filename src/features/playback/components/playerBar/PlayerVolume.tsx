import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { TFunction } from 'i18next';

interface Props {
  volume: number;
  setVolume: (v: number) => void;
  premuteVolumeRef: React.MutableRefObject<number>;
  showVolPct: boolean;
  setShowVolPct: (v: boolean) => void;
  handleVolume: (e: React.ChangeEvent<HTMLInputElement>) => void;
  handleVolumeWheel: (e: React.WheelEvent<HTMLElement>) => void;
  volumeStyle: React.CSSProperties;
  inputId: string;
  /** 'menu' adds the --menu modifier to the outer section (used inside the
   *  overflow menu so the layout adapts). Defaults to no modifier. */
  sectionModifier?: 'menu';
  /** 'menu-only' adds the --menu-only modifier to the slider wrap, widening
   *  it when the menu is in volume-only mode. */
  wrapModifier?: 'menu-only';
  /**
   * The active hub player sets its volume with its own buttons (a phone or TV): the slider is
   * shown greyed out with a note instead of being usable.
   */
  volumeFixed?: boolean;
  t: TFunction;
}

export function PlayerVolume({
  volume, setVolume, premuteVolumeRef, showVolPct, setShowVolPct,
  handleVolume, handleVolumeWheel, volumeStyle, inputId,
  sectionModifier, wrapModifier, volumeFixed = false, t,
}: Props) {
  const sectionClass = `player-volume-section${sectionModifier ? ` player-volume-section--${sectionModifier}` : ''}${volumeFixed ? ' player-volume-section--fixed' : ''}`;
  const hintId = `${inputId}-fixed-hint`;
  const wrapClass = `player-volume-slider-wrap${wrapModifier ? ` player-volume-slider-wrap--${wrapModifier}` : ''}`;
  return (
    <div className={sectionClass}>
      <button
        className="player-btn player-btn-sm"
        disabled={volumeFixed}
        onClick={() => {
          if (volume === 0) {
            setVolume(premuteVolumeRef.current);
          } else {
            premuteVolumeRef.current = volume;
            setVolume(0);
          }
        }}
        aria-label={volume === 0 ? t('player.unmute') : t('player.mute')}
        data-tooltip={volume === 0 ? t('player.unmute') : t('player.mute')}
        style={{ color: 'var(--text-muted)', flexShrink: 0 }}
      >
        {volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
      <div className={wrapClass} onWheel={volumeFixed ? undefined : handleVolumeWheel}>
        {showVolPct && !volumeFixed && (
          <span className="player-volume-pct" style={{ left: `${volume * 100}%` }}>
            {Math.round(volume * 100)}%
          </span>
        )}
        <input
          type="range"
          id={inputId}
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={handleVolume}
          style={volumeStyle}
          aria-label={t('player.volume')}
          aria-describedby={volumeFixed ? hintId : undefined}
          disabled={volumeFixed}
          className="player-volume-slider"
          onMouseEnter={() => setShowVolPct(true)}
          onMouseLeave={() => setShowVolPct(false)}
        />
        {volumeFixed && (
          <span id={hintId} className="player-volume-fixed-hint">{t('player.hubVolumeOnDevice')}</span>
        )}
      </div>
    </div>
  );
}
