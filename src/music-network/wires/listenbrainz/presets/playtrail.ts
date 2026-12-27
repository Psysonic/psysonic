// Playtrail — {url}/apis/listenbrainz, scrobble destination only.
//
// Playtrail is a self-hosted listening-history server that implements the
// ListenBrainz submit API at {origin}/apis/listenbrainz, like Koito. The listen
// token is an API key created in Playtrail's settings.

import type { PresetManifest } from '../../../contracts/PresetManifest';
import type { BuiltinPreset } from '../../../registry/presetTypes';

const manifest: PresetManifest = {
  presetId: 'playtrail',
  wireId: 'listenbrainz',
  displayName: 'Playtrail',
  descriptionKey: 'musicNetwork.presets.playtrail.desc',
  icon: 'playtrail',
  category: 'self_hosted',
  selfHostedApiSuffix: '/apis/listenbrainz',
  credentials: 'user_api_key',
  defaultRoles: {
    scrobble: true,
    enrichmentEligible: false,
  },
  staticCapabilities: {
    scrobble: true,
    nowPlaying: true,
  },
  authStrategy: 'api_key_only',
  fields: [
    {
      name: 'baseUrl',
      labelKey: 'musicNetwork.fields.playtrailUrl',
      type: 'url',
      required: true,
      placeholder: 'https://playtrail.example.com',
    },
    {
      name: 'token',
      labelKey: 'musicNetwork.fields.playtrailToken',
      helpKey: 'musicNetwork.fields.playtrailTokenHelp',
      type: 'password',
      required: true,
    },
  ],
};

export const playtrailPreset: BuiltinPreset = { manifest };
