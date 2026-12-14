import { expect, it, vi } from 'vitest';
import { makeTrack } from '@/test/helpers/factories';
import {
  isOrderedAlbumPair,
  prepareAlbumDiscBoundaries,
  registerAutoDjAlbumPositionsLoader,
} from './autodjAlbumGapless';

it('confirms a disc change only from the last original track of the first disc', async () => {
  const skipped = makeTrack({ albumId: 'double', discNumber: 1, track: 8 });
  const last = makeTrack({ albumId: 'double', discNumber: 1, track: 9 });
  const next = makeTrack({ albumId: 'double', discNumber: 2, track: 1 });
  const ref = (trackId: string) => ({ serverId: 'server', trackId });
  const load = vi.fn(async () => [next, last, skipped]);
  registerAutoDjAlbumPositionsLoader(load);

  prepareAlbumDiscBoundaries(skipped, ref(skipped.id), next, ref(next.id));
  prepareAlbumDiscBoundaries(last, ref(last.id), next, ref(next.id));
  expect(isOrderedAlbumPair(last, ref(last.id), next, ref(next.id))).toBe(false);
  await Promise.resolve();

  expect(load).toHaveBeenCalledTimes(1);
  expect(isOrderedAlbumPair(last, ref(last.id), next, ref(next.id))).toBe(true);
  expect(isOrderedAlbumPair(skipped, ref(skipped.id), next, ref(next.id))).toBe(false);
  expect(isOrderedAlbumPair(last, ref(last.id), next, { ...ref(next.id), serverId: 'other' })).toBe(false);
});
