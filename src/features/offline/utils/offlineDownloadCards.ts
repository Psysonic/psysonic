import type { DownloadJob, FailedOfflinePin, OfflinePinQueueEntry } from '@/features/offline/store/offlineJobStore';

export type OfflineDownloadCardData = (OfflinePinQueueEntry | FailedOfflinePin) & {
  key: string;
  done: number;
  total: number;
};

export function offlinePinCardKey(serverKey: string, kind: OfflinePinQueueEntry['pinKind'], id: string): string {
  return `${serverKey}:${kind}:${id}`;
}

export function offlineDownloadCards(
  pins: (OfflinePinQueueEntry | FailedOfflinePin)[],
  jobs: DownloadJob[],
  resolveServer: (id: string) => string,
): OfflineDownloadCardData[] {
  const progress = new Map<string, { completed: Set<string>; total: number }>();
  for (const job of jobs) {
    const count = progress.get(job.downloadId) ?? { completed: new Set<string>(), total: job.totalTracks };
    if (job.status === 'done') count.completed.add(job.trackId);
    progress.set(job.downloadId, count);
  }
  const cards = new Map<string, OfflineDownloadCardData>();
  for (const pin of pins) {
    const key = offlinePinCardKey(resolveServer(pin.serverId ?? ''), pin.pinKind, pin.albumId);
    const existing = cards.get(key);
    if (existing && (pin.status === 'failed' || existing.status === 'downloading' || existing.status === pin.status)) continue;
    const count = pin.downloadId ? progress.get(pin.downloadId) : undefined;
    const total = pin.trackProgress?.total ?? count?.total ?? 0;
    const done = (pin.trackProgress?.alreadyDownloaded ?? 0) + (count?.completed.size ?? 0);
    cards.set(key, { ...pin, key, done, total });
  }
  return [...cards.values()];
}
