import { describe, expect, it } from 'vitest';

import { MAX_HUB_FRAME_CHARS, readHubDevices, readHubFrame, readHubRemoteState, readHubRoomId, readHubRooms } from './hubMessages';

describe('reading hub messages', () => {
  it('keeps a well-formed device list as it is', () => {
    const devices = [
      { id: 'living', name: 'Living room', kind: 'desktop', active: true },
      { id: 'phone', name: 'Phone', kind: 'phone', active: false, follower: true, groupCapable: true, server: ['abcdef0123'] },
    ];
    expect(readHubDevices(devices)).toEqual(devices);
  });

  it('keeps TVs and the volume lock of phones and TVs', () => {
    const devices = [
      { id: 'tv', name: 'Living room TV', kind: 'tv', active: true, fixedVolume: true },
      { id: 'cast', name: 'Kitchen speaker', kind: 'phone', active: false, castFrom: 'Phone' },
    ];
    expect(readHubDevices(devices)).toEqual(devices);
    expect(readHubDevices([{ id: 'x', kind: 'phone', active: false, fixedVolume: 'yes' }]))
      .toEqual([{ id: 'x', name: '', kind: 'phone', active: false }]);
  });

  it('gives an empty list for anything that is not an array', () => {
    expect(readHubDevices('devices')).toEqual([]);
    expect(readHubDevices({ length: 1, 0: {} })).toEqual([]);
    expect(readHubDevices(undefined)).toEqual([]);
    expect(readHubDevices(null)).toEqual([]);
  });

  it('leaves out malformed entries and repairs fields a list or icon lookup would trip over', () => {
    const read = readHubDevices([
      null,
      'device',
      { name: 'no id' },
      { id: 'a', name: { toString: 1 }, kind: 'constructor', active: 'yes', server: 'abc' },
      { id: 'a', name: 'duplicate id', kind: 'web', active: true },
      { id: 'b', name: 'Web', kind: 'web', active: true, server: ['k1', 5, null] },
    ]);
    expect(read).toEqual([
      { id: 'a', name: '', kind: 'desktop', active: false },
      { id: 'b', name: 'Web', kind: 'web', active: true, server: ['k1'] },
    ]);
  });

  it('caps the number of devices', () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({ id: `d${i}`, name: 'x', kind: 'desktop', active: false }));
    expect(readHubDevices(many).length).toBe(1000);
    // A household-sized list is kept whole, so a device far down the list still finds itself.
    expect(readHubDevices(many.slice(0, 200)).length).toBe(200);
  });

  it('reads a playback state and drops fields of the wrong type', () => {
    expect(readHubRemoteState({
      from: 'living', ts: 5, trackId: 't1', title: 'Song', artist: { evil: true }, album: 7,
      durationSec: 200, positionSec: -4, playing: true, volume: 9, shuffle: 'no', repeat: 'sometimes',
    })).toEqual({
      from: 'living', ts: 5, trackId: 't1', title: 'Song',
      durationSec: 200, positionSec: 0, playing: true, volume: 1,
    });
  });

  it('gives null for a state without a sender or of the wrong shape', () => {
    expect(readHubRemoteState(null)).toBeNull();
    expect(readHubRemoteState('state')).toBeNull();
    expect(readHubRemoteState([])).toBeNull();
    expect(readHubRemoteState({ title: 'Song' })).toBeNull();
    expect(readHubRemoteState({ from: 5 })).toBeNull();
  });

  it('shortens overlong text instead of passing it on', () => {
    const state = readHubRemoteState({ from: 'living', title: 'x'.repeat(5000) });
    expect(state?.title?.length).toBe(512);
  });

  it('parses a frame only when it is an object with a string type', () => {
    expect(readHubFrame('{"t":"devices","devices":[]}')).toEqual({ t: 'devices', devices: [] });
    expect(readHubFrame('not json')).toBeNull();
    expect(readHubFrame('"text"')).toBeNull();
    expect(readHubFrame('[1,2]')).toBeNull();
    expect(readHubFrame('null')).toBeNull();
    expect(readHubFrame('{"t":5}')).toBeNull();
    expect(readHubFrame(new Uint8Array(4))).toBeNull();
  });

  it('refuses a frame that is too large to be a hub message', () => {
    const big = JSON.stringify({ t: 'state', pad: 'x'.repeat(MAX_HUB_FRAME_CHARS) });
    expect(readHubFrame(big)).toBeNull();
  });
});

describe('reading the rooms', () => {
  // The test value of docs/PROTOCOL.md, "Rooms" (Psysonic/psysonic-hub).
  const A = 'r-5a80d5bd7179';
  const B = 'r-0d955ec0cd18';

  it('reads the documented room list', () => {
    expect(readHubRooms([{ id: A, name: 'Server A', active: null }, { id: B, active: 'phone' }])).toEqual([
      { id: A, name: 'Server A', active: null },
      { id: B, active: 'phone' },
    ]);
    expect(readHubRooms([{ id: A, name: 'Server A', n: 1, active: null }, { id: B, name: 'Server A', n: 2, active: null }])
      .map(r => r.n)).toEqual([1, 2]);
  });

  it('drops malformed rooms and fields', () => {
    expect(readHubRooms('nope')).toEqual([]);
    expect(readHubRooms([null, { name: 'no id' }, { id: A, active: 1 }, { id: A, active: null }])).toEqual([{ id: A, active: null }]);
    expect(readHubRooms([{ id: A, name: 42, n: -1, active: null }])).toEqual([{ id: A, active: null }]);
    expect(readHubRooms([{ id: A, name: '   ', n: 1.5, active: null }])).toEqual([{ id: A, active: null }]);
  });

  it('keeps the room of each player and of this device', () => {
    expect(readHubDevices([{ id: 'pc', name: 'PC', kind: 'desktop', active: false, room: A }])[0].room).toBe(A);
    expect(readHubDevices([{ id: 'pc', name: 'PC', kind: 'desktop', active: false, room: 7 }])[0]).not.toHaveProperty('room');
    expect(readHubRoomId(A)).toBe(A);
    expect(readHubRoomId(null)).toBeNull();
  });
});
