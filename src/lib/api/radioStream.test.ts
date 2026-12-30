import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onInvoke } from '@/test/mocks/tauri';
import { openRadioStream } from './radioStream';

const STATION = 'https://station.example/live';
const close = vi.fn();
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

let load: AbortController;
beforeEach(() => {
  load = new AbortController();
  close.mockReset();
  onInvoke('radio_stream_open', () => ({ id: 7, contentType: 'audio/mpeg', contentLength: null }));
  onInvoke('radio_stream_close', close);
});

describe('openRadioStream', () => {
  it('pulls one chunk per read and ends on an empty one', async () => {
    const chunks = [[1, 2], [3], []];
    const read = vi.fn(() => Uint8Array.from(chunks.shift()!).buffer);
    onInvoke('radio_stream_read', read);

    const { contentType, body } = await openRadioStream(STATION, load.signal);
    expect(contentType).toBe('audio/mpeg');
    await settle();
    expect(read).not.toHaveBeenCalled();

    const reader = body.getReader();
    expect([...(await reader.read()).value!]).toEqual([1, 2]);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ id: 7 });
    expect([...(await reader.read()).value!]).toEqual([3]);
    expect((await reader.read()).done).toBe(true);
  });

  it('fails the read when the connection drops', async () => {
    onInvoke('radio_stream_read', () => { throw new Error('reset'); });
    const { body } = await openRadioStream(STATION, load.signal);
    await expect(body.getReader().read()).rejects.toThrow('reset');
  });

  it('rejects when the station cannot be reached', async () => {
    onInvoke('radio_stream_open', () => { throw 'HTTP 404'; });
    await expect(openRadioStream(STATION, load.signal)).rejects.toBeDefined();
  });

  it('disconnects when the station is stopped or the body is cancelled', async () => {
    await openRadioStream(STATION, load.signal);
    load.abort();
    await settle();
    expect(close).toHaveBeenCalledWith({ id: 7 });

    close.mockReset();
    const { body } = await openRadioStream(STATION, new AbortController().signal);
    await body.cancel();
    expect(close).toHaveBeenCalledWith({ id: 7 });
  });

  it('gives up at once when stopped while connecting, and closes the late connection', async () => {
    let connect!: (info: unknown) => void;
    onInvoke('radio_stream_open', () => new Promise(resolve => { connect = resolve; }));
    const pending = openRadioStream(STATION, load.signal);
    await settle();
    load.abort();
    await expect(pending).rejects.toThrow();
    expect(close).not.toHaveBeenCalled();
    connect({ id: 8, contentType: 'audio/mpeg', contentLength: null });
    await settle();
    expect(close).toHaveBeenCalledWith({ id: 8 });
  });
});
