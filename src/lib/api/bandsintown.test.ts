/**
 * A failed tour-date lookup resolves to `null` ("unavailable"), never to an
 * empty list, so the UI cannot mistake a blocked source for "no shows" (#1882).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchCommand = vi.hoisted(() => vi.fn());
vi.mock('@/generated/bindings', () => ({
  commands: { fetchBandsintownEvents: fetchCommand },
}));

beforeEach(() => {
  vi.resetModules();
  fetchCommand.mockReset();
});

async function load() {
  return (await import('@/lib/api/bandsintown')).fetchBandsintownEvents;
}

describe('fetchBandsintownEvents', () => {
  it('resolves to null when the command reports the source unavailable', async () => {
    fetchCommand.mockResolvedValue({ status: 'error', error: 'unavailable: HTTP 403' });
    const fetchEvents = await load();
    await expect(fetchEvents('Band')).resolves.toBeNull();
  });

  it('resolves to null when the command throws', async () => {
    fetchCommand.mockRejectedValue(new Error('ipc'));
    const fetchEvents = await load();
    await expect(fetchEvents('Band')).resolves.toBeNull();
  });

  it('resolves to an empty list for a real empty answer', async () => {
    fetchCommand.mockResolvedValue({ status: 'ok', data: [] });
    const fetchEvents = await load();
    await expect(fetchEvents('Band')).resolves.toEqual([]);
  });

  it('maps events and caches the result per artist', async () => {
    fetchCommand.mockResolvedValue({
      status: 'ok',
      data: [{
        datetime: '2027-04-23T20:30:00',
        venue_name: 'Hall',
        venue_city: 'City',
        venue_region: '',
        venue_country: 'Country',
        url: 'https://example.invalid/e',
        on_sale_datetime: '',
        lineup: ['Band'],
      }],
    });
    const fetchEvents = await load();
    const first = await fetchEvents('Band');
    expect(first).toEqual([{
      datetime: '2027-04-23T20:30:00',
      venueName: 'Hall',
      venueCity: 'City',
      venueRegion: '',
      venueCountry: 'Country',
      url: 'https://example.invalid/e',
      onSaleDatetime: '',
      lineup: ['Band'],
    }]);
    await fetchEvents(' band ');
    expect(fetchCommand).toHaveBeenCalledTimes(1);
  });
});
