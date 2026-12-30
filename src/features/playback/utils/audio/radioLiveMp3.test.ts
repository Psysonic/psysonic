import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/util/platform', () => ({ IS_WINDOWS: true, IS_LINUX: false, IS_MACOS: false }));
const openRadioStream = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/radioStream', () => ({ openRadioStream }));

import { attachLiveMp3, canPlayLiveMp3, openLiveMp3 } from './radioLiveMp3';

const URL_A = 'https://station.example/live';

class FakeBuffer extends EventTarget {
  appended: number[] = [];
  removed: [number, number][] = [];
  aborts = 0;
  start = 0;
  end = 0;
  get buffered() {
    return { length: this.end > this.start ? 1 : 0, start: () => this.start, end: () => this.end };
  }
  /** One byte stands for one second of audio. */
  appendBuffer(data: Uint8Array) {
    this.appended.push(...data);
    this.end += data.length;
    queueMicrotask(() => this.dispatchEvent(new Event('updateend')));
  }
  remove(from: number, to: number) {
    this.removed.push([from, to]);
    this.start = to;
    queueMicrotask(() => this.dispatchEvent(new Event('updateend')));
  }
  abort() { this.aborts += 1; }
}

let sources: FakeSource[] = [];
class FakeSource extends EventTarget {
  static isTypeSupported = (type: string) => type === 'audio/mpeg';
  buffer = new FakeBuffer();
  ended = false;
  constructor() { super(); sources.push(this); }
  addSourceBuffer() { return this.buffer; }
  endOfStream() { this.ended = true; }
}

function station(headers: Record<string, string> = { 'content-type': 'audio/mpeg' }) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ start: c => { controller = c; }, cancel });
  return {
    response: new Response(body, { headers }),
    send: (...bytes: number[]) => controller.enqueue(Uint8Array.from(bytes)),
    close: () => controller.close(),
    drop: () => controller.error(new Error('connection reset')),
    cancel,
  };
}

const fetchMock = vi.fn();
let load: AbortController;
let audio: { src: string; currentTime: number; paused: boolean };
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

async function attach(first = station()) {
  fetchMock.mockResolvedValueOnce(first.response);
  const reader = await openLiveMp3(URL_A, load.signal);
  const onLost = vi.fn();
  attachLiveMp3(audio as unknown as HTMLAudioElement, URL_A, reader!, load.signal, onLost);
  sources[0].dispatchEvent(new Event('sourceopen'));
  return { first, onLost, source: sources[0], buffer: sources[0].buffer };
}

beforeEach(() => {
  vi.useFakeTimers();
  sources = [];
  load = new AbortController();
  audio = { src: '', currentTime: 0, paused: false };
  fetchMock.mockReset();
  openRadioStream.mockReset();
  openRadioStream.mockRejectedValue(new Error('unreachable'));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('MediaSource', FakeSource);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:feed');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  load.abort();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openLiveMp3', () => {
  it('needs MediaSource with MP3 support', () => {
    expect(canPlayLiveMp3()).toBe(true);
    vi.stubGlobal('MediaSource', undefined);
    expect(canPlayLiveMp3()).toBe(false);
  });

  it.each(['audio/mpeg', 'audio/mpeg; charset=UTF-8', 'audio/mp3'])('accepts %s', async type => {
    fetchMock.mockResolvedValue(station({ 'content-type': type }).response);
    expect(await openLiveMp3(URL_A, load.signal)).not.toBeNull();
  });

  it('accepts a station that announces a made-up length', async () => {
    const headers = { 'content-type': 'audio/mpeg', 'content-length': '2147483647' };
    fetchMock.mockResolvedValue(station(headers).response);
    expect(await openLiveMp3(URL_A, load.signal)).not.toBeNull();
  });

  it.each([
    ['AAC', { 'content-type': 'audio/aac' }],
    ['a playlist', { 'content-type': 'audio/mpegurl' }],
    ['a finite file', { 'content-type': 'audio/mpeg', 'content-length': '1000' }],
  ])('leaves %s to the element and closes its own connection', async (_name, headers) => {
    fetchMock.mockResolvedValue(station(headers as Record<string, string>).response);
    expect(await openLiveMp3(URL_A, load.signal)).toBeNull();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('reads natively when the page may not', async () => {
    const { body } = station().response;
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    openRadioStream.mockResolvedValue({ contentType: 'audio/mpeg', contentLength: null, body });
    expect(await openLiveMp3(URL_A, load.signal)).not.toBeNull();
    expect(openRadioStream).toHaveBeenCalledWith(URL_A, expect.any(AbortSignal));
  });

  it('applies the same format check to a native stream and disconnects it', async () => {
    const { body } = station().response;
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    openRadioStream.mockResolvedValue({ contentType: 'audio/aac', contentLength: null, body });
    expect(await openLiveMp3(URL_A, load.signal)).toBeNull();
    expect(openRadioStream.mock.calls[0][1].aborted).toBe(true);
  });

  it('does not ask the native side when the page can read the stream', async () => {
    fetchMock.mockResolvedValue(station().response);
    await openLiveMp3(URL_A, load.signal);
    expect(openRadioStream).not.toHaveBeenCalled();
  });

  it('gives up when the station is unreachable or nobody answers', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await openLiveMp3(URL_A, load.signal)).toBeNull();
    openRadioStream.mockReset();

    fetchMock.mockImplementationOnce((_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const pending = openLiveMp3(URL_A, load.signal);
    await settle(10_000);
    expect(await pending).toBeNull();
    expect(openRadioStream).not.toHaveBeenCalled();
  });
});

describe('attachLiveMp3', () => {
  it('feeds the bytes in order as they arrive', async () => {
    const { first, buffer } = await attach();
    first.send(1, 2);
    await settle();
    expect(buffer.appended).toEqual([1, 2]);
    first.send(3);
    await settle();
    expect(buffer.appended).toEqual([1, 2, 3]);
    expect(audio.src).toBe('blob:feed');
  });

  it('reconnects behind the running playback after a drop', async () => {
    const { first, buffer, onLost } = await attach();
    first.send(1);
    await settle();
    const second = station();
    fetchMock.mockResolvedValueOnce(second.response);
    first.drop();
    await settle(4000);
    second.send(2);
    await settle();
    expect(buffer.appended).toEqual([1, 2]);
    expect(buffer.aborts).toBe(1);
    expect(onLost).not.toHaveBeenCalled();
  });

  it('treats a silent connection as dropped', async () => {
    await attach();
    fetchMock.mockResolvedValueOnce(station().response);
    await settle(7000 + 4000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports the station as lost after five failed attempts', async () => {
    const { first, onLost } = await attach();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    first.drop();
    await settle(4 * 4000);
    expect(onLost).not.toHaveBeenCalled();
    await settle(4000);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1 + 5);
  });

  it('does not reconnect while paused', async () => {
    const { first } = await attach();
    audio.paused = true;
    first.drop();
    await settle(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(station().response);
    audio.paused = false;
    await settle(500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('stops reading while far ahead, and reconnects if the server closed meanwhile', async () => {
    const { first, source, buffer } = await attach();
    first.send(...Array(31).fill(1));
    await settle();
    first.send(2);
    await settle(2000);
    expect(buffer.appended).toHaveLength(31);

    first.close();
    audio.currentTime = 20;
    fetchMock.mockResolvedValueOnce(station().response);
    await settle(500 + 4000);
    expect(buffer.appended).toHaveLength(32);
    expect(source.ended).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ends playback when the server ends the stream', async () => {
    const { first, source } = await attach();
    first.send(1);
    first.close();
    await settle();
    expect(source.ended).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('drops audio that was played long ago', async () => {
    const { first, buffer } = await attach();
    first.send(...Array(20).fill(1));
    await settle();
    audio.currentTime = 61;
    first.send(1);
    await settle();
    expect(buffer.removed).toEqual([[0, 31]]);
  });

  it('closes the connection when the station is stopped', async () => {
    const { first, buffer, onLost } = await attach();
    load.abort();
    await settle(60_000);
    expect(first.cancel).toHaveBeenCalled();
    expect(buffer.appended).toEqual([]);
    expect(onLost).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
