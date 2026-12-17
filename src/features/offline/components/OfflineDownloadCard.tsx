import { HardDriveDownload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AlbumCoverArtImage } from '@/cover/AlbumCoverArtImage';
import { coverServerScopeForOwnerServerId } from '@/cover/serverScope';
import type { OfflineDownloadCardData } from '@/features/offline/utils/offlineDownloadCards';
import { dismissFailedOfflinePin, retryFailedOfflinePin } from '@/features/offline/utils/offlinePinQueue';

export function OfflineDownloadCard({ download, serverName }: { download: OfflineDownloadCardData; serverName?: string }) {
  const { t } = useTranslation();
  const queued = download.status === 'queued';
  const status = queued ? t('connection.offlineDownloadQueued') : download.status === 'failed'
    ? t('albums.offlineFailed', { name: download.albumName }) : t('common.downloading');
  return (
    <article className="album-card card offline-library-card offline-download-card">
      <div className="album-card-cover offline-download-card-cover">
        {download.coverArt && download.serverId ? (
          <AlbumCoverArtImage
            albumId={download.albumId}
            coverArt={download.coverArt}
            serverScope={coverServerScopeForOwnerServerId(download.serverId)}
            displayCssPx={300}
            surface="dense"
            alt=""
            loading="lazy"
          />
        ) : <HardDriveDownload size={36} aria-hidden="true" />}
      </div>
      <div className="album-card-info">
        <p className="album-card-title truncate" title={download.albumName}>{download.albumName}</p>
        <p className="offline-library-tracks">{t(`shared.shareType.${download.pinKind}`)} · {status}</p>
        {serverName && <p className="offline-library-server truncate">{serverName}</p>}
        {!queued && download.total > 0 && (
          <>
            <progress aria-label={`${download.albumName} — ${status}`} value={download.done} max={download.total} />
            <p className="offline-library-tracks">
              {download.done} / {t('albumDetail.tracksCount', { n: download.total })}
            </p>
          </>
        )}
        {download.status === 'failed' && (
          <div className="offline-library-card-meta">
            <button type="button" className="offline-library-enqueue" onClick={() => retryFailedOfflinePin(download)}>
              {t('connection.retry')}
            </button>
            <button type="button" className="offline-library-enqueue" onClick={() => dismissFailedOfflinePin(download)}>
              {t('common.close')}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
