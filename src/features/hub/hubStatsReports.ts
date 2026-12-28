import { useAuthStore } from '@/store/authStore';
import { useSharedStatsStore, type SharedStats } from '@/store/sharedStatsStore';
import { hubStatsReport } from './hubStatsApi';
import { hubStatsConfigured } from './hubStatsConfigured';
import { useHubStatsStore } from './hubStatsStore';
import { useHubStore } from './hubStore';

/** The hub's reports (docs/PROTOCOL.md of the hub, `/stats/history/…`). */
const hubStats: SharedStats = {
  read(report, params) {
    const { url, token } = useHubStore.getState();
    return hubStatsReport({ url, token }, `history/${report}`, params);
  },
  onArrived: listener =>
    useHubStatsStore.subscribe((s, before) => {
      if (s.progress?.doneId !== before.progress?.doneId) listener();
    }),
};

const takesPart = () => {
  const { enabled, active } = useHubStatsStore.getState();
  return enabled && active && useAuthStore.getState().scrobblingMasterEnabled && hubStatsConfigured(useHubStore.getState());
};

/** Offers the hub's statistics to the statistics pages while this device shares its listens there. */
export function offerHubStats(): () => void {
  const update = () => {
    const shared = takesPart() ? hubStats : null;
    if (useSharedStatsStore.getState().shared !== shared) useSharedStatsStore.setState({ shared, failed: false });
  };
  update();
  const stops = [
    useHubStatsStore.subscribe(update),
    useAuthStore.subscribe(update),
    useHubStore.subscribe((s, before) => {
      update();
      if (s.status === 'connected' && before.status !== 'connected') useSharedStatsStore.getState().retry();
    }),
  ];
  return () => {
    stops.forEach(stop => stop());
    useSharedStatsStore.setState({ shared: null, failed: false });
  };
}
