import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import i18n from '@/lib/i18n';
import type { PlaySessionYearRecap, PlaySessionYearSummary } from '@/lib/api/library';
import {
  buildRecapSlides,
  calendarCells,
  calendarStartDate,
  splitDaysHoursMinutes,
  type RecapSlideSource,
} from './model';
import { eligibleFunFacts, formatFunFactValue, FUN_FACTS, funFactAmount, nextFunFact } from './funFacts';

const recap = (over: Partial<PlaySessionYearRecap> = {}): PlaySessionYearRecap => ({
  topArtists: [],
  topAlbums: [],
  topTracks: [],
  topGenres: [],
  topArtistTracks: [],
  topArtistSessionCount: 0,
  hourlyPlayCounts: Array(24).fill(0),
  totalListenedSec: 0,
  losslessListenedSec: 0,
  longestSessionSec: 0,
  newArtistCount: 0,
  busiestDay: null,
  ...over,
});

const summary: PlaySessionYearSummary = {
  totalListenedSec: 0,
  sessionCount: 0,
  trackPlayCount: 0,
  uniqueTrackCount: 0,
  listeningDayCount: 0,
  fullCount: 0,
  partialCount: 0,
};

const source = (over: Partial<RecapSlideSource> = {}): RecapSlideSource => ({
  year: 2026,
  recap: recap(),
  summary,
  heatmap: [],
  firstYear: 2026,
  ...over,
});

const t = i18n.getFixedT('en') as TFunction;

describe('splitDaysHoursMinutes', () => {
  it('splits 24,738 minutes into 17 days 4 h 18 min', () => {
    expect(splitDaysHoursMinutes(24_738 * 60)).toEqual({ days: 17, hours: 4, minutes: 18 });
  });

  it('clamps negative input to zero', () => {
    expect(splitDaysHoursMinutes(-5)).toEqual({ days: 0, hours: 0, minutes: 0 });
  });
});

describe('calendarStartDate', () => {
  const heatmap = [
    { date: '2026-05-14', trackPlayCount: 3 },
    { date: '2026-05-12', trackPlayCount: 0 },
    { date: '2026-06-01', trackPlayCount: 1 },
  ];

  it('starts at the first recorded play in the first recorded year', () => {
    expect(calendarStartDate({ year: 2026, heatmap, firstYear: 2026 })).toBe('2026-05-14');
  });

  it('starts at Jan 1 in later years', () => {
    expect(calendarStartDate({ year: 2027, heatmap: [{ date: '2027-03-02', trackPlayCount: 2 }], firstYear: 2026 })).toBe(
      '2027-01-01',
    );
  });

  it('falls back to Jan 1 without plays', () => {
    expect(calendarStartDate({ year: 2026, heatmap: [], firstYear: null })).toBe('2026-01-01');
  });
});

describe('calendarCells', () => {
  it('pads the first week and fills whole weeks through Dec 31', () => {
    // 2026-12-01 is a Tuesday → two leading pad cells (Sun, Mon).
    const { cells, weeks, dates } = calendarCells(2026, '2026-12-01', [{ date: '2026-12-02', trackPlayCount: 4 }]);
    expect(dates).toHaveLength(31);
    expect(cells.length).toBe(weeks * 7);
    expect(cells.slice(0, 2)).toEqual([-1, -1]);
    expect(cells[2]).toBe(0);
    expect(cells[3]).toBe(4);
  });
});

describe('fun facts', () => {
  it('has 22 comparisons, each with an English label', () => {
    expect(FUN_FACTS).toHaveLength(22);
    for (const f of FUN_FACTS) {
      expect(i18n.exists(`statistics.recapFact${f.id}`, { lng: 'en' })).toBe(true);
    }
  });

  it('counts whole repetitions', () => {
    const t2 = FUN_FACTS.find(f => f.id === 'Terminator2')!;
    expect(funFactAmount(t2, 24_738 * 60)).toBe(180);
    expect(formatFunFactValue(t2, 180, 'en')).toBe('180×');
  });

  it('formats large rates compactly and distances in km', () => {
    const births = FUN_FACTS.find(f => f.id === 'Births')!;
    expect(formatFunFactValue(births, 6_234_000, 'en')).toBe('6.2M');
    const walk = FUN_FACTS.find(f => f.id === 'Walking')!;
    expect(formatFunFactValue(walk, funFactAmount(walk, 412 * 3600), 'en')).toBe('2,060 km');
  });

  it('only offers comparisons that fit at least once', () => {
    expect(eligibleFunFacts(0)).toEqual([]);
    expect(nextFunFact(0, null)).toBeNull();
    const short = eligibleFunFacts(10 * 60).map(f => f.id);
    expect(short).toContain('Sunlight');
    expect(short).not.toContain('WagnerRing');
  });

  it('shows every eligible comparison once before any repeats', () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const sec = 1_000_000;
    const pool = eligibleFunFacts(sec);
    const firstRound = pool.map(() => nextFunFact(sec, store)?.id);
    expect(new Set(firstRound).size).toBe(pool.length);
    const last = firstRound[firstRound.length - 1];
    expect(nextFunFact(sec, store)?.id).not.toBe(last);
  });

  it('survives corrupt storage', () => {
    const store = { getItem: () => '{nope', setItem: () => undefined };
    expect(nextFunFact(1_000_000, store)).not.toBeNull();
  });
});

describe('buildRecapSlides', () => {
  it('always has intro and time; optional slides only with data', () => {
    const slides = buildRecapSlides(source(), { t, locale: 'en', funFact: null });
    expect(slides.map(s => s.key)).toEqual(['intro', 'time']);
  });

  it('builds every slide from full data', () => {
    const hourly = Array(24).fill(0);
    hourly[20] = 10;
    const item = (name: string, playCount: number) => ({
      name,
      secondary: 'Band',
      serverId: 's1',
      albumId: 'al1',
      coverArtId: null,
      listenedSec: 3600,
      playCount,
    });
    const slides = buildRecapSlides(
      source({
        recap: recap({
          topArtists: [{ ...item('Band', 3), secondary: null }],
          topAlbums: [item('Album', 4)],
          topTracks: [item('Song', 5)],
          topGenres: [{ name: 'Genre', listenedSec: 1800, playCount: 2 }],
          hourlyPlayCounts: hourly,
          totalListenedSec: 3600,
          newArtistCount: 2,
        }),
        heatmap: [{ date: '2026-05-14', trackPlayCount: 3 }],
      }),
      { t, locale: 'en', funFact: FUN_FACTS[0] },
    );
    expect(slides.map(s => s.key)).toEqual([
      'intro',
      'time',
      'calendar',
      'persona',
      'artist',
      'album',
      'tracks',
      'genres',
      'discoveries',
    ]);
    const time = slides[1];
    if (time.kind !== 'time') throw new Error('expected time slide');
    expect(time.parts.map(p => `${p.value} ${p.label}`)).toEqual(['1 hour', '0 minutes']);
    const calendar = slides[2];
    if (calendar.kind !== 'calendar') throw new Error('expected calendar slide');
    expect(calendar.since).toContain('May 14');
    const genres = slides[7];
    if (genres.kind !== 'genres') throw new Error('expected genres slide');
    expect(genres.bars[0].value).toBe('50%');
  });
});
