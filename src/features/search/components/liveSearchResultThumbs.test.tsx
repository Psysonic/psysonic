import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { CoverArtImage } from '@/cover/CoverArtImage';
import { LiveSearchSongThumb } from './liveSearchResultThumbs';

vi.mock('@/cover/CoverArtImage', () => ({ CoverArtImage: vi.fn(() => null) }));

const mockedCoverArtImage = vi.mocked(CoverArtImage);

function renderedCoverRef(albumId: string, coverArt: string) {
  render(
    <LiveSearchSongThumb
      song={{ id: 'song-1', albumId, coverArt, album: 'Album', artist: 'Artist' }}
    />,
  );
  return mockedCoverArtImage.mock.lastCall?.[0].coverRef;
}

describe('LiveSearchSongThumb', () => {
  beforeEach(() => {
    mockedCoverArtImage.mockClear();
  });

  it('fetches the Navidrome album cover instead of the per-track mf-* id', () => {
    expect(renderedCoverRef('2lsdR1ogDKiFcAD6Pcvk4f', 'mf-track_abc')).toMatchObject({
      cacheEntityId: '2lsdR1ogDKiFcAD6Pcvk4f',
      fetchCoverArtId: 'al-2lsdR1ogDKiFcAD6Pcvk4f_0',
    });
  });

  it('fetches the album cover by its own id when the album id names its kind', () => {
    const id = 'album:release-group:97d88d61-9e5a-4911-be31-333f4e5313c6';
    expect(renderedCoverRef(id, id)).toMatchObject({ cacheEntityId: id, fetchCoverArtId: id });
  });
});
