import { describe, expect, it } from 'vitest';
import type { SubsonicAlbum } from '@/lib/api/subsonicTypes';
import {
  albumListFetchParams,
  albumListFetchType,
  albumSortClauses,
  dateAddedSortOption,
  nextDateAddedSort,
  nextYearSort,
  pickedSort,
  serverListSort,
  sortSubsonicAlbums,
  yearSortOption,
} from './albumBrowseSort';

const album = (artist: string, name: string, year?: number): SubsonicAlbum =>
  ({ id: `${artist}-${name}`, artist, name, year }) as SubsonicAlbum;

describe('albumSortClauses', () => {
  it('sorts by artist then album name', () => {
    expect(albumSortClauses('alphabeticalByArtist')).toEqual([
      { field: 'artist', dir: 'asc' },
      { field: 'name', dir: 'asc' },
    ]);
  });

  it('sorts by album name then artist', () => {
    expect(albumSortClauses('alphabeticalByName')).toEqual([
      { field: 'name', dir: 'asc' },
      { field: 'artist', dir: 'asc' },
    ]);
  });

  it('sorts by artist, then year, then album name', () => {
    expect(albumSortClauses('byArtistThenYear')).toEqual([
      { field: 'artist', dir: 'asc' },
      { field: 'year', dir: 'asc' },
      { field: 'name', dir: 'asc' },
    ]);
  });

  it('sorts by year, then artist, then album name', () => {
    expect(albumSortClauses('byYear')).toEqual([
      { field: 'year', dir: 'asc' },
      { field: 'artist', dir: 'asc' },
      { field: 'name', dir: 'asc' },
    ]);
  });

  it('sorts newest year first, then artist, then album name', () => {
    expect(albumSortClauses('byYearDesc')).toEqual([
      { field: 'year', dir: 'desc' },
      { field: 'artist', dir: 'asc' },
      { field: 'name', dir: 'asc' },
    ]);
  });
});

describe('albumListFetchType / albumListFetchParams', () => {
  it('fetches the server year list across every year for the year sort', () => {
    expect(albumListFetchType('byYear')).toBe('byYear');
    expect(albumListFetchParams('byYear')).toEqual({ fromYear: 0, toYear: 9999 });
  });

  it('reverses the server year range for the newest-first year sort', () => {
    expect(albumListFetchType('byYearDesc')).toBe('byYear');
    expect(albumListFetchParams('byYearDesc')).toEqual({ fromYear: 9999, toYear: 0 });
  });

  it('narrows the year range to the year filter in the sort direction', () => {
    expect(albumListFetchParams('byYear', { from: 1990, to: 1999 }))
      .toEqual({ fromYear: 1990, toYear: 1999 });
    expect(albumListFetchParams('byYearDesc', { from: 1990, to: 1999 }))
      .toEqual({ fromYear: 1999, toYear: 1990 });
    expect(albumListFetchParams('byYearDesc', { from: 1999, to: 1990 }))
      .toEqual({ fromYear: 1999, toYear: 1990 });
  });

  it('fills an open year-filter bound with the full year range', () => {
    expect(albumListFetchParams('byYearDesc', { from: 2000 }))
      .toEqual({ fromYear: 9999, toYear: 2000 });
    expect(albumListFetchParams('byYear', { to: 1970 }))
      .toEqual({ fromYear: 0, toYear: 1970 });
  });

  it('needs no extra params for the alphabetical sorts', () => {
    expect(albumListFetchType('byArtistThenYear')).toBe('alphabeticalByArtist');
    expect(albumListFetchParams('alphabeticalByName')).toEqual({});
    expect(albumListFetchParams('byArtistThenYear')).toEqual({});
    expect(albumListFetchParams('alphabeticalByName', { from: 1990 })).toEqual({});
  });
});

describe('sortSubsonicAlbums', () => {
  it('orders each artist group by album name when sorting by artist', () => {
    const input = [
      album('Artist B', 'Solitude'),
      album('Artist A', 'Mirage'),
      album('Artist B', 'Cascade'),
      album('Artist A', 'Ember'),
      album('Artist A', 'Vertex'),
    ];
    const ordered = sortSubsonicAlbums(input, 'alphabeticalByArtist').map(a => `${a.artist} - ${a.name}`);
    expect(ordered).toEqual([
      'Artist A - Ember',
      'Artist A - Mirage',
      'Artist A - Vertex',
      'Artist B - Cascade',
      'Artist B - Solitude',
    ]);
  });

  it('breaks album-name ties by artist when sorting by name', () => {
    const input = [
      album('Artist Z', 'Greatest Hits'),
      album('Artist A', 'Greatest Hits'),
    ];
    const ordered = sortSubsonicAlbums(input, 'alphabeticalByName').map(a => a.artist);
    expect(ordered).toEqual(['Artist A', 'Artist Z']);
  });

  it('orders each artist chronologically (then by title) when sorting by artist+year', () => {
    const input = [
      album('Artist A', 'Mirage', 1982),
      album('Artist B', 'Nocturne', 1997),
      album('Artist A', 'Debut', 1981),
      album('Artist B', 'Aftermath', 2001),
      album('Artist A', 'Reprise', 1982), // same year as Mirage → title tiebreak
    ];
    const ordered = sortSubsonicAlbums(input, 'byArtistThenYear').map(a => `${a.artist} - ${a.name}`);
    expect(ordered).toEqual([
      'Artist A - Debut',
      'Artist A - Mirage',
      'Artist A - Reprise',
      'Artist B - Nocturne',
      'Artist B - Aftermath',
    ]);
  });

  it('orders albums chronologically, grouping same-year albums by artist then title', () => {
    const input = [
      album('Artist B', 'Nocturne', 1997),
      album('Artist A', 'Untagged'),
      album('Artist B', 'Aftermath', 1981),
      album('Artist A', 'Mirage', 1981),
      album('Artist A', 'Debut', 1981),
    ];
    const ordered = sortSubsonicAlbums(input, 'byYear').map(a => `${a.artist} - ${a.name}`);
    expect(ordered).toEqual([
      'Artist A - Untagged',
      'Artist A - Debut',
      'Artist A - Mirage',
      'Artist B - Aftermath',
      'Artist B - Nocturne',
    ]);
  });

  it('orders albums newest first, still grouping same-year albums by artist then title', () => {
    const input = [
      album('Artist B', 'Aftermath', 1981),
      album('Artist A', 'Untagged'),
      album('Artist B', 'Nocturne', 1997),
      album('Artist A', 'Mirage', 1981),
      album('Artist A', 'Debut', 1981),
    ];
    const ordered = sortSubsonicAlbums(input, 'byYearDesc').map(a => `${a.artist} - ${a.name}`);
    expect(ordered).toEqual([
      'Artist B - Nocturne',
      'Artist A - Debut',
      'Artist A - Mirage',
      'Artist B - Aftermath',
      'Artist A - Untagged',
    ]);
  });
});

describe('year sort toggle', () => {
  it('starts newest first and then flips direction on each press', () => {
    expect(nextYearSort('alphabeticalByName')).toBe('byYearDesc');
    expect(nextYearSort('byYearDesc')).toBe('byYear');
    expect(nextYearSort('byYear')).toBe('byYearDesc');
  });

  it('offers newest first in the dropdown until a year sort is active', () => {
    expect(yearSortOption('alphabeticalByName', 'Year')).toEqual({ value: 'byYearDesc', label: 'Year ↓' });
    expect(yearSortOption('byYear', 'Year')).toEqual({ value: 'byYear', label: 'Year ↑' });
  });

  it('flips the year direction when the active year entry is picked again', () => {
    expect(pickedSort('alphabeticalByName', 'byYearDesc')).toBe('byYearDesc');
    expect(pickedSort('byYearDesc', 'byYearDesc')).toBe('byYear');
    expect(pickedSort('byYear', 'byYear')).toBe('byYearDesc');
    expect(pickedSort('byYear', 'alphabeticalByArtist')).toBe('alphabeticalByArtist');
  });
});

describe('date added sort', () => {
  const added = (artist: string, name: string, created?: string): SubsonicAlbum =>
    ({ ...album(artist, name), created }) as SubsonicAlbum;

  it('sorts the local index by date added in both directions, then artist and title', () => {
    const ties = [{ field: 'artist', dir: 'asc' }, { field: 'name', dir: 'asc' }];
    expect(albumSortClauses('byDateAdded')).toEqual([{ field: 'created', dir: 'asc' }, ...ties]);
    expect(albumSortClauses('byDateAddedDesc')).toEqual([{ field: 'created', dir: 'desc' }, ...ties]);
  });

  it('fetches the newest list, which the server only offers newest first', () => {
    expect(albumListFetchType('byDateAddedDesc')).toBe('newest');
    expect(albumListFetchParams('byDateAddedDesc')).toEqual({});
    expect(serverListSort('byDateAdded')).toBe('byDateAddedDesc');
    expect(serverListSort('byYear')).toBe('byYear');
  });

  it('compares instants, not timestamp text, and puts undated albums at the old end', () => {
    const input = [
      added('Artist B', 'Same', '2024-05-01T10:00:00Z'),
      added('Artist A', 'Undated'),
      added('Artist A', 'Same', '2024-05-01T12:00:00+02:00'),
      added('Artist A', 'Latest', '2025-01-01T00:00:00Z'),
    ];
    const names = (sort: 'byDateAdded' | 'byDateAddedDesc') =>
      sortSubsonicAlbums(input, sort).map(a => `${a.artist} - ${a.name}`);
    expect(names('byDateAddedDesc')).toEqual([
      'Artist A - Latest', 'Artist A - Same', 'Artist B - Same', 'Artist A - Undated',
    ]);
    expect(names('byDateAdded')).toEqual([
      'Artist A - Undated', 'Artist A - Same', 'Artist B - Same', 'Artist A - Latest',
    ]);
  });

  it('starts newest first and flips when picked again, independently of year', () => {
    expect(nextDateAddedSort('byYearDesc')).toBe('byDateAddedDesc');
    expect(nextDateAddedSort('byDateAddedDesc')).toBe('byDateAdded');
    expect(pickedSort('byDateAddedDesc', 'byDateAddedDesc')).toBe('byDateAdded');
    expect(pickedSort('byYearDesc', 'byDateAddedDesc')).toBe('byDateAddedDesc');
    expect(pickedSort('byDateAdded', 'byYearDesc')).toBe('byYearDesc');
    expect(dateAddedSortOption('byYear', 'Added')).toEqual({ value: 'byDateAddedDesc', label: 'Added ↓' });
    expect(dateAddedSortOption('byDateAdded', 'Added')).toEqual({ value: 'byDateAdded', label: 'Added ↑' });
  });
});
