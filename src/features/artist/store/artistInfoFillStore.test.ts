import { describe, expect, it } from 'vitest';
import type { PersistedAccount } from '@/music-network/core/accounts';
import { resolveArtistInfoFillEnabled } from './artistInfoFillStore';

const account = (presetId: string) => ({ presetId } as unknown as PersistedAccount);

describe('resolveArtistInfoFillEnabled', () => {
  it('defaults to on only when a Last.fm account is connected', () => {
    expect(resolveArtistInfoFillEnabled(null, [account('lastfm')])).toBe(true);
    expect(resolveArtistInfoFillEnabled(null, [account('librefm')])).toBe(false);
    expect(resolveArtistInfoFillEnabled(null, [])).toBe(false);
  });

  it('follows the user once they set the switch', () => {
    expect(resolveArtistInfoFillEnabled(false, [account('lastfm')])).toBe(false);
    expect(resolveArtistInfoFillEnabled(true, [])).toBe(true);
  });
});
