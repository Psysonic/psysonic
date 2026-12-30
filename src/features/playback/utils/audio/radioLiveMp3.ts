import { openRadioStream } from '@/lib/api/radioStream';
import { IS_WINDOWS } from '@/lib/util/platform';

/**
 * Live MP3 stations through Media Source Extensions.
 *
 * WebView2 159.0.4402.72 and later read about 1 MB (a minute of audio) from an
 * open-ended MP3 response before an `<audio src>` starts, see
 * https://issues.chromium.org/issues/599011115. Appending the same bytes to a
 * SourceBuffer starts at once. Only MP3 is affected, so other formats and
 * finite files keep the plain element path.
 */

const MP3_MIME = 'audio/mpeg';
const MP3_CONTENT_TYPE = /^audio\/(x-)?(mpeg|mp3|mpeg3)\s*(;|$)/i;
/** Some stations announce a huge made-up length instead of none. */
const MAX_FILE_BYTES = 1_000_000_000;
const OPEN_TIMEOUT_MS = 10_000;
/** Stop reading this far ahead, e.g. while paused. */
const MAX_AHEAD_SECS = 30;
/** Played audio is dropped once it is twice this old. */
const KEEP_BEHIND_SECS = 30;
const HOLD_POLL_MS = 500;
const READ_TIMEOUT_MS = 7000;
const RECONNECT_DELAY_MS = 4000;
const MAX_RECONNECTS = 5;

type Mp3Reader = ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>;

export function canPlayLiveMp3(): boolean {
  return IS_WINDOWS
    && typeof MediaSource !== 'undefined'
    && MediaSource.isTypeSupported(MP3_MIME);
}

/** Fetch from the page; stations it may not read (no CORS headers) go through the native side. */
async function requestStream(url: string, signal: AbortSignal) {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store', signal });
  } catch (err) {
    if (signal.aborted) throw err;
    return openRadioStream(url, signal);
  }
  return {
    contentType: response.ok ? response.headers.get('content-type') : null,
    contentLength: response.headers.get('content-length'),
    body: response.body,
  };
}

/**
 * Connect to a station. Resolves to null when the stream is not live MP3 or
 * cannot be reached in time; the caller then hands the URL to the element.
 */
export async function openLiveMp3(url: string, signal: AbortSignal): Promise<Mp3Reader | null> {
  const request = new AbortController();
  const cancel = () => request.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, OPEN_TIMEOUT_MS);
  try {
    if (signal.aborted) return null;
    const { contentType, contentLength, body } = await requestStream(url, request.signal);
    const length = Number(contentLength);
    const isLiveMp3 = MP3_CONTENT_TYPE.test(contentType ?? '')
      && !(length > 0 && length < MAX_FILE_BYTES);
    if (isLiveMp3 && body) return body.getReader();
    cancel();
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Resolves early when `signal` aborts. */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(); return; }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

async function readChunk(reader: Mp3Reader): Promise<ReadableStreamReadResult<Uint8Array<ArrayBuffer>>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('radio stream went silent')), READ_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function updateBuffer(buffer: SourceBuffer, change: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    buffer.addEventListener('updateend', () => resolve(), { once: true });
    try { change(); } catch (err) { reject(err); }
  });
}

function secondsAhead(audio: HTMLAudioElement, buffer: SourceBuffer): number {
  const { buffered } = buffer;
  return buffered.length ? buffered.end(buffered.length - 1) - audio.currentTime : 0;
}

/** Wait, then connect again. Paused radio stays disconnected until it resumes. */
async function reconnect(
  audio: HTMLAudioElement,
  url: string,
  signal: AbortSignal,
): Promise<Mp3Reader | null> {
  for (let attempt = 0; attempt < MAX_RECONNECTS && !signal.aborted; attempt++) {
    await delay(RECONNECT_DELAY_MS, signal);
    while (audio.paused && !signal.aborted) await delay(HOLD_POLL_MS, signal);
    const reader = await openLiveMp3(url, signal);
    if (reader) return reader;
  }
  return null;
}

async function pump(
  audio: HTMLAudioElement,
  source: MediaSource,
  url: string,
  firstReader: Mp3Reader,
  signal: AbortSignal,
  onLost: () => void,
): Promise<void> {
  const buffer = source.addSourceBuffer(MP3_MIME);
  let reader = firstReader;
  // A server may drop a client that stopped reading; that is not the end of the station.
  let heldBack = false;

  while (!signal.aborted) {
    if (secondsAhead(audio, buffer) > MAX_AHEAD_SECS) {
      heldBack = true;
      await delay(HOLD_POLL_MS, signal);
      continue;
    }

    const chunk = await readChunk(reader).catch(() => null);
    if (signal.aborted) return;
    if (chunk?.done && !heldBack) {
      source.endOfStream();
      return;
    }
    if (!chunk || chunk.done) {
      void reader.cancel().catch(() => {});
      const next = await reconnect(audio, url, signal);
      if (signal.aborted) return;
      if (!next) { onLost(); return; }
      reader = next;
      heldBack = false;
      // Forget a half-received frame; the new connection starts elsewhere.
      buffer.abort();
      continue;
    }

    await updateBuffer(buffer, () => buffer.appendBuffer(chunk.value));
    if (signal.aborted) return;
    const start = buffer.buffered.length ? buffer.buffered.start(0) : 0;
    if (audio.currentTime - start > KEEP_BEHIND_SECS * 2) {
      await updateBuffer(buffer, () => buffer.remove(start, audio.currentTime - KEEP_BEHIND_SECS));
    }
  }
}

/**
 * Point the element at a live MP3 connection and keep it fed until `signal`
 * aborts. Dropped connections are re-opened behind the running playback;
 * `onLost` fires once that has failed for good.
 */
export function attachLiveMp3(
  audio: HTMLAudioElement,
  url: string,
  reader: Mp3Reader,
  signal: AbortSignal,
  onLost: () => void,
): void {
  const source = new MediaSource();
  const objectUrl = URL.createObjectURL(source);
  source.addEventListener('sourceopen', () => {
    URL.revokeObjectURL(objectUrl);
    pump(audio, source, url, reader, signal, onLost).catch(err => {
      // Broken audio data also raises the element's own error event.
      if (!signal.aborted) console.warn('[psysonic] radio: live MP3 feed stopped:', err);
    });
  }, { once: true });
  signal.addEventListener('abort', () => { void reader.cancel().catch(() => {}); }, { once: true });
  audio.src = objectUrl;
}
