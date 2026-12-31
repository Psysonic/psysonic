import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  readFileSync(join(process.cwd(), 'src/styles', path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Declarations of every rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(m => m[1].trim() === selector)
    .map(m => m[2])
    .join('\n');
}

describe('shared card surface', () => {
  const cards: Array<[string, string]> = [
    ['components/album-card.css', '.album-card'],
    ['components/album-row-container.css', '.album-grid .album-card'],
    ['components/artist-card-grid-view.css', '.artist-card'],
    ['tracks/song-card.css', '.song-card'],
    ['components/because-you-like-rail.css', '.because-lead'],
  ];

  it('is defined once, on .card', () => {
    const css = read('themes/card.css');
    expect(rule(css, '.card')).toMatch(/border-radius[\s\S]*box-shadow/);
    expect(rule(css, '.card:hover')).toContain('--card-hover-border');
  });

  it.each(cards)('%s leaves edge, rounding and hover to .card', (file, selector) => {
    const css = read(file);
    expect(rule(css, selector)).not.toMatch(/(^|[\s;])(border|border-radius|box-shadow|background)\s*:/);
    expect(rule(css, `${selector}:hover`)).toBe('');
  });
});
