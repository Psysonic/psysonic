import { useEffect, useState } from 'react';
import { libraryGetPlayerStatsYearSummary } from '@/lib/api/library';
import { usePlayerStatsRecordingEnabled } from '@/features/stats/hooks/usePlayerStatsRecordingEnabled';

/**
 * True once the year has recorded plays, so the Rewind announcement never
 * points at an empty recap. `enabled` keeps the query from running at all
 * while nothing would be shown anyway.
 */
export function useRewindAvailable(year: number, enabled: boolean): boolean {
  const recordingEnabled = usePlayerStatsRecordingEnabled();
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!enabled || !recordingEnabled) return;
    let cancelled = false;
    libraryGetPlayerStatsYearSummary(year)
      .then(summary => {
        if (!cancelled) setAvailable(summary.trackPlayCount > 0);
      })
      .catch(() => {
        if (!cancelled) setAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [year, enabled, recordingEnabled]);

  return enabled && recordingEnabled && available;
}
