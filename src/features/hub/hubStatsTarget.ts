import { useAuthStore } from '@/store/authStore';
import { toHubHttpUrl } from './hubAddress';
import type { HubStatsTarget } from './hubStatsApi';
import { useHubStatsStore } from './hubStatsStore';
import { useHubStore } from './hubStore';

/** The hub to send to, or null while the hub integration is off or incomplete. */
export function currentStatsTarget(): (HubStatsTarget & { address: string }) | null {
  const { enabled, url, token } = useHubStore.getState();
  const address = toHubHttpUrl(url, '/');
  return enabled && token.trim() && address ? { url, token, address } : null;
}

/** "Scrobble here" is on for the hub, and so is scrobbling as a whole. */
export const statsSharingWanted = () =>
  useHubStatsStore.getState().enabled && useAuthStore.getState().scrobblingMasterEnabled;

/** True while `target` is the hub that is set up here. */
export function isCurrentStatsTarget(target: HubStatsTarget): boolean {
  const now = currentStatsTarget();
  return !!now && now.url === target.url && now.token === target.token;
}
