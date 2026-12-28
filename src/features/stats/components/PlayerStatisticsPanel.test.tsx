import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/helpers/renderWithProviders';

vi.mock('@/lib/api/library', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api/library')>()),
  libraryGetPlayerStatsYearSummary: vi.fn(),
  libraryGetPlayerStatsHeatmap: vi.fn(),
  libraryGetPlayerStatsYearBounds: vi.fn(),
  libraryGetPlayerStatsRecentDays: vi.fn(),
}));
vi.mock('@/features/stats/hooks/usePlayerStatsRecordingEnabled', () => ({ usePlayerStatsRecordingEnabled: () => true }));

import {
  libraryGetPlayerStatsHeatmap,
  libraryGetPlayerStatsRecentDays,
  libraryGetPlayerStatsYearBounds,
  libraryGetPlayerStatsYearSummary,
} from '@/lib/api/library';
import PlayerStatisticsPanel from '@/features/stats/components/PlayerStatisticsPanel';
import { usePlayerStatsSourceStore } from '@/features/stats/source/usePlayerStatsSource';
import { useSharedStatsStore } from '@/store/sharedStatsStore';

const LOCAL_TRACKS = 111;
const HUB_TRACKS = 777;
const bounds = { minYear: 2026, maxYear: 2026 };
const summary = (uniqueTrackCount: number) => ({
  totalListenedSec: 600, sessionCount: 3, trackPlayCount: 1000, uniqueTrackCount, listeningDayCount: 5, fullCount: 4, partialCount: 2,
});

const read = vi.fn();
const share = () => useSharedStatsStore.setState({ shared: { read, onArrived: () => () => {} }, failed: false });
const hubAnswers = () =>
  read.mockImplementation((report: string) =>
    Promise.resolve(report === 'year' ? { summary: summary(HUB_TRACKS), heatmap: [], bounds } : []));

const allDevices = () => screen.queryByRole('button', { name: 'All devices' });
const shows = (tracks: number) => screen.findByText(String(tracks));

describe('PlayerStatisticsPanel: whose numbers it shows', () => {
  beforeEach(() => {
    read.mockReset();
    useSharedStatsStore.setState({ shared: null, failed: false });
    usePlayerStatsSourceStore.setState({ choice: 'hub' });
    vi.mocked(libraryGetPlayerStatsYearSummary).mockResolvedValue(summary(LOCAL_TRACKS));
    vi.mocked(libraryGetPlayerStatsHeatmap).mockResolvedValue([]);
    vi.mocked(libraryGetPlayerStatsYearBounds).mockResolvedValue(bounds);
    vi.mocked(libraryGetPlayerStatsRecentDays).mockResolvedValue([]);
  });

  it('shows this device and offers no choice without a hub', async () => {
    renderWithProviders(<PlayerStatisticsPanel />);
    await shows(LOCAL_TRACKS);
    expect(allDevices()).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('shows all devices first and this device when picked', async () => {
    hubAnswers();
    share();
    renderWithProviders(<PlayerStatisticsPanel />);
    await shows(HUB_TRACKS);
    expect(allDevices()).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'This device' }));
    await shows(LOCAL_TRACKS);
    expect(allDevices()).toHaveAttribute('aria-pressed', 'false');
  });

  it('falls back to this device when the hub gives no numbers, and stays there until asked again', async () => {
    read.mockRejectedValue(new Error('no answer'));
    share();
    renderWithProviders(<PlayerStatisticsPanel />);
    await shows(LOCAL_TRACKS);
    expect(screen.getByRole('status')).toHaveTextContent('No numbers from the hub');
    const calls = read.mock.calls.length;
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(read).toHaveBeenCalledTimes(calls);

    hubAnswers();
    await userEvent.click(allDevices()!);
    await shows(HUB_TRACKS);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('goes back to this device when sharing is switched off', async () => {
    hubAnswers();
    share();
    renderWithProviders(<PlayerStatisticsPanel />);
    await shows(HUB_TRACKS);
    act(() => useSharedStatsStore.setState({ shared: null }));
    await shows(LOCAL_TRACKS);
    await waitFor(() => expect(allDevices()).toBeNull());
  });
});
