import { hubImportStep, type HubImportReply, type HubImportSource } from './hubStatsApi';
import type { HistoryReader, Retrying } from './hubHistoryReader';
import { lastfmHistory } from './hubLastfmImport';
import { navidromeHistory } from './hubNavidromeImport';
import { currentStatsTarget, isCurrentStatsTarget, statsSharingWanted } from './hubStatsTarget';
import { useHubStore } from './hubStore';

/**
 * The hub's one-time import of a listening history (docs/PROTOCOL.md of the hub, "Importing a listening history").
 * The hub has no access to Last.fm or the music server: it asks, and a device that is signed in there fetches the
 * history, newest entries first, adds what is known about each track, and hands it over page by page.
 *
 * Nothing leaves the device, not even the account's name, unless the user shares listens with this very hub
 * ("Scrobble here"). Taking that back, or setting up another hub, ends a running import before its next request.
 */

/** The sources allow a handful of requests per second; one after the other with a pause stays well below. */
const PAUSE_MS = 250;
/** A source answers a page with an error now and then; the same request works moments later. */
const RETRY_AFTER_MS = [2000, 5000, 10_000, 20_000];

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Can this device read that history? Null: another one may answer. */
const READERS: Record<HubImportSource, () => HistoryReader | null> = {
  lastfm: lastfmHistory,
  navidrome: navidromeHistory,
};

/** The import this device works on, per source; a newer one replaces it. */
const current = new Map<HubImportSource, string>();

const retryingUnless = (hopeless: (error: unknown) => boolean): Retrying => async (work, again) => {
  for (const pause of RETRY_AFTER_MS) {
    try {
      const result = await work();
      if (!again?.(result)) return result;
    } catch (e) {
      if (hopeless(e)) throw e;
    }
    await sleep(pause);
  }
  return work();
};

/** The hub asked for a history. */
export async function runHistoryImport(id: unknown, asked: unknown, connectedAs: string): Promise<void> {
  const source = (Object.keys(READERS) as HubImportSource[]).find(s => s === asked);
  if (typeof id !== 'string' || !source) return;
  const reader = READERS[source]();
  if (!reader) return;

  const target = currentStatsTarget();
  const allowed = () => !!target && statsSharingWanted() && isCurrentStatsTarget(target);
  if (!target || !allowed()) return;
  const { deviceName } = useHubStore.getState();
  const retrying = retryingUnless(e => reader.needsSignIn(e));
  const step = (name: Parameters<typeof hubImportStep>[2], body: object) =>
    retrying<HubImportReply>(
      async () => (allowed() ? hubImportStep(target, source, name, { id, ...body }) : { kind: 'gone' }),
      r => r.kind === 'unreachable',
    );

  const serverKeys = await reader.serverKeys?.().catch(() => null);
  if (serverKeys === null || !allowed()) return;
  const claim = await hubImportStep(target, source, 'claim', {
    id, device: { id: connectedAs, name: deviceName }, user: reader.user, serverKeys,
  });
  if (claim.kind !== 'ok') return;
  current.set(source, id);

  // Going on after an interruption starts with the oldest entry the hub has; sending that one again is harmless.
  const nextPage = reader.open(claim.before);
  try {
    while (current.get(source) === id && allowed()) {
      const page = await nextPage(retrying);
      const sent = await step('plays', page);
      if (sent.kind !== 'ok' || page.last) return;
      await sleep(PAUSE_MS);
    }
  } catch (e) {
    console.error(`[psysonic-hub] the import from ${source} stopped`, e);
    await step('failed', { reason: reader.needsSignIn(e) ? 'sign_in' : 'source_down' });
  }
}
