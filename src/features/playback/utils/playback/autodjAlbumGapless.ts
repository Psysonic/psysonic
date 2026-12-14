import type { QueueItemRef, Track } from '@/lib/media/trackTypes';
import type { AuthState } from '@/store/authStoreTypes';

type AlbumPosition = Pick<Track, 'id' | 'discNumber' | 'track'>;
type LoadAlbumPositions = (track: Track, ref: QueueItemRef) => Promise<AlbumPosition[]>;

let loadAlbumPositions: LoadAlbumPositions | undefined;
let discBoundaries: { key: string; successors: Map<string, string>; retryAfter: number } | undefined;

export function registerAutoDjAlbumPositionsLoader(loader: LoadAlbumPositions): void {
  loadAlbumPositions = loader;
}

export function isAutoDjAlbumGaplessEnabled(
  settings: Pick<AuthState, 'autodjAlbumGapless' | 'crossfadeEnabled' | 'crossfadeTrimSilence' | 'gaplessEnabled'>,
): boolean {
  return settings.autodjAlbumGapless && settings.crossfadeEnabled
    && settings.crossfadeTrimSilence && !settings.gaplessEnabled;
}

function isSameAlbum(
  current: Track,
  currentRef: QueueItemRef | undefined,
  next: Track,
  nextRef: QueueItemRef | undefined,
): currentRef is QueueItemRef {
  return Boolean(current.albumId && current.albumId === next.albumId
    && currentRef?.trackId === current.id && nextRef?.trackId === next.id
    && currentRef.serverId === nextRef.serverId);
}

export function isOrderedAlbumPair(
  current: Track,
  currentRef: QueueItemRef | undefined,
  next: Track,
  nextRef: QueueItemRef | undefined,
): boolean {
  if (current.id === next.id || !isSameAlbum(current, currentRef, next, nextRef)) return false;
  if (typeof current.track !== 'number' || !Number.isInteger(current.track) || current.track < 1) return false;

  const currentDisc = current.discNumber || 1;
  const nextDisc = next.discNumber || 1;
  if (currentDisc === nextDisc) return next.track === current.track + 1;
  if (nextDisc <= currentDisc || next.track !== 1) return false;

  const key = JSON.stringify([currentRef.serverId, current.albumId]);
  return discBoundaries?.key === key && discBoundaries.successors.get(current.id) === next.id;
}

/** An original album list is needed to verify the last track on a disc. */
export function prepareAlbumDiscBoundaries(
  current: Track,
  currentRef: QueueItemRef | undefined,
  next: Track,
  nextRef: QueueItemRef,
): void {
  if (!loadAlbumPositions || (next.discNumber || 1) <= (current.discNumber || 1) || next.track !== 1
    || !isSameAlbum(current, currentRef, next, nextRef)) return;
  const key = JSON.stringify([currentRef.serverId, current.albumId]);
  if (discBoundaries?.key === key && Date.now() < discBoundaries.retryAfter) return;

  const entry = { key, successors: new Map<string, string>(), retryAfter: Infinity };
  discBoundaries = entry;
  void loadAlbumPositions(current, currentRef).then(positions => {
    if (!positions.length) {
      entry.retryAfter = Date.now() + 60_000;
      return;
    }
    const ordered = [...positions].sort((a, b) =>
      (a.discNumber || 1) - (b.discNumber || 1) || (a.track || 0) - (b.track || 0));
    for (let i = 1; i < ordered.length; i++) {
      const previous = ordered[i - 1];
      const following = ordered[i];
      if ((previous.discNumber || 1) < (following.discNumber || 1) && following.track === 1) {
        entry.successors.set(previous.id, following.id);
      }
    }
  }).catch(() => { entry.retryAfter = Date.now() + 60_000; });
}
