import { invoke } from '@tauri-apps/api/core';
import { commands } from '@/generated/bindings';

export interface RadioStream {
  contentType: string | null;
  contentLength: string | null;
  body: ReadableStream<Uint8Array<ArrayBuffer>>;
}

/**
 * Read a live station through the native side, for servers the page may not
 * read itself. Aborting `signal` disconnects, also after this has resolved.
 */
export function openRadioStream(url: string, signal: AbortSignal): Promise<RadioStream> {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) { aborted(); return; }
    signal.addEventListener('abort', aborted, { once: true });

    commands.radioStreamOpen(url).then(result => {
      if (result.status === 'error') { reject(new Error(result.error)); return; }
      const { id, contentType, contentLength } = result.data;
      const close = () => { void commands.radioStreamClose(id); };
      if (signal.aborted) { close(); return; }
      signal.addEventListener('abort', close, { once: true });

      const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
        async pull(controller) {
          const bytes = await invoke<ArrayBuffer>('radio_stream_read', { id });
          if (bytes.byteLength) controller.enqueue(new Uint8Array(bytes));
          else controller.close();
        },
        cancel: close,
      }, { highWaterMark: 0 });
      resolve({ contentType, contentLength, body });
    }).catch(reject);
  });
}
