import { beforeEach, describe, expect, it, vi } from 'vitest';

let activeServer = 'server-a';
let answerAlbum: (songs: unknown[]) => void = () => {};

vi.mock('@/lib/media/trackServerScope', () => ({ activeServerProfileId: () => activeServer }));
vi.mock('@/lib/api/subsonicLibrary', () => ({
  getAlbum: () => new Promise(resolve => (answerAlbum = songs => resolve({ album: {}, songs }))),
  getAlbumList: vi.fn(),
  getSong: vi.fn(),
}));

const { hubArtSize, hubArtwork, hubPlayableTracks, readHubBrowseRequest } = await import('./hubLibrary');

const song = (id: string, serverId?: string) => ({ id, title: id, artist: 'A', album: 'B', albumId: 'b', duration: 100, serverId });

describe('hubPlayableTracks', () => {
  beforeEach(() => {
    activeServer = 'server-a';
  });

  it('keeps the server the lookup went to, even when the user switches servers before it answers', async () => {
    const pending = hubPlayableTracks('album', 'al-1');
    activeServer = 'server-b';
    answerAlbum([song('s1'), song('s2')]);
    const tracks = await pending;
    expect(tracks.map(t => t.serverId)).toEqual(['server-a', 'server-a']);
  });

  it('a song that already names its server keeps it', async () => {
    const pending = hubPlayableTracks('album', 'al-1');
    answerAlbum([song('s1', 'server-c')]);
    expect((await pending)[0].serverId).toBe('server-c');
  });

  it('nothing is looked up without an id or for an unknown kind', async () => {
    expect(await hubPlayableTracks('album', '')).toEqual([]);
    expect(await hubPlayableTracks('artist', 'ar-1')).toEqual([]);
  });
});

describe('readHubBrowseRequest', () => {
  it('keeps a well-formed request', () => {
    expect(readHubBrowseRequest({ kind: 'albums', sort: 'recent', offset: 40 }))
      .toEqual({ kind: 'albums', sort: 'recent', offset: 40 });
    expect(readHubBrowseRequest({ kind: 'album', id: 'al-1' })).toMatchObject({ kind: 'album', id: 'al-1' });
    expect(readHubBrowseRequest({ kind: 'search', query: 'band' })).toMatchObject({ kind: 'search', query: 'band' });
  });

  it('refuses unknown kinds and requests without the id they need', () => {
    expect(readHubBrowseRequest(null)).toBeNull();
    expect(readHubBrowseRequest('albums')).toBeNull();
    expect(readHubBrowseRequest([])).toBeNull();
    expect(readHubBrowseRequest({ kind: 'users' })).toBeNull();
    expect(readHubBrowseRequest({ kind: 'toString' })).toBeNull();
    expect(readHubBrowseRequest({ kind: 'album' })).toBeNull();
    expect(readHubBrowseRequest({ kind: 'playlist', id: { $ne: '' } })).toBeNull();
    expect(readHubBrowseRequest({ kind: 'artist', id: 'x'.repeat(5000) })).toBeNull();
  });

  it('falls back for a sort or offset it does not know, and shortens a long query', () => {
    expect(readHubBrowseRequest({ kind: 'albums', sort: 'byHacker', offset: -5 }))
      .toEqual({ kind: 'albums', offset: 0 });
    expect(readHubBrowseRequest({ kind: 'artists', offset: 1e12 })).toMatchObject({ offset: 0 });
    expect(readHubBrowseRequest({ kind: 'artists', offset: '10' })).toMatchObject({ offset: 0 });
    expect(readHubBrowseRequest({ kind: 'search', query: 'q'.repeat(5000) })?.query?.length).toBe(200);
  });
});

describe('hub artwork size', () => {
  it('brings any requested size into the allowed range', () => {
    expect(hubArtSize(96)).toBe(96);
    expect(hubArtSize(300)).toBe(300);
    expect(hubArtSize(1)).toBe(32);
    expect(hubArtSize(100000)).toBe(1000);
    expect(hubArtSize(299.6)).toBe(300);
    expect(hubArtSize('300')).toBe(160);
    expect(hubArtSize(undefined)).toBe(160);
    expect(hubArtSize(Number.NaN)).toBe(160);
    expect(hubArtSize(-50)).toBe(160);
  });

  it('fetches nothing for a cover id that is not a short string', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await hubArtwork(null, 96)).toBeNull();
    expect(await hubArtwork({ id: 1 }, 96)).toBeNull();
    expect(await hubArtwork('c'.repeat(5000), 96)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
