import { beforeEach, describe, expect, it } from 'vitest';
import { isScrobbleExcluded, isServerPlayExcluded, useScrobbleExclusionStore } from './scrobbleExclusionStore';

const { setExcluded, setAlsoOnServer } = useScrobbleExclusionStore.getState();

beforeEach(() => useScrobbleExclusionStore.setState({ artists: [], alsoOnServer: false }));

describe('excluded artists', () => {
  it('are recognised as the whole line or as the main artist, not as a guest', () => {
    setExcluded(' Band ', true);
    expect(isScrobbleExcluded({ artist: 'band' })).toBe(true);
    expect(isScrobbleExcluded({ artist: 'Band feat. Guest' })).toBe(true);
    expect(isScrobbleExcluded({ artist: 'Band, Guest', artists: ['Band', 'Guest'] })).toBe(true);
    expect(isScrobbleExcluded({ artist: 'Band, Guest', artists: [{ id: '1', name: 'Band' }] })).toBe(true);
    expect(isScrobbleExcluded({ artist: 'Guest feat. Band' })).toBe(false);
    expect(isScrobbleExcluded({ artist: 'Bandage' })).toBe(false);
    expect(isScrobbleExcluded({ artist: '' })).toBe(false);
  });

  it('are listed once and can be taken back', () => {
    setExcluded('Band', true);
    setExcluded('BAND', true);
    expect(useScrobbleExclusionStore.getState().artists).toEqual(['BAND']);
    setExcluded('band', false);
    expect(isScrobbleExcluded({ artist: 'Band' })).toBe(false);
  });

  it('are held back from the music server only when asked for', () => {
    setExcluded('Band', true);
    expect(isServerPlayExcluded({ artist: 'Band' })).toBe(false);
    setAlsoOnServer(true);
    expect(isServerPlayExcluded({ artist: 'Band' })).toBe(true);
    expect(isServerPlayExcluded({ artist: 'Other' })).toBe(false);
    expect(isServerPlayExcluded(undefined)).toBe(false);
  });
});
