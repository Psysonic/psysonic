import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import type { OfflineDownloadCardData } from '@/features/offline/utils/offlineDownloadCards';
import { OfflineDownloadCard } from './OfflineDownloadCard';

vi.mock('@/cover/AlbumCoverArtImage', () => ({
  AlbumCoverArtImage: ({ coverArt }: { coverArt: string }) => <img alt="" src={coverArt} />,
}));

it('shows a queued card, then exposes completed-track progress when downloading starts', () => {
  const download: OfflineDownloadCardData = {
    key: 'server:album:a1', albumId: 'a1', albumName: 'Test album', pinKind: 'album',
    status: 'queued', queuedAt: 1, done: 0, total: 0,
  };
  const view = renderWithProviders(<OfflineDownloadCard download={download} />);
  expect(screen.getByText('Album · Queued')).toBeInTheDocument();
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();

  view.rerender(<OfflineDownloadCard download={{
    ...download, status: 'downloading', done: 2, total: 5, serverId: 'server', coverArt: 'cover-a1',
  }} />);
  expect(screen.getByRole('progressbar', { name: /Test album/ })).toHaveAttribute('value', '2');
  expect(screen.getByRole('progressbar')).toHaveAttribute('max', '5');
  expect(screen.getByAltText('')).toHaveAttribute('src', 'cover-a1');
});
