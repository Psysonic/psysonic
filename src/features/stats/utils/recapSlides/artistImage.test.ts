import { describe, expect, it } from 'vitest';
import type { PlaySessionRecapItem, PlaySessionYearRecap } from '@/lib/api/library';
import { artistImageServerOrder } from './artistImage';

const item = (secondary: string | null, serverId: string | null): PlaySessionRecapItem => ({
  name: 'x',
  secondary,
  serverId,
  albumId: null,
  coverArtId: null,
  listenedSec: 1,
  playCount: 1,
});

const recap = (over: Partial<PlaySessionYearRecap>): PlaySessionYearRecap => ({
  topArtists: [],
  topAlbums: [],
  topTracks: [],
  topGenres: [],
  topArtistTracks: [],
  topArtistSessionCount: 0,
  hourlyPlayCounts: [],
  totalListenedSec: 0,
  losslessListenedSec: 0,
  longestSessionSec: 0,
  newArtistCount: 0,
  busiestDay: null,
  ...over,
});

describe('artistImageServerOrder', () => {
  it('tries the servers of the artist’s own albums and tracks first, then active, then the rest', () => {
    const order = artistImageServerOrder(
      recap({ topAlbums: [item('Other', 's9'), item('band', 's2')], topTracks: [item('Band', 's3')] }),
      'Band',
      's1',
      ['s1', 's2', 's4'],
    );
    expect(order).toEqual(['s2', 's3', 's1', 's4']);
  });
});
