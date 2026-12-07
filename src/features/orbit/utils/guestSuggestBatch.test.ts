import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeInitialOrbitState } from '@/features/orbit/api/orbit';
import { useOrbitStore } from '@/features/orbit/store/orbitStore';
import { useAuthStore } from '@/store/authStore';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { approveOrbitSuggestion, suggestOrbitTracks } from './guest';

const mocks = vi.hoisted(() => ({
  log: [] as string[],
  outbox: [] as string[],
  showToast: vi.fn(),
  getSongForServer: vi.fn(),
}));

vi.mock('@/lib/api/subsonicPlaylists', () => ({
  getPlaylistsForServer: vi.fn(),
  createPlaylist: vi.fn(),
  deletePlaylist: vi.fn(),
  getPlaylistForServer: vi.fn(async () => {
    mocks.log.push(`read:${mocks.outbox.join('+')}`);
    return { songs: mocks.outbox.map(id => ({ id })) };
  }),
  addSongsToPlaylist: vi.fn(async (_playlistId: string, ids: string[]) => {
    await new Promise(resolve => setTimeout(resolve, 5));
    mocks.outbox.push(...ids);
    mocks.log.push(`add:${ids.join('+')}`);
  }),
  updatePlaylistMeta: vi.fn(async (_id: string, name: string, comment: string) => {
    mocks.log.push(`comment:${name}:${(JSON.parse(comment) as { s?: string[] }).s?.join('+')}`);
  }),
}));
vi.mock('@/lib/dom/toast', () => ({ showToast: mocks.showToast }));
vi.mock('@/lib/api/subsonicLibrary', () => ({ getSongForServer: mocks.getSongForServer }));

/** `commentSuggestions: false` stands for a host build that reads only the outbox track list. */
function bindSession(suggestionBlocked: string[] = [], commentSuggestions = false, role: 'guest' | 'host' = 'guest') {
  const state = { ...makeInitialOrbitState({ sid: 'sess', host: 'host', name: 'Room' }), suggestionBlocked, commentSuggestions };
  useOrbitStore.setState({
    role,
    phase: 'active',
    serverId: 'srv',
    sessionId: 'sess',
    sessionPlaylistId: 'session-pl',
    outboxPlaylistId: 'outbox-pl',
    state,
    pendingSuggestions: [],
  });
}

describe('suggestOrbitTracks', () => {
  beforeEach(() => {
    mocks.log = [];
    mocks.outbox = [];
    mocks.showToast.mockClear();
    useAuthStore.setState({ activeServerId: 'srv', servers: [{ id: 'srv', username: 'guest', name: 'Home', url: 'http://srv', password: '' }] as never });
  });

  it('suggests the tracks one after another and confirms once', async () => {
    bindSession();
    await suggestOrbitTracks([{ id: 'a1', serverId: 'srv' }, { id: 'a2', serverId: 'srv' }, { id: 'a3', serverId: 'srv' }]);
    // Each read sees the previous append: no two suggestions race on the outbox.
    expect(mocks.log).toEqual(['read:', 'add:a1', 'read:a1', 'add:a2', 'read:a1+a2', 'add:a3']);
    expect(useOrbitStore.getState().pendingSuggestions).toEqual(['a1', 'a2', 'a3']);
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/ctxSuggestedToast|Suggested/), 2200, 'info');
  });

  it('a muted guest gets the muted notice and nothing is written', async () => {
    bindSession(['guest']);
    await suggestOrbitTracks([{ id: 'a1', serverId: 'srv' }, { id: 'a2', serverId: 'srv' }]);
    expect(mocks.log).toEqual([]);
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/suggestBlockedMuted|muted/i), 3500, 'error');
  });

  it('sends suggestions in the outbox comment when the host reads them there', async () => {
    bindSession([], true);
    await suggestOrbitTracks([{ id: 'ext-tidal-song-1', serverId: 'srv' }, { id: 'a2', serverId: 'srv' }]);
    // No track-list add: a proxy would download a streaming track before answering one.
    expect(mocks.log).toEqual([
      'comment:__psyorbit_sess_from_guest__:ext-tidal-song-1',
      'comment:__psyorbit_sess_from_guest__:ext-tidal-song-1+a2',
    ]);
    expect(useOrbitStore.getState().pendingSuggestions).toEqual(['ext-tidal-song-1', 'a2']);
  });
});

describe('approveOrbitSuggestion', () => {
  it('queues the track under the suggested id when the server answers with another', async () => {
    bindSession([], true, 'host');
    const enqueue = vi.fn();
    usePlayerStore.setState({ enqueue });
    // A proxy answers for a streaming track it has since downloaded under the new library id.
    mocks.getSongForServer.mockResolvedValue({ id: 'local-1', title: 'Now Local', duration: 1 });
    await approveOrbitSuggestion({ trackId: 'ext-tidal-song-1', addedBy: 'guest', addedAt: 1 });
    expect(enqueue).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'ext-tidal-song-1', title: 'Now Local' })]);
  });
});
