import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const call = vi.fn();
vi.mock('@/music-network/wires/audioscrobbler/client', () => ({
  audioscrobblerCall: (...args: unknown[]) => call(...args),
}));

import {
  _clearArtistInfoFillForTest,
  lastfmLanguage,
  loadFilledArtistBio,
  loadFilledSimilarArtistNames,
} from './lastfmArtistInfoFill';

function bioResponse(summary: string) {
  return { artist: { bio: { summary } } };
}

describe('lastfmLanguage', () => {
  it('reduces the app language to a two-letter code', () => {
    expect(lastfmLanguage('de')).toBe('de');
    expect(lastfmLanguage('pt-BR')).toBe('pt');
    expect(lastfmLanguage('zh_CN')).toBe('zh');
    expect(lastfmLanguage(undefined)).toBe('en');
    expect(lastfmLanguage('')).toBe('en');
  });
});

describe('loadFilledArtistBio', () => {
  beforeEach(() => {
    call.mockReset();
    _clearArtistInfoFillForTest();
  });
  afterEach(() => _clearArtistInfoFillForTest());

  it('asks Last.fm unsigned, in the app language', async () => {
    call.mockResolvedValueOnce(bioResponse('Ein Text.'));
    await expect(loadFilledArtistBio('Band', 'de')).resolves.toBe('Ein Text.');
    const [, params, sign, get] = call.mock.calls[0];
    expect(params).toMatchObject({ method: 'artist.getInfo', artist: 'Band', lang: 'de' });
    expect(sign).toBe(false);
    expect(get).toBe(true);
  });

  it('falls back to English when Last.fm has no bio in the app language', async () => {
    call.mockResolvedValueOnce(bioResponse('')).mockResolvedValueOnce(bioResponse('A text.'));
    await expect(loadFilledArtistBio('Band', 'fr')).resolves.toBe('A text.');
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[1][1]).not.toHaveProperty('lang');
  });

  it('serves a second request from the cache', async () => {
    call.mockResolvedValueOnce(bioResponse('A text.'));
    await loadFilledArtistBio('Band', 'en');
    await expect(loadFilledArtistBio('band ', 'en')).resolves.toBe('A text.');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('remembers that Last.fm had nothing, so it does not ask on every visit', async () => {
    call.mockResolvedValueOnce(bioResponse(''));
    await expect(loadFilledArtistBio('Band', 'en')).resolves.toBeNull();
    await expect(loadFilledArtistBio('Band', 'en')).resolves.toBeNull();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed call', async () => {
    call.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(bioResponse('A text.'));
    await expect(loadFilledArtistBio('Band', 'en')).rejects.toThrow('offline');
    await expect(loadFilledArtistBio('Band', 'en')).resolves.toBe('A text.');
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('shares one request between callers that ask at the same time', async () => {
    call.mockResolvedValueOnce(bioResponse('A text.'));
    const [a, b] = await Promise.all([loadFilledArtistBio('Band', 'en'), loadFilledArtistBio('Band', 'en')]);
    expect(a).toBe('A text.');
    expect(b).toBe('A text.');
    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe('loadFilledSimilarArtistNames', () => {
  beforeEach(() => {
    call.mockReset();
    _clearArtistInfoFillForTest();
  });

  it('returns the names Last.fm lists, single entries included', async () => {
    call.mockResolvedValueOnce({ similarartists: { artist: [{ name: 'Artist 1' }, { name: ' ' }, { name: 'Artist 2' }] } });
    await expect(loadFilledSimilarArtistNames('Band')).resolves.toEqual(['Artist 1', 'Artist 2']);
    call.mockResolvedValueOnce({ similarartists: { artist: { name: 'Artist 3' } } });
    await expect(loadFilledSimilarArtistNames('Other band')).resolves.toEqual(['Artist 3']);
  });
});
