import { describe, expect, it } from 'vitest';
import { benchmarkDetailAttrs, benchmarkDetailReady, benchmarkDetailTarget } from './benchmarkDetail';

function root(attrs: Record<string, string>): Element {
  const el = document.createElement('div');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

describe('benchmarkDetailTarget', () => {
  it('maps each detail route to its kind and decoded id', () => {
    expect(benchmarkDetailTarget('/album/abc?server=s1')).toEqual({ kind: 'album', id: 'abc' });
    expect(benchmarkDetailTarget('/artist/a1')).toEqual({ kind: 'artist', id: 'a1' });
    expect(benchmarkDetailTarget('/composer/c1')).toEqual({ kind: 'composer', id: 'c1' });
    expect(benchmarkDetailTarget('/label/Record%20Label')).toEqual({ kind: 'label', id: 'Record Label' });
    expect(benchmarkDetailTarget('/genres/Rock')).toEqual({ kind: 'genre', id: 'Rock' });
    expect(benchmarkDetailTarget('/playlists/p1')).toEqual({ kind: 'playlist', id: 'p1' });
  });

  it('leaves other routes to their own contracts', () => {
    expect(benchmarkDetailTarget('/albums')).toBeNull();
    expect(benchmarkDetailTarget('/genres')).toBeNull();
    expect(benchmarkDetailTarget('/playlists')).toBeNull();
    expect(benchmarkDetailTarget('/moods/Heavy')).toBeNull();
    expect(benchmarkDetailTarget('/')).toBeNull();
  });
});

describe('benchmarkDetailReady', () => {
  it('is ready only for the page the route names, once that page is ready', () => {
    const ready = root(benchmarkDetailAttrs('label', 'Record Label', true));
    expect(benchmarkDetailReady('/label/Record%20Label', ready)).toBe(true);
    expect(benchmarkDetailReady('/label/Other', ready)).toBe(false);
    expect(benchmarkDetailReady('/genres/Record%20Label', ready)).toBe(false);
  });

  it('waits while the page is still loading or not rendered at all', () => {
    expect(benchmarkDetailReady('/artist/a1', root(benchmarkDetailAttrs('artist', 'a1', false)))).toBe(false);
    expect(benchmarkDetailReady('/artist/a1', null)).toBe(false);
  });
});
