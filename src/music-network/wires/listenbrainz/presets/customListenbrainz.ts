// Any other ListenBrainz-compatible server, scrobble destination only.
//
// For services without a preset of their own. Where the API lives differs per
// service (Koito: /apis/listenbrainz, Earlog: the root), so the user enters the
// full API address and no `selfHostedApiSuffix` is added. Accounts are named
// after the host, which tells several of them apart.

import type { PresetManifest } from '../../../contracts/PresetManifest';
import type { BuiltinPreset } from '../../../registry/presetTypes';

const manifest: PresetManifest = {
  presetId: 'custom_listenbrainz',
  wireId: 'listenbrainz',
  displayName: 'ListenBrainz server',
  displayNameKey: 'musicNetwork.presets.customListenbrainz.name',
  descriptionKey: 'musicNetwork.presets.customListenbrainz.desc',
  icon: 'listenbrainz',
  category: 'custom',
  labelFromHost: true,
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
      labelKey: 'musicNetwork.fields.lbUrl',
      helpKey: 'musicNetwork.fields.lbUrlHelp',
      type: 'url',
      required: true,
      placeholder: 'https://music.example.com/apis/listenbrainz',
    },
    {
      name: 'token',
      labelKey: 'musicNetwork.fields.lbToken',
      type: 'password',
      required: true,
    },
  ],
};

export const customListenbrainzPreset: BuiltinPreset = { manifest };
