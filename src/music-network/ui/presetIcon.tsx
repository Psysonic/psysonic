import { Globe, Radio, Server, Music2, Headphones } from 'lucide-react';
import LastfmIcon from '@/ui/LastfmIcon';
import EarlogIcon from '@/ui/EarlogIcon';
import PlaytrailIcon from '@/ui/PlaytrailIcon';
import SonosphereIcon from '@/ui/SonosphereIcon';
import type { PresetIcon } from '../contracts/PresetManifest';

/**
 * Maps a preset manifest icon id to a rendered icon. Feature code references the
 * manifest's `icon` field — never a provider name — so adding a provider is a
 * data change, not a component edit.
 */
export function renderPresetIcon(icon: PresetIcon, size = 16): React.ReactNode {
  switch (icon) {
    case 'lastfm':
    case 'librefm':
      return <LastfmIcon size={size} />;
    case 'sonosphere':
      return <SonosphereIcon size={size} />;
    case 'rocksky':
      return <Music2 size={size} />;
    case 'listenbrainz':
      return <Radio size={size} />;
    case 'koito':
      return <Headphones size={size} />;
    case 'earlog':
      return <EarlogIcon size={size} />;
    case 'playtrail':
      return <PlaytrailIcon size={size} />;
    case 'maloja':
      return <Server size={size} />;
    case 'custom':
    default:
      return <Globe size={size} />;
  }
}
