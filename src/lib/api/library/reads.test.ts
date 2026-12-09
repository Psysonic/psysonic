import { beforeEach, describe, expect, it } from 'vitest';
import { onInvoke } from '@/test/mocks/tauri';
import { libraryUpsertSongsFromApi } from './reads';
import { useAuthStore } from '@/store/authStore';

beforeEach(() => {
  useAuthStore.setState({
    servers: [{ id: 'profile-s1', name: 'S1', url: 'https://s1.example', username: 'u', password: 'p' }],
    activeServerId: 'profile-s1',
  });
});

describe('libraryUpsertSongsFromApi', () => {
  it('never seeds the index with songs the server marks external', async () => {
    let captured: { songs: { id: string }[] } | undefined;
    onInvoke('library_upsert_songs_from_api', args => {
      captured = args as typeof captured;
      return 1;
    });

    await libraryUpsertSongsFromApi('profile-s1', [
      { id: 'local-1', isExternal: false },
      { id: 'ext-tidal-song-1', isExternal: true },
      { id: 'local-2' },
    ]);

    expect(captured?.songs.map(s => s.id)).toEqual(['local-1', 'local-2']);
  });
});
