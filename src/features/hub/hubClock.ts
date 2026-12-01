import { usePlayerStore, remotePlayback } from '@/features/playback';

// Local playback clock. The position we REPORT must be the true local position.
// The shared progress snapshot can be stale right after a handoff (and in remote
// mode it carries the other device's position), so we keep our own clock that is
// only moved by trusted events: real engine ticks, seeks, pause/resume, track changes.
//
// `live` = real engine ticks are flowing. Until the first tick after a resume or seek,
// the audio may still be loading, so the clock must NOT advance (that was the
// "few seconds ahead after a quick switch" drift).
let clock = { sec: 0, at: Date.now(), playing: false, live: false };
let tickGuardUntil = 0; // ignore stale pre-seek ticks briefly after a seek/handoff
let emittingMine = false;

export const clockNow = () => clock.sec + (clock.playing && clock.live ? (Date.now() - clock.at) / 1000 : 0);
export const setClock = (sec: number, playing = usePlayerStore.getState().isPlaying) => {
  clock = { sec: Math.max(0, sec), at: Date.now(), playing, live: false };
};

/** Playback started or stopped here: freeze at the true pause position, or run again (not live until a real tick). */
export function clockPlayingChanged(playing: boolean) {
  clock = playing
    ? { sec: clock.sec, at: Date.now(), playing: true, live: false }
    : { sec: clockNow(), at: Date.now(), playing: false, live: false };
}

/** Ignore engine ticks far from the clock for `ms` (they still show the position before a seek or handoff). */
export function guardTicks(ms: number) {
  tickGuardUntil = Date.now() + ms;
}

/**
 * A real engine tick. Returns null when it was ignored as stale, otherwise whether the clock was
 * already live before it.
 */
export function takeEngineTick(currentTime: number, playing: boolean): { wasLive: boolean } | null {
  if (Date.now() < tickGuardUntil && Math.abs(currentTime - clock.sec) > 1.5) return null;
  const wasLive = clock.live;
  clock = { sec: currentTime, at: Date.now(), playing, live: true };
  return { wasLive };
}

/** True while emitMine writes to the shared progress clock (so its listeners can skip our own write). */
export const isEmittingMine = () => emittingMine;

/** Write to the shared progress clock (waveform / time display) without feeding it back into ours. */
export function emitMine(sec: number, durationSec: number, buffered = 1) {
  emittingMine = true;
  try {
    remotePlayback.emitProgress(sec, durationSec > 0 ? sec / durationSec : 0, buffered);
  } finally {
    emittingMine = false;
  }
}
