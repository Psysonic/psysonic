import { commands } from '@/generated/bindings';

export interface BandsintownEvent {
  datetime: string;
  venueName: string;
  venueCity: string;
  venueRegion: string;
  venueCountry: string;
  url: string;
  onSaleDatetime: string;
  lineup: string[];
}

/**
 * Result of a tour-date lookup. `null` means the source gave no usable answer
 * (network error, rejected request, unexpected response), which the UI shows
 * by hiding the tour section. An empty array means the artist has no upcoming
 * shows.
 */
export type TourEventsResult = BandsintownEvent[] | null;

const cache = new Map<string, TourEventsResult>();
const inflight = new Map<string, Promise<TourEventsResult>>();

function cacheKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Fetch upcoming events for an artist. Results are cached in RAM for the session
 * (no TTL — restart drops them). Concurrent calls for the same artist share one
 * inflight promise. Resolves to `null` when the source is unavailable — never throws.
 */
export async function fetchBandsintownEvents(artistName: string): Promise<TourEventsResult> {
  const key = cacheKey(artistName);
  if (!key) return [];
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const pending = inflight.get(key);
  if (pending) return pending;

  const promise = (async (): Promise<TourEventsResult> => {
    try {
      const res = await commands.fetchBandsintownEvents(artistName);
      if (res.status === 'error') {
        cache.set(key, null);
        return null;
      }
      const events: BandsintownEvent[] = res.data.map(r => ({
        datetime: r.datetime,
        venueName: r.venue_name,
        venueCity: r.venue_city,
        venueRegion: r.venue_region,
        venueCountry: r.venue_country,
        url: r.url,
        onSaleDatetime: r.on_sale_datetime,
        lineup: r.lineup ?? [],
      }));
      cache.set(key, events);
      return events;
    } catch {
      cache.set(key, null);
      return null;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, promise);
  return promise;
}
