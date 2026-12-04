import { toHubHttpUrl } from './hubAddress';

/**
 * Quick Connect from the hub's docs/PROTOCOL.md: a TV shows a six-digit code, someone already
 * signed in to the hub looks it up (`check`, answers the TV's name) and confirms it (`approve`).
 * This device signs in with its device token.
 */

export type QuickConnectStep = 'check' | 'approve';
export type QuickConnectError = 'invalid_code' | 'too_many_failed_attempts' | 'failed';
export type QuickConnectResult = { name: string } | { error: QuickConnectError };

const CODE_LENGTH = 6;
const TIMEOUT_MS = 10_000;
const MAX_NAME_LENGTH = 120;

/** The six digits of a typed code (spaces and dashes are ignored), or null when it is not a code. */
export function quickConnectCode(input: string): string | null {
  const digits = input.replace(/[\s\-‐-―]/g, '');
  return new RegExp(`^\\d{${CODE_LENGTH}}$`).test(digits) ? digits : null;
}

/** `482913` as the TV shows it: `482 913`. */
export function formatQuickConnectCode(code: string): string {
  return code.length === CODE_LENGTH ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export async function hubQuickConnect(
  step: QuickConnectStep,
  code: string,
  { url, token, fetchImpl = fetch, timeoutMs = TIMEOUT_MS }:
    { url: string; token: string; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<QuickConnectResult> {
  const endpoint = toHubHttpUrl(url, `/quick-connect/${step}`);
  if (!endpoint || !token.trim()) return { error: 'failed' };

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token.trim()}` },
      body: JSON.stringify({ code }),
      credentials: 'omit',
      signal: abort.signal,
    });
    const data: unknown = await resp.json().catch(() => null);
    const error = isObject(data) ? data.error : undefined;
    if (error === 'invalid_code' || error === 'too_many_failed_attempts') return { error };
    if (resp.ok && isObject(data) && typeof data.name === 'string') {
      return { name: data.name.slice(0, MAX_NAME_LENGTH) };
    }
    return { error: 'failed' };
  } catch {
    return { error: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}
