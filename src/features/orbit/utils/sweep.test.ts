import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPlaylistsForServer: vi.fn(),
  getPlaylistForServer: vi.fn(),
  updatePlaylist: vi.fn(),
}));

vi.mock('@/lib/api/subsonicPlaylists', () => mocks);

import { ORBIT_OUTBOX_SUGGESTION_LIMIT } from '@/features/orbit/utils/constants';
import { sweepGuestOutboxes } from '@/features/orbit/utils/sweep';

function outbox(comment: unknown, songIds: string[] = []) {
  const name = '__psyorbit_aaaa1111_from_bob__';
  mocks.getPlaylistsForServer.mockResolvedValue([{ id: 'ob', name }]);
  mocks.getPlaylistForServer.mockResolvedValue({
    playlist: { id: 'ob', name, comment: JSON.stringify(comment) },
    songs: songIds.map(id => ({ id })),
  });
}

beforeEach(() => {
  Object.values(mocks).forEach(mock => mock.mockReset());
});

describe('sweepGuestOutboxes', () => {
  it('reads suggestions from the outbox comment next to the track list', async () => {
    outbox({ ts: 5, s: ['ext-tidal-song-1'] }, ['local-1']);
    const [snap] = await sweepGuestOutboxes('aaaa1111', 'host', 'srv');
    expect(snap).toMatchObject({ user: 'bob', trackIds: ['local-1', 'ext-tidal-song-1'], lastHeartbeat: 5 });
    // The host clears only the track list; the comment is the guest's to rewrite.
    expect(mocks.updatePlaylist).toHaveBeenCalledExactlyOnceWith('ob', [], 1, 'srv');
  });

  it('does not clear an outbox whose suggestions are all in the comment', async () => {
    outbox({ ts: 5, s: ['ext-tidal-song-1'] });
    await sweepGuestOutboxes('aaaa1111', 'host', 'srv');
    expect(mocks.updatePlaylist).not.toHaveBeenCalled();
  });

  it('drops malformed comment entries and caps the rest', async () => {
    const ids = Array.from({ length: ORBIT_OUTBOX_SUGGESTION_LIMIT + 5 }, (_, i) => `ext-tidal-song-${i}`);
    // An empty or oversized id would only bloat the session history the host publishes.
    outbox({ ts: 5, s: [42, null, '', 'x'.repeat(1500), ...ids] });
    const [snap] = await sweepGuestOutboxes('aaaa1111', 'host', 'srv');
    expect(snap.trackIds).toEqual(ids.slice(0, ORBIT_OUTBOX_SUGGESTION_LIMIT));
  });
});
