import type { PresetManifest } from '../../../contracts/PresetManifest';
import type { BuiltinPreset } from '../../../registry/presetTypes';

const manifest: PresetManifest = {
  presetId: 'sonosphere',
  wireId: 'audioscrobbler_v2',
  displayName: 'Sonosphere',
  descriptionKey: 'musicNetwork.presets.sonosphere.desc',
  icon: 'sonosphere',
  category: 'public_audioscrobbler',
  endpoints: {
    apiBase: 'https://sonosphere.fm/2.0/',
    authBase: 'https://sonosphere.fm/api/auth',
    profileBase: 'https://sonosphere.fm',
  },
  credentials: 'user_full',
  defaultRoles: {
    scrobble: true,
    enrichmentEligible: false,
  },
  staticCapabilities: {
    scrobble: true,
    nowPlaying: true,
  },
  authStrategy: 'token_poll',
  fields: [
    {
      name: 'apiKey',
      labelKey: 'musicNetwork.fields.apiKey',
      helpKey: 'musicNetwork.fields.sonosphereApiKeyHelp',
      type: 'text',
      required: true,
    },
    {
      name: 'apiSecret',
      labelKey: 'musicNetwork.fields.apiSecret',
      type: 'password',
      required: true,
    },
  ],
};

export const sonospherePreset: BuiltinPreset = { manifest };
