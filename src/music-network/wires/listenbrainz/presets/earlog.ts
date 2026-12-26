// Earlog — {url}/1/, scrobble destination only.
//
// Earlog is a self-hosted scrobble server that implements the ListenBrainz
// submit API at the root of the site, so unlike Koito and Maloja it needs no
// `selfHostedApiSuffix`: the wire's own /1/… paths follow the entered address.
// The listen token is the API token from Earlog's scrobbling settings.

import type { PresetManifest } from '../../../contracts/PresetManifest';
import type { BuiltinPreset } from '../../../registry/presetTypes';

const manifest: PresetManifest = {
  presetId: 'earlog',
  wireId: 'listenbrainz',
  displayName: 'Earlog',
  descriptionKey: 'musicNetwork.presets.earlog.desc',
  icon: 'earlog',
  category: 'self_hosted',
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
      labelKey: 'musicNetwork.fields.earlogUrl',
      type: 'url',
      required: true,
      placeholder: 'https://earlog.example.com',
    },
    {
      name: 'token',
      labelKey: 'musicNetwork.fields.earlogToken',
      helpKey: 'musicNetwork.fields.earlogTokenHelp',
      type: 'password',
      required: true,
    },
  ],
};

export const earlogPreset: BuiltinPreset = { manifest };
