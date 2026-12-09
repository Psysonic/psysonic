import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchSessionTrack } from './sessionTrack';

const mocks = vi.hoisted(() => ({ getSongForServer: vi.fn() }));
vi.mock('@/lib/api/subsonicLibrary', () => ({ getSongForServer: mocks.getSongForServer }));

describe('fetchSessionTrack', () => {
  beforeEach(() => mocks.getSongForServer.mockReset());

  it('keeps the session id when the server answers with another', async () => {
    mocks.getSongForServer.mockResolvedValue({ id: 'lib-42', title: 'Song', duration: 200, serverId: 'srv' });
    const track = await fetchSessionTrack('srv', 'ext-tidal-song-1');
    expect(mocks.getSongForServer).toHaveBeenCalledWith('srv', 'ext-tidal-song-1');
    expect(track).toMatchObject({ id: 'ext-tidal-song-1', title: 'Song', duration: 200 });
  });

  it('keeps a library id unchanged', async () => {
    mocks.getSongForServer.mockResolvedValue({ id: 'lib-7', title: 'Song', duration: 100, serverId: 'srv' });
    expect((await fetchSessionTrack('srv', 'lib-7'))?.id).toBe('lib-7');
  });

  it('is null when the server has no such track', async () => {
    mocks.getSongForServer.mockResolvedValue(null);
    expect(await fetchSessionTrack('srv', 'gone')).toBeNull();
  });
});
