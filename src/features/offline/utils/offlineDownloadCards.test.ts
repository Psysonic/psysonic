import { expect, it } from 'vitest';
import type { DownloadJob, OfflinePinQueueEntry } from '@/features/offline/store/offlineJobStore';
import { offlineDownloadCards } from './offlineDownloadCards';

it('projects queued pins in order and counts successful tracks for the matching server and type', () => {
  const active: OfflinePinQueueEntry = {
    albumId: 'same', albumName: 'First', pinKind: 'album', status: 'downloading', queuedAt: 1, serverId: 'uuid', downloadId: 'download',
    trackProgress: { alreadyDownloaded: 4, total: 7 },
  };
  const queued: OfflinePinQueueEntry = {
    ...active, albumName: 'Second', pinKind: 'playlist', status: 'queued', queuedAt: 2, downloadId: undefined, trackProgress: undefined,
  };
  const job: DownloadJob = {
    albumId: 'same', albumName: 'First', trackId: 't1', trackTitle: 'Track', trackIndex: 0,
    totalTracks: 3, status: 'done', downloadId: 'download', serverId: 'index', pinKind: 'album',
  };
  const cards = offlineDownloadCards([active, queued], [
    job,
    { ...job, trackId: 't2', status: 'downloading' },
    { ...job, trackId: 't3', status: 'error' },
    { ...job, serverId: 'other', downloadId: 'other-download' },
    { ...job, serverId: 'uuid', downloadId: 'older-download', totalTracks: 99 },
  ], id => id === 'uuid' ? 'index' : id);
  expect(cards).toEqual([
    { ...active, key: 'index:album:same', done: 5, total: 7 },
    { ...queued, key: 'index:playlist:same', done: 0, total: 0 },
  ]);
});

it('shows a single card for aliased pins and prefers the active transfer', () => {
  const queued: OfflinePinQueueEntry = {
    albumId: 'a', albumName: 'Album', pinKind: 'album', status: 'queued', queuedAt: 1, serverId: 'uuid',
  };
  const active: OfflinePinQueueEntry = {
    ...queued, coverArt: 'cover', status: 'downloading', queuedAt: 2, serverId: 'index', downloadId: 'new',
  };
  const resolve = (id: string) => id === 'uuid' ? 'index' : id;
  const expected = [{ ...active, key: 'index:album:a', done: 0, total: 0 }];
  expect(offlineDownloadCards([queued, active], [], resolve)).toEqual(expected);
  expect(offlineDownloadCards([active, queued], [], resolve)).toEqual(expected);
});
