import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getCachedBlob: vi.fn(),
  swatchesFromObjectUrl: vi.fn(),
}));

vi.mock('@/cover/imageCache', () => ({ getCachedBlob: mocks.getCachedBlob }));
vi.mock('@/features/visualizer/utils/coverPalette', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/visualizer/utils/coverPalette')>()),
  swatchesFromObjectUrl: mocks.swatchesFromObjectUrl,
}));

import { useVisualizerPalette } from './useVisualizerPalette';
import type { CoverSwatches } from '@/features/visualizer/utils/coverPalette';

const SWATCHES: CoverSwatches = {
  dominant: [200, 40, 40],
  secondary: [40, 40, 200],
  accent: [240, 200, 20],
  neutral: false,
};

beforeEach(() => {
  mocks.getCachedBlob.mockReset();
  mocks.swatchesFromObjectUrl.mockReset();
});

describe('useVisualizerPalette', () => {
  /**
   * On-disk cover tiers are `asset:` URLs. WebKitGTK cannot fetch them into a
   * blob, so the cover cache hands back nothing; the colours must then come
   * from loading the URL as a CORS image, not from the theme.
   */
  it('reads the cover colours from the image itself when no blob comes back', async () => {
    mocks.getCachedBlob.mockResolvedValue(null);
    mocks.swatchesFromObjectUrl.mockResolvedValue(SWATCHES);

    renderHook(() => useVisualizerPalette('asset://localhost/cover-a.jpg', 'cover-a', 'album'));

    await waitFor(() => expect(mocks.swatchesFromObjectUrl).toHaveBeenCalledWith(
      'asset://localhost/cover-a.jpg',
      'anonymous',
    ));
  });

  it('tries the image again on the next mount when loading it failed', async () => {
    mocks.getCachedBlob.mockResolvedValue(null);
    mocks.swatchesFromObjectUrl.mockResolvedValue(null);

    const first = renderHook(() => useVisualizerPalette('asset://localhost/cover-b.jpg', 'cover-b', 'album'));
    await waitFor(() => expect(mocks.swatchesFromObjectUrl).toHaveBeenCalledTimes(1));
    first.unmount();

    renderHook(() => useVisualizerPalette('asset://localhost/cover-b.jpg', 'cover-b', 'album'));
    await waitFor(() => expect(mocks.swatchesFromObjectUrl).toHaveBeenCalledTimes(2));
  });

  it('remembers a cover without usable colour when it came from the cache', async () => {
    mocks.getCachedBlob.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    mocks.swatchesFromObjectUrl.mockResolvedValue(null);

    const first = renderHook(() => useVisualizerPalette('https://x.test/cover-c.jpg', 'cover-c', 'album'));
    await waitFor(() => expect(mocks.swatchesFromObjectUrl).toHaveBeenCalledTimes(1));
    first.unmount();

    renderHook(() => useVisualizerPalette('https://x.test/cover-c.jpg', 'cover-c', 'album'));
    // Give a second run the chance to start; it must not.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mocks.getCachedBlob).toHaveBeenCalledTimes(1);
  });
});
