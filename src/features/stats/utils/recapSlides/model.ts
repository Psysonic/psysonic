/**
 * Builds the Rewind slide list from the recap data. Pure: every number and
 * every translated string a slide shows is decided here, so the DOM slides and
 * the PNG export draw exactly the same content.
 */

import type { TFunction } from 'i18next';
import type { PlaySessionHeatmapDay, PlaySessionYearRecap, PlaySessionYearSummary } from '@/lib/api/library';
import type { PlayerStatsSourceId } from '@/features/stats/source/playerStatsSource';
import { heatmapLevel } from '@/features/stats/utils/heatmapLevels';
import {
  completionPercent,
  listeningPersona,
  longestListeningStreak,
  losslessPercent,
  PERSONA_WINDOWS,
  splitHoursMinutes,
} from '@/features/stats/utils/yearRecapDerive';
import { formatFunFactValue, funFactAmount, type FunFactDef } from './funFacts';

export interface RecapSlideSource {
  year: number;
  recap: PlaySessionYearRecap;
  summary: PlaySessionYearSummary;
  heatmap: PlaySessionHeatmapDay[];
  /** First year with any recorded play; the calendar starts at the first play in that year. */
  firstYear: number | null;
  /** Set to `hub` when the numbers cover all devices. */
  source?: PlayerStatsSourceId;
  /** Library artist behind the top artist, for the artist image; `null` = monogram only. */
  topArtistImage?: RecapArtistImage | null;
}

export interface RecapArtistImage {
  artistId: string;
  serverId: string;
}

export interface RecapFact {
  value: string;
  label: string;
}

export interface RecapListRow {
  rank: number;
  name: string;
  secondary: string | null;
  value: string;
}

export interface RecapCover {
  albumId: string;
  coverArtId: string | null;
  serverId: string | null;
}

interface SlideBase {
  key: string;
  /** Short slide name for the position readout, save buttons and file names. */
  name: string;
  footerLeft: string;
  footerRight: string;
}

export type RecapSlide = SlideBase &
  (
    | { kind: 'intro'; kicker: string; title: string; hint: string }
    | {
        kind: 'time';
        kicker: string;
        parts: RecapFact[];
        facts: RecapFact[];
        funFact: { kicker: string; value: string; label: string } | null;
      }
    | {
        kind: 'calendar';
        kicker: string;
        title: string;
        since: string | null;
        /** Week columns × 7 rows (Sun→Sat), column-major; -1 = no day. */
        cells: number[];
        weeks: number;
        months: { column: number; label: string }[];
        lines: string[];
      }
    | {
        kind: 'persona';
        kicker: string;
        title: string;
        body: string;
        /** 24 bar heights, 0–1. */
        hours: number[];
        highlight: boolean[];
        axis: string[];
      }
    | {
        kind: 'artist';
        kicker: string;
        title: string;
        monogram: string;
        image: RecapArtistImage | null;
        facts: RecapFact[];
        list: RecapListRow[];
      }
    | { kind: 'album'; kicker: string; title: string; label: string; cover: RecapCover | null }
    | { kind: 'tracks'; kicker: string; title: string; label: string; list: RecapListRow[] }
    | {
        kind: 'genres';
        kicker: string;
        title: string;
        bars: { name: string; value: string; fraction: number }[];
        caption: string;
      }
    | { kind: 'discoveries'; kicker: string; value: string | null; label: string | null; facts: RecapFact[] }
  );

export interface BuildSlidesOptions {
  t: TFunction;
  locale: string;
  funFact: FunFactDef | null;
}

const DAY_SEC = 24 * 60 * 60;

/** `sec` split into whole days, hours and minutes. */
export function splitDaysHoursMinutes(sec: number): { days: number; hours: number; minutes: number } {
  const totalMinutes = Math.max(0, Math.floor(sec / 60));
  return {
    days: Math.floor(totalMinutes / (DAY_SEC / 60)),
    hours: Math.floor((totalMinutes % (DAY_SEC / 60)) / 60),
    minutes: totalMinutes % 60,
  };
}

function dateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/**
 * First calendar day the recap shows: Jan 1, or the first recorded play when
 * the selected year is the year listening history started.
 */
export function calendarStartDate(source: Pick<RecapSlideSource, 'year' | 'heatmap' | 'firstYear'>): string {
  const jan1 = `${source.year}-01-01`;
  if (source.firstYear !== null && source.firstYear !== source.year) return jan1;
  const played = source.heatmap
    .filter(d => d.trackPlayCount > 0 && d.date.startsWith(`${source.year}-`))
    .map(d => d.date)
    .sort();
  return played[0] ?? jan1;
}

/** Calendar cells from `start` through Dec 31, padded to whole Sun→Sat weeks. */
export function calendarCells(
  year: number,
  start: string,
  heatmap: PlaySessionHeatmapDay[],
): { cells: number[]; weeks: number; dates: string[] } {
  const counts = new Map(heatmap.map(d => [d.date, d.trackPlayCount]));
  const startDate = parseDateKey(start);
  const end = new Date(year, 11, 31);
  const dates: string[] = [];
  for (let d = new Date(startDate); d <= end; d.setDate(d.getDate() + 1)) dates.push(dateKey(d));
  const maxCount = Math.max(0, ...dates.map(k => counts.get(k) ?? 0));
  const cells: number[] = [];
  for (let i = 0; i < startDate.getDay(); i++) cells.push(-1);
  for (const k of dates) cells.push(heatmapLevel(counts.get(k) ?? 0, maxCount));
  while (cells.length % 7 !== 0) cells.push(-1);
  return { cells, weeks: cells.length / 7, dates };
}

function calendarMonths(start: string, year: number, locale: string): { column: number; label: string }[] {
  const fmt = new Intl.DateTimeFormat(locale, { month: 'short' });
  const startDate = parseDateKey(start);
  const pad = startDate.getDay();
  const out: { column: number; label: string }[] = [];
  for (let month = startDate.getMonth(); month < 12; month++) {
    const first = month === startDate.getMonth() ? startDate : new Date(year, month, 1);
    const offset = Math.round((first.getTime() - startDate.getTime()) / (DAY_SEC * 1000));
    const column = Math.floor((pad + offset) / 7);
    const prev = out[out.length - 1];
    // Labels closer than three columns would overlap.
    if (prev && column - prev.column < 3) continue;
    out.push({ column, label: fmt.format(new Date(year, month, 1)) });
  }
  return out;
}

function hoursMinutes(t: TFunction, sec: number): string {
  const { hours, minutes } = splitHoursMinutes(sec);
  const h = t('statistics.rewindHourUnit');
  const m = t('statistics.rewindMinuteUnit');
  if (hours === 0) return `${minutes} ${m}`;
  if (minutes === 0) return `${hours} ${h}`;
  return `${hours} ${h} ${minutes} ${m}`;
}

function percent(locale: string, value: number): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(value / 100);
}

function monogram(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase() : '?';
}

export function buildRecapSlides(source: RecapSlideSource, opts: BuildSlidesOptions): RecapSlide[] {
  const { t, locale, funFact } = opts;
  const { recap, summary, heatmap, year } = source;
  const num = (n: number) => n.toLocaleString(locale);
  const base = {
    footerLeft: t('statistics.recapExportTitle', { year }),
    footerRight: t(source.source === 'hub' ? 'statistics.sourceAllDevices' : 'statistics.rewindLocalFirstTitle'),
  };
  const slides: RecapSlide[] = [];

  slides.push({
    ...base,
    key: 'intro',
    kind: 'intro',
    name: t('statistics.recapIntroKicker'),
    kicker: t('statistics.recapIntroKicker'),
    title: t('statistics.recapCardTitle', { year }),
    hint: t('statistics.recapIntroHint'),
  });

  const time = splitDaysHoursMinutes(recap.totalListenedSec);
  const parts: RecapFact[] = [];
  if (time.days > 0) parts.push({ value: num(time.days), label: t('statistics.recapUnitDays', { count: time.days }) });
  if (time.days > 0 || time.hours > 0) {
    parts.push({ value: num(time.hours), label: t('statistics.recapUnitHours', { count: time.hours }) });
  }
  parts.push({ value: num(time.minutes), label: t('statistics.recapUnitMinutes', { count: time.minutes }) });
  slides.push({
    ...base,
    key: 'time',
    kind: 'time',
    name: t('statistics.playerSummaryTime'),
    kicker: t('statistics.recapTimeKicker'),
    parts,
    facts: [
      { value: num(summary.listeningDayCount), label: t('statistics.recapStatDays') },
      { value: num(summary.trackPlayCount), label: t('statistics.recapStatPlays') },
    ],
    funFact: funFact
      ? {
          kicker: t('statistics.recapFunFactKicker'),
          value: formatFunFactValue(funFact, funFactAmount(funFact, recap.totalListenedSec), locale),
          label: t(`statistics.recapFact${funFact.id}`),
        }
      : null,
  });

  if (heatmap.some(d => d.trackPlayCount > 0)) {
    const start = calendarStartDate(source);
    const { cells, weeks } = calendarCells(year, start, heatmap);
    const streak = longestListeningStreak(heatmap.filter(d => d.trackPlayCount > 0).map(d => d.date));
    const lines: string[] = [];
    if (streak > 1) lines.push(t('statistics.recapStreak', { count: streak }));
    if (recap.busiestDay) {
      const busiest = splitHoursMinutes(recap.busiestDay.listenedSec);
      lines.push(
        t('statistics.recapBusiestDay', {
          date: parseDateKey(recap.busiestDay.date).toLocaleDateString(locale, { month: 'long', day: 'numeric' }),
          hours: busiest.hours,
          minutes: busiest.minutes,
        }),
      );
    }
    slides.push({
      ...base,
      key: 'calendar',
      kind: 'calendar',
      name: t('statistics.recapCalendarTitle'),
      kicker: t('statistics.recapCalendarKicker'),
      title: t('statistics.recapCalendarTitle'),
      since:
        start === `${year}-01-01`
          ? null
          : t('statistics.recapCalendarSince', {
              date: parseDateKey(start).toLocaleDateString(locale, { month: 'long', day: 'numeric' }),
            }),
      cells,
      weeks,
      months: calendarMonths(start, year, locale),
      lines,
    });
  }

  const persona = listeningPersona(recap.hourlyPlayCounts);
  if (persona) {
    const window = PERSONA_WINDOWS[persona];
    const max = Math.max(...recap.hourlyPlayCounts, 1);
    const inWindow = (h: number) =>
      window.from < window.to ? h >= window.from && h < window.to : h >= window.from || h < window.to;
    slides.push({
      ...base,
      key: 'persona',
      kind: 'persona',
      name: t('statistics.recapPersonaTitle'),
      kicker: t('statistics.recapPersonaTitle'),
      title: t(`statistics.recapPersona${persona[0].toUpperCase()}${persona.slice(1)}`),
      body: t('statistics.rewindPersonaBody', { from: window.from, to: window.to }),
      hours: recap.hourlyPlayCounts.map(n => n / max),
      highlight: recap.hourlyPlayCounts.map((_, h) => inWindow(h)),
      axis: ['0', '6', '12', '18', '24'],
    });
  }

  const leadArtist = recap.topArtists[0];
  if (leadArtist) {
    slides.push({
      ...base,
      key: 'artist',
      kind: 'artist',
      name: t('statistics.rewindArtistTitle'),
      kicker: t('statistics.rewindArtistTitle'),
      title: leadArtist.name,
      monogram: monogram(leadArtist.name),
      image: source.topArtistImage ?? null,
      facts: [
        { value: hoursMinutes(t, leadArtist.listenedSec), label: t('statistics.rewindListeningTime') },
        ...(recap.topArtistSessionCount > 0
          ? [{ value: num(recap.topArtistSessionCount), label: t('statistics.rewindSessions') }]
          : []),
      ],
      list: recap.topArtists.slice(1).map((a, i) => ({
        rank: i + 2,
        name: a.name,
        secondary: null,
        value: hoursMinutes(t, a.listenedSec),
      })),
    });
  }

  const leadAlbum = recap.topAlbums[0];
  if (leadAlbum) {
    const plays = t('statistics.recapPlays', { count: leadAlbum.playCount });
    slides.push({
      ...base,
      key: 'album',
      kind: 'album',
      name: t('statistics.rewindAlbumTitle'),
      kicker: t('statistics.rewindAlbumTitle'),
      title: leadAlbum.name,
      label: leadAlbum.secondary ? `${leadAlbum.secondary} · ${plays}` : plays,
      cover: leadAlbum.albumId
        ? { albumId: leadAlbum.albumId, coverArtId: leadAlbum.coverArtId, serverId: leadAlbum.serverId }
        : null,
    });
  }

  const leadTrack = recap.topTracks[0];
  if (leadTrack) {
    slides.push({
      ...base,
      key: 'tracks',
      kind: 'tracks',
      name: t('statistics.recapTopTracks'),
      kicker: t('statistics.recapTopTracks'),
      title: leadTrack.name,
      label: t('statistics.recapPlays', { count: leadTrack.playCount }),
      list: recap.topTracks.map((tr, i) => ({
        rank: i + 1,
        name: tr.name,
        secondary: tr.secondary,
        value: `${num(tr.playCount)}×`,
      })),
    });
  }

  if (recap.topGenres.length > 0) {
    const total = Math.max(recap.totalListenedSec, 1);
    const max = Math.max(...recap.topGenres.map(g => g.listenedSec), 1);
    slides.push({
      ...base,
      key: 'genres',
      kind: 'genres',
      name: t('statistics.recapTopGenres'),
      kicker: t('statistics.recapTopGenres'),
      title: t('statistics.recapGenresTitle', { name: recap.topGenres[0].name }),
      bars: recap.topGenres.map(g => ({
        name: g.name,
        value: percent(locale, Math.round((g.listenedSec / total) * 100)),
        fraction: g.listenedSec / max,
      })),
      caption: t('statistics.recapGenresCaption'),
    });
  }

  const facts: RecapFact[] = [];
  const lossless = losslessPercent(recap.losslessListenedSec, recap.totalListenedSec);
  if (lossless !== null && lossless > 0) {
    facts.push({ value: percent(locale, lossless), label: t('statistics.recapLosslessBody') });
  }
  if (recap.longestSessionSec > 0) {
    facts.push({ value: hoursMinutes(t, recap.longestSessionSec), label: t('statistics.rewindLongestSession') });
  }
  const completion = completionPercent(summary.fullCount, summary.partialCount);
  if (completion !== null) {
    facts.push({ value: percent(locale, completion), label: t('statistics.recapCompletionLabel') });
  }
  if (recap.newArtistCount > 0 || facts.length > 0) {
    slides.push({
      ...base,
      key: 'discoveries',
      kind: 'discoveries',
      name: t('statistics.recapDiscoveriesTitle'),
      value: recap.newArtistCount > 0 ? num(recap.newArtistCount) : null,
      label: recap.newArtistCount > 0 ? t('statistics.recapDiscoveriesBody', { count: recap.newArtistCount }) : null,
      kicker: t('statistics.recapDiscoveriesTitle'),
      facts,
    });
  }

  return slides;
}
