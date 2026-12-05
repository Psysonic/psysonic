import { describe, expect, it } from 'vitest';
import { brandDecorationAt, brandDecorationFor, isNewYearSeason, isSantaHatSeason } from './brandDecoration';

describe('isSantaHatSeason', () => {
  it.each([
    ['Dec 23, 23:59', new Date(2026, 11, 23, 23, 59), false],
    ['Dec 24, 00:00', new Date(2026, 11, 24, 0, 0), true],
    ['Dec 31, 23:59', new Date(2026, 11, 31, 23, 59), true],
    ['Jan 1, 00:00', new Date(2027, 0, 1, 0, 0), false],
    ['Jan 31', new Date(2027, 0, 31, 12), false],
    ['mid-year', new Date(2027, 6, 15, 12), false],
  ])('%s → %s', (_label, date, expected) => {
    expect(isSantaHatSeason(date)).toBe(expected);
  });
});

describe('isNewYearSeason', () => {
  it.each([
    ['Dec 31, 23:59', new Date(2026, 11, 31, 23, 59), false],
    ['Jan 1, 00:00', new Date(2027, 0, 1, 0, 0), true],
    ['Jan 7, 23:59', new Date(2027, 0, 7, 23, 59), true],
    ['Jan 8, 00:00', new Date(2027, 0, 8, 0, 0), false],
  ])('%s → %s', (_label, date, expected) => {
    expect(isNewYearSeason(date)).toBe(expected);
  });
});

describe('brandDecorationFor', () => {
  it('asks for the hat in late December, fireworks in the first week of January', () => {
    expect(brandDecorationFor(new Date(2026, 11, 25))).toBe('santaHat');
    expect(brandDecorationFor(new Date(2027, 0, 3))).toBe('newYear');
    expect(brandDecorationFor(new Date(2027, 0, 8))).toBeNull();
    expect(brandDecorationFor(new Date(2027, 2, 1))).toBeNull();
  });
});

describe('brandDecorationAt', () => {
  const outside = new Date(2026, 11, 4);
  const inside = new Date(2026, 11, 26);
  it('ignores the dev override in release builds', () => {
    expect(brandDecorationAt(outside, 'santaHat', false)).toBeNull();
    expect(brandDecorationAt(inside, 'off', false)).toBe('santaHat');
  });
  it('lets dev builds force a decoration, none, or follow the calendar', () => {
    expect(brandDecorationAt(outside, 'santaHat', true)).toBe('santaHat');
    expect(brandDecorationAt(outside, 'newYear', true)).toBe('newYear');
    expect(brandDecorationAt(inside, 'off', true)).toBeNull();
    expect(brandDecorationAt(inside, 'auto', true)).toBe('santaHat');
  });
});
