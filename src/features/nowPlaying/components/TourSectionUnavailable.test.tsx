/**
 * The tour section disappears when the tour-date source gives no usable
 * answer (#1882), and "No upcoming shows" stays reserved for a real empty
 * answer. Covers both surfaces: the queue info tab and the Now Playing card.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';
import { resetAuthStore } from '@/test/helpers/storeReset';
import { useAuthStore } from '@/store/authStore';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import NowPlayingInfo from '@/features/nowPlaying/components/NowPlayingInfo';
import TourCard from '@/features/nowPlaying/components/TourCard';
import { fetchBandsintownEvents } from '@/lib/api/bandsintown';

vi.mock('@/lib/api/subsonicArtists', () => ({
  getArtistInfoForServer: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/api/subsonicLibrary', () => ({
  getSongForServer: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/api/bandsintown', () => ({
  fetchBandsintownEvents: vi.fn(),
}));

beforeEach(() => {
  resetAuthStore();
  useAuthStore.getState().setEnableBandsintown(true);
  usePlayerStore.setState({
    currentTrack: { id: 't1', title: 'Song', artist: 'Artist' },
  } as never);
  vi.mocked(fetchBandsintownEvents).mockReset();
});

describe('queue info tab tour section', () => {
  it('is hidden when the source is unavailable', async () => {
    vi.mocked(fetchBandsintownEvents).mockResolvedValue(null);
    const { container } = renderWithProviders(<NowPlayingInfo />);

    await waitFor(() => expect(fetchBandsintownEvents).toHaveBeenCalledWith('Artist'));
    await waitFor(() => expect(container.textContent).not.toContain('On tour'));
    expect(container.textContent).not.toContain('No upcoming shows');
    // The rest of the panel keeps rendering; only the tour section is gone.
    expect(container.querySelector('.np-info-artist')).not.toBeNull();
  });

  it('says "No upcoming shows" for a real empty answer', async () => {
    vi.mocked(fetchBandsintownEvents).mockResolvedValue([]);
    const { container } = renderWithProviders(<NowPlayingInfo />);

    await waitFor(() => expect(container.textContent).toContain('No upcoming shows'));
    expect(container.textContent).toContain('On tour');
  });
});

describe('Now Playing tour card', () => {
  const baseProps = {
    artistName: 'Artist',
    enabled: true,
    loading: false,
    events: [],
    onEnable: () => {},
  };

  it('renders nothing when the source is unavailable', () => {
    const { container } = renderWithProviders(<TourCard {...baseProps} unavailable />);
    expect(container.querySelector('.np-dash-card')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('shows "No upcoming shows" for a real empty answer', () => {
    const { container } = renderWithProviders(<TourCard {...baseProps} />);
    expect(container.textContent).toContain('No upcoming shows');
  });

  it('keeps the opt-in prompt while the feature is off', () => {
    const { container } = renderWithProviders(
      <TourCard {...baseProps} enabled={false} unavailable />,
    );
    expect(container.querySelector('.np-info-bandsintown-prompt')).not.toBeNull();
  });
});
