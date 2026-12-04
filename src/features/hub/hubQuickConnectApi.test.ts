import { describe, expect, it, vi } from 'vitest';

import { toHubHttpUrl } from './hubAddress';
import { formatQuickConnectCode, hubQuickConnect, quickConnectCode } from './hubQuickConnectApi';

const reply = (status: number, body: unknown) =>
  vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

const opts = (fetchImpl: unknown) => ({ url: 'http://hub.local:5533', token: ' tok ', fetchImpl: fetchImpl as typeof fetch });

describe('Quick Connect code', () => {
  // The hub's fixed test values (docs/PROTOCOL.md "Quick Connect").
  it('ignores spaces and dashes', () => {
    expect(quickConnectCode(' 482-913 ')).toBe('482913');
    expect(quickConnectCode('482 913')).toBe('482913');
    expect(quickConnectCode('482913')).toBe('482913');
  });

  it('is not a code with too few or too many digits or a letter', () => {
    expect(quickConnectCode('48291')).toBeNull();
    expect(quickConnectCode('4829134')).toBeNull();
    expect(quickConnectCode('48a913')).toBeNull();
    expect(quickConnectCode('')).toBeNull();
  });

  it('is shown as two groups of three', () => {
    expect(formatQuickConnectCode('482913')).toBe('482 913');
  });
});

describe('hub HTTP address', () => {
  it('follows the address the socket uses', () => {
    expect(toHubHttpUrl('http://hub.local:5533', '/quick-connect/check')).toBe('http://hub.local:5533/quick-connect/check');
    expect(toHubHttpUrl('wss://hub.example.com/ws', '/quick-connect/check')).toBe('https://hub.example.com/quick-connect/check');
    expect(toHubHttpUrl('https://example.com/hub/', 'quick-connect/approve')).toBe('https://example.com/hub/quick-connect/approve');
    // No scheme: local network plain, anything else encrypted, as for the socket.
    expect(toHubHttpUrl('192.168.1.5:5533', '/quick-connect/check')).toBe('http://192.168.1.5:5533/quick-connect/check');
    expect(toHubHttpUrl('hub.example.com', '/quick-connect/check')).toBe('https://hub.example.com/quick-connect/check');
  });

  it('has none for an empty or foreign address', () => {
    expect(toHubHttpUrl('  ', '/x')).toBeNull();
    expect(toHubHttpUrl('ftp://hub', '/x')).toBeNull();
  });
});

describe('hubQuickConnect', () => {
  it('signs in with the device token and sends the code', async () => {
    const fetchImpl = reply(200, { name: 'Living room TV' });
    expect(await hubQuickConnect('check', '482913', opts(fetchImpl))).toEqual({ name: 'Living room TV' });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://hub.local:5533/quick-connect/check');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer tok' });
    expect(JSON.parse(String(init.body))).toEqual({ code: '482913' });
  });

  it('confirms through approve', async () => {
    const fetchImpl = reply(200, { ok: true, name: 'Living room TV' });
    expect(await hubQuickConnect('approve', '482913', opts(fetchImpl))).toEqual({ name: 'Living room TV' });
    expect(fetchImpl.mock.calls[0][0]).toBe('http://hub.local:5533/quick-connect/approve');
  });

  it('tells a wrong code from a lockout', async () => {
    expect(await hubQuickConnect('check', '000000', opts(reply(404, { error: 'invalid_code' })))).toEqual({ error: 'invalid_code' });
    expect(await hubQuickConnect('check', '000000', opts(reply(429, { error: 'too_many_failed_attempts' }))))
      .toEqual({ error: 'too_many_failed_attempts' });
  });

  it('reports anything else as a failure', async () => {
    expect(await hubQuickConnect('check', '482913', opts(reply(401, { error: 'unauthorized' })))).toEqual({ error: 'failed' });
    expect(await hubQuickConnect('check', '482913', opts(reply(200, { name: 7 })))).toEqual({ error: 'failed' });
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    expect(await hubQuickConnect('check', '482913', opts(offline))).toEqual({ error: 'failed' });
    const notJson = vi.fn(async () => new Response('<html>', { status: 502 }));
    expect(await hubQuickConnect('check', '482913', opts(notJson))).toEqual({ error: 'failed' });
  });

  it('asks nothing without an address or token', async () => {
    const fetchImpl = reply(200, { name: 'x' });
    expect(await hubQuickConnect('check', '482913', { url: '', token: 'tok', fetchImpl: fetchImpl as unknown as typeof fetch }))
      .toEqual({ error: 'failed' });
    expect(await hubQuickConnect('check', '482913', { url: 'http://hub', token: ' ', fetchImpl: fetchImpl as unknown as typeof fetch }))
      .toEqual({ error: 'failed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('gives up when the hub does not answer', async () => {
    vi.useFakeTimers();
    try {
      const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }));
      const pending = hubQuickConnect('check', '482913', { ...opts(hanging), timeoutMs: 1000 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ error: 'failed' });
    } finally {
      vi.useRealTimers();
    }
  });
});
