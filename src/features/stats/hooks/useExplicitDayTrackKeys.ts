import { useEffect, useState } from 'react';
import { libraryGetTracksBatchChunked } from '@/lib/api/library';
import type { PlaySessionDayTrack } from '@/lib/api/library';
import { isExplicit } from '@/lib/media/explicitStatus';
import { useThemeStore } from '@/store/themeStore';

const EMPTY: ReadonlySet<string> = new Set();

type TrackRef = Pick<PlaySessionDayTrack, 'serverId' | 'trackId'>;

export function dayTrackKey(track: TrackRef): string {
  return `${track.serverId}:${track.trackId}`;
}

/**
 * Listening history keeps only the title and artist of each play, so whether a
 * track is explicit comes from the local index — read once per opened day, and
 * only while the badges are switched on.
 */
export function useExplicitDayTrackKeys(tracks: readonly TrackRef[]): ReadonlySet<string> {
  const enabled = useThemeStore(s => s.showExplicitBadges);
  const [result, setResult] = useState<{ tracks: readonly TrackRef[]; keys: ReadonlySet<string> } | null>(null);

  useEffect(() => {
    if (!enabled || tracks.length === 0) return;
    let cancelled = false;
    // Listens from other devices name no track of this library.
    const known = tracks.filter(t => t.trackId);
    if (known.length === 0) return;
    const refs = [...new Map(known.map(t => [dayTrackKey(t), { serverId: t.serverId, trackId: t.trackId }])).values()];
    void libraryGetTracksBatchChunked(refs).then(dtos => {
      if (cancelled) return;
      const keys = new Set<string>();
      for (const dto of dtos) {
        const raw = dto.rawJson;
        if (raw && typeof raw === 'object' && isExplicit(raw as { explicitStatus?: string })) {
          keys.add(dayTrackKey({ serverId: dto.serverId, trackId: dto.id }));
        }
      }
      setResult({ tracks, keys });
    });
    return () => { cancelled = true; };
  }, [enabled, tracks]);

  return enabled && result?.tracks === tracks ? result.keys : EMPTY;
}
