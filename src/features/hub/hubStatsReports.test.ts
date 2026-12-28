import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import { useSharedStatsStore } from '@/store/sharedStatsStore';
import { hubImportStep } from './hubStatsApi';
import { offerHubStats } from './hubStatsReports';
import { useHubStatsStore } from './hubStatsStore';
import { useHubStore } from './hubStore';

const offered = () => useSharedStatsStore.getState().shared !== null;

describe('offerHubStats', () => {
  let stop: () => void;
  beforeEach(() => {
    useHubStore.setState({ enabled: true, url: 'https://hub.example.com', token: 'token', status: 'connecting' });
    useHubStatsStore.setState({ enabled: true, active: true });
    useAuthStore.setState({ scrobblingMasterEnabled: true });
    stop = offerHubStats();
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
  });

  it('offers the statistics only while this device shares its listens', () => {
    expect(offered()).toBe(true);
    useHubStatsStore.setState({ enabled: false });
    expect(offered()).toBe(false);
    useHubStatsStore.setState({ enabled: true });
    expect(offered()).toBe(true);
    useAuthStore.setState({ scrobblingMasterEnabled: false });
    expect(offered()).toBe(false);
    useAuthStore.setState({ scrobblingMasterEnabled: true });
    useHubStore.setState({ enabled: false });
    expect(offered()).toBe(false);
  });

  it('asks a failed hub again once it is connected', () => {
    useSharedStatsStore.setState({ failed: true });
    useHubStore.setState({ status: 'connected' });
    expect(useSharedStatsStore.getState().failed).toBe(false);
  });

  it('reads a report, and rejects when an older hub does not know it', async () => {
    const answer = vi.fn().mockResolvedValue(new Response('{"summary":1}', { status: 200 }));
    vi.stubGlobal('fetch', answer);
    const { read } = useSharedStatsStore.getState().shared!;
    await expect(read('year', { year: 2026 })).resolves.toEqual({ summary: 1 });
    expect(String(answer.mock.calls[0][0])).toBe('https://hub.example.com/stats/history/year?year=2026');
    answer.mockResolvedValue(new Response('{"error":"not_found"}', { status: 404 }));
    await expect(read('year', { year: 2026 })).rejects.toThrow('404');
  });
});

it('sends the listens of an import step as they are', async () => {
  const answer = vi.fn().mockResolvedValue(new Response('{"before":5}', { status: 200 }));
  vi.stubGlobal('fetch', answer);
  await expect(hubImportStep({ url: 'https://hub.example.com', token: 't' }, 'lastfm', 'plays', { plays: [1] })).resolves.toEqual({ kind: 'ok', before: 5 });
  expect(answer.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"plays":[1]}' });
  vi.unstubAllGlobals();
});
