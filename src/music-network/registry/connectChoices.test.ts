// Where "Add a service" offers each preset. Getting this wrong hides a provider
// without any error. Lists are checked by rule, not in full, so a new self-hosted
// preset does not have to touch this file.

import { describe, expect, it } from 'vitest';
import { listConnectChoices } from './connectChoices';
import { getPreset, listPresets } from './presetRegistry';
import type { BuiltinPreset } from './presetTypes';
import type { PresetId } from '../core/types';

const idOf = (p: BuiltinPreset) => p.manifest.presetId;

describe('listConnectChoices', () => {
  it('gives fixed-host services a card and lists self-hosted ones by name, generic ones last', () => {
    const { cards, selfHosted, generic } = listConnectChoices();
    expect(cards.map(idOf)).toEqual(['lastfm', 'librefm', 'sonosphere', 'rocksky', 'listenbrainz']);
    expect(selfHosted.map(c => idOf(c.preset))).toEqual(expect.arrayContaining(['earlog', 'koito', 'maloja_native']));
    const names = selfHosted.map(c => c.preset.manifest.displayName);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(generic.map(c => idOf(c.preset))).toEqual(['custom_gnufm', 'custom_listenbrainz']);
  });

  it('offers Maloja once, native by default, with its other two interfaces as variants', () => {
    const maloja = listConnectChoices().selfHosted.find(c => idOf(c.preset) === 'maloja_native');
    expect(maloja?.variants.map(idOf).sort()).toEqual(['maloja_compat', 'maloja_listenbrainz', 'maloja_native']);
    expect(idOf(maloja!.variants[0])).toBe('maloja_native');
  });

  it('reaches every registered preset exactly once', () => {
    const { cards, selfHosted, generic } = listConnectChoices();
    const offered = [...cards, ...[...selfHosted, ...generic].flatMap(c => c.variants)].map(idOf);
    expect(offered.sort()).toEqual(listPresets().map(idOf).sort());
  });

  it.each(['listenbrainz', 'audioscrobbler_v2', 'maloja_native'] as const)(
    'puts a new preset without a fixed host into the menu, whatever wire it uses (%s)',
    wireId => {
      const manifest = {
        ...getPreset('koito')!.manifest,
        presetId: 'newcomer' as PresetId,
        displayName: 'Harbour',
        wireId,
      };
      const presets = [getPreset('koito')!, { manifest }, getPreset('earlog')!, getPreset('lastfm')!];
      const { cards, selfHosted } = listConnectChoices(presets);
      expect(cards.map(idOf)).toEqual(['lastfm']);
      expect(selfHosted.map(c => c.preset.manifest.displayName)).toEqual(['Earlog', 'Harbour', 'Koito']);
    },
  );
});
