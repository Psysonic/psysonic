import { useEffect, useState } from 'react';
import {
  libraryGetPlayerStatsHeatmap,
  libraryGetPlayerStatsYearBounds,
  libraryGetPlayerStatsYearRecap,
  libraryGetPlayerStatsYearSummary,
  type PlaySessionHeatmapDay,
  type PlaySessionYearRecap,
  type PlaySessionYearSummary,
} from '@/lib/api/library';
import { useAuthStore } from '@/store/authStore';
import { resolveRecapArtistImage } from '@/features/stats/utils/recapSlides/artistImage';
import type { RecapArtistImage } from '@/features/stats/utils/recapSlides/model';

export interface YearRecapData {
  year: number;
  recap: PlaySessionYearRecap;
  summary: PlaySessionYearSummary;
  heatmap: PlaySessionHeatmapDay[];
  /** First year with recorded plays; the recap calendar starts at the first play in it. */
  firstYear: number | null;
  /** Library artist behind the top artist, for the artist slide image. */
  topArtistImage: RecapArtistImage | null;
}

/**
 * Loads everything the recap story and its slide images need in one pass. `requestId`
 * gates the fetch (0 = never asked) so the panel can mount the hook without
 * paying for the queries until the user opens the recap — and bumping it
 * retries after a failed load, which a boolean gate could not express.
 */
export function useYearRecapData(year: number, requestId: number): {
  data: YearRecapData | null;
  loading: boolean;
  error: boolean;
} {
  const [data, setData] = useState<YearRecapData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (requestId === 0) return;
    if (data?.year === year) return;
    let cancelled = false;
    // React Compiler set-state-in-effect rule: state set from an async result resolved in this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(false);
    Promise.all([
      libraryGetPlayerStatsYearRecap(year),
      libraryGetPlayerStatsYearSummary(year),
      libraryGetPlayerStatsHeatmap(year),
      libraryGetPlayerStatsYearBounds(),
    ])
      .then(async ([recap, summary, heatmap, bounds]) => {
        const { activeServerId, servers } = useAuthStore.getState();
        const topArtistImage = await resolveRecapArtistImage(
          recap,
          activeServerId,
          servers.map(s => s.id),
        ).catch(() => null);
        if (cancelled) return;
        setData({ year, recap, summary, heatmap, firstYear: bounds.minYear, topArtistImage });
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(true);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [year, requestId, data?.year]);

  return { data: data?.year === year ? data : null, loading, error };
}
