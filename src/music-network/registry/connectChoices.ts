// What "Add a service" offers, derived from the manifests alone: a preset with a
// fixed API host gets its own card, everything the user hosts goes into one menu.
// A new preset therefore shows up in the right place without a UI change.

import type { BuiltinPreset } from './presetTypes';
import { listPresets } from './presetRegistry';

/** One entry of the self-hosted menu. */
export interface SelfHostedChoice {
  /** Names the entry and is preselected. */
  preset: BuiltinPreset;
  /** Every way to connect it, default first. A single item when there is no choice. */
  variants: BuiltinPreset[];
}

export interface ConnectChoices {
  /** Services with a fixed host, in registry order. */
  cards: BuiltinPreset[];
  /** Named self-hosted services, alphabetical. */
  selfHosted: SelfHostedChoice[];
  /** Generic "any compatible server" entries, in registry order. */
  generic: SelfHostedChoice[];
}

export function listConnectChoices(presets: readonly BuiltinPreset[] = listPresets()): ConnectChoices {
  const cards = presets.filter(p => p.manifest.endpoints?.apiBase);
  const choices = presets
    .filter(p => !p.manifest.endpoints?.apiBase)
    .filter(p => (p.manifest.connectVariant?.of ?? p.manifest.presetId) === p.manifest.presetId)
    .map(preset => ({
      preset,
      variants: [
        preset,
        ...presets.filter(p => p !== preset && p.manifest.connectVariant?.of === preset.manifest.presetId),
      ],
    }));
  const isGeneric = (c: SelfHostedChoice) => c.preset.manifest.category === 'custom';
  return {
    cards,
    selfHosted: choices
      .filter(c => !isGeneric(c))
      .sort((a, b) => a.preset.manifest.displayName.localeCompare(b.preset.manifest.displayName)),
    generic: choices.filter(isGeneric),
  };
}
