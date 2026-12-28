import { useEffect } from 'react';
import { onPlaySessionRecorded } from '@/features/playback';
import { hubStatsConfigured } from './hubStatsConfigured';
import { offerHubStats } from './hubStatsReports';
import { startHubStatsSync } from './hubStatsSync';
import { useHubStore } from './hubStore';

/** Whether the hub is set up, and so listed among the scrobble destinations. */
export const useHubStatsAvailable = () => useHubStore(hubStatsConfigured);

/** Mount once (AppShell). Shares listens and statistics with the hub when the user switched that on in the Music Network. */
export function useHubStatsSync() {
  useEffect(() => startHubStatsSync(onPlaySessionRecorded), []);
  useEffect(() => offerHubStats(), []);
}
