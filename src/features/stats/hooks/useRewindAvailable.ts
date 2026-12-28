import { useEffect, useState } from 'react';
import { readPlayerStats, usePlayerStatsSource } from '@/features/stats/source/usePlayerStatsSource';
import { usePlayerStatsRecordingEnabled } from '@/features/stats/hooks/usePlayerStatsRecordingEnabled';

/**
 * True once the year has recorded plays, so the Rewind announcement never
 * points at an empty recap. `enabled` keeps the query from running at all
 * while nothing would be shown anyway.
 */
export function useRewindAvailable(year: number, enabled: boolean): boolean {
  const recordingEnabled = usePlayerStatsRecordingEnabled();
  const { source } = usePlayerStatsSource();
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!enabled || !recordingEnabled) return;
    let cancelled = false;
    readPlayerStats(source, from => from.year(year))
      .then(({ summary }) => {
        if (!cancelled) setAvailable(summary.trackPlayCount > 0);
      })
      .catch(() => {
        if (!cancelled) setAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [year, source, enabled, recordingEnabled]);

  return enabled && recordingEnabled && available;
}
