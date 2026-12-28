import { toHubHttpUrl } from './hubAddress';

/** Whether a hub is set up on this device. */
export const hubStatsConfigured = (s: { enabled: boolean; token: string; url: string }) =>
  s.enabled && !!s.token.trim() && !!toHubHttpUrl(s.url, '/');
