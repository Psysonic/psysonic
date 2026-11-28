import { usePlayerStore } from '@/features/playback/store/playerStore';
import { resolveQueueTrack } from '@/features/playback/store/queueTrackView';
import type { MiniSyncPayload } from '@/features/miniPlayer/utils/miniPlayerBridge';
import { toMini } from '@/features/miniPlayer/utils/miniTrackInfo';

export { toMini } from '@/features/miniPlayer/utils/miniTrackInfo';

/** Half-width of the mini initial-snapshot queue window (matches the bridge). */
const MINI_SNAPSHOT_HALF = 100;

export const COLLAPSED_SIZE = { w: 340, h: 260 };
export const EXPANDED_SIZE  = { w: 340, h: 500 };
// Minimum window dimensions per state. When the queue is open the floor must
// keep at least two queue rows visible; a stricter min would let the user
// collapse the queue area to nothing while it's still toggled on.
export const COLLAPSED_MIN  = { w: 320, h: 240 };
export const EXPANDED_MIN   = { w: 320, h: 340 };

/**
 * The size the mini window is meant to have for the current mode — used to
 * snap it back after it was stretched (a window manager zone, a drag).
 */
export function defaultMiniSize(queueOpen: boolean) {
  return queueOpen
    ? { size: EXPANDED_SIZE, min: EXPANDED_MIN }
    : { size: COLLAPSED_SIZE, min: COLLAPSED_MIN };
}

// Persist the expanded-window height so reopening the queue restores the
// user's preferred size instead of snapping back to EXPANDED_SIZE.h.
export const EXPANDED_H_KEY = 'psysonic_mini_expanded_h';
export function readStoredExpandedHeight(): number {
  try {
    const raw = localStorage.getItem(EXPANDED_H_KEY);
    if (raw) {
      const n = parseInt(raw, 10);
      if (Number.isFinite(n) && n >= EXPANDED_MIN.h) return n;
    }
  } catch { /* ignore: best-effort */ }
  return EXPANDED_SIZE.h;
}

// Persist whether the queue panel was open so the next launch restores
// the same state. Same scope as the height: localStorage of the mini
// webview (shared across mini sessions, separate from the main store).
export const QUEUE_OPEN_KEY = 'psysonic_mini_queue_open';
export function readQueueOpen(): boolean {
  try { return localStorage.getItem(QUEUE_OPEN_KEY) === '1'; } catch { return false; }
}

/**
 * Hydrate from the persisted playerStore so initial paint shows real content
 * instead of "—" while we wait for the mini:sync event from the main window.
 * The persisted state covers the cold-start window (webview boot + bundle).
 */
export function initialSnapshot(): MiniSyncPayload {
  try {
    const s = usePlayerStore.getState();
    // Thin-state: resolve a window around the index (resolver cache →
    // placeholder), remapping queueIndex like the live bridge snapshot.
    const idx = s.queueIndex ?? 0;
    const start = Math.max(0, idx - MINI_SNAPSHOT_HALF);
    const windowed = (s.queueItems ?? [])
      .slice(start, idx + MINI_SNAPSHOT_HALF + 1)
      .map(r => resolveQueueTrack(r));
    return {
      track: s.currentTrack ? toMini(s.currentTrack) : null,
      queue: windowed.map(toMini),
      queueIndex: idx - start,
      queueServerId: s.queueServerId ?? null,
      isPlaying: s.isPlaying,
      volume: s.volume ?? 1,
      gaplessEnabled: false,
      crossfadeEnabled: false,
      crossfadeSecs: 3,
      crossfadeTrimSilence: false,
      infiniteQueueEnabled: false,
      isMobile: false,
      hub: null,
    };
  } catch {
    return {
      track: null, queue: [], queueIndex: 0, queueServerId: null, isPlaying: false,
      volume: 1, gaplessEnabled: false, crossfadeEnabled: false,
      crossfadeSecs: 3, crossfadeTrimSilence: false,
      infiniteQueueEnabled: false, isMobile: false, hub: null,
    };
  }
}
