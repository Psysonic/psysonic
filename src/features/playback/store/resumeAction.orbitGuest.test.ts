import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getSong: vi.fn() }));

vi.mock('@/lib/api/subsonicLibrary', () => ({ getSong: mocks.getSong }));
vi.mock('@/store/orbitRuntime', async importOriginal => ({
  ...(await importOriginal<typeof import('@/store/orbitRuntime')>()),
  orbitSnapshot: () => ({
    role: 'guest',
    phase: 'active',
    serverId: 'srv',
    state: {
      isPlaying: true,
      positionMs: 30_000,
      positionAt: Date.now(),
      currentTrack: { trackId: 'ext-tidal-song-1', addedBy: 'host', addedAt: 1 },
    },
  }),
}));

import { runResume } from './resumeAction';

it('an Orbit guest catches up under the host track id when the server answers with another', async () => {
  // A proxy answers for a streaming track it has since downloaded under the new library id.
  mocks.getSong.mockResolvedValue({ id: 'local-1', title: 'Now Local', duration: 100 });
  const player = {
    currentTrack: { id: 'guest-own-track' } as { id: string },
    playTrack: vi.fn((track: { id: string }) => { player.currentTrack = track; }),
    seek: vi.fn(),
  };
  runResume(vi.fn(), () => player as never);
  await vi.waitFor(() => expect(player.seek).toHaveBeenCalledOnce(), { timeout: 2_000 });
  expect(player.playTrack.mock.calls[0][0]).toMatchObject({ id: 'ext-tidal-song-1', title: 'Now Local' });
});
