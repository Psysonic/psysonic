/**
 * Typed facade over the generated mini-player window commands. All are
 * Result-wrapped; the facade re-throws on error so the callers' best-effort
 * `.catch()` / `try` semantics stay unchanged.
 */
import { commands, type MiniPlayerAnchor } from '@/generated/bindings';

export type { MiniPlayerAnchor };

export async function openMiniPlayer(): Promise<void> {
  const res = await commands.openMiniPlayer();
  if (res.status === 'error') throw new Error(res.error);
}

export async function preloadMiniPlayer(): Promise<void> {
  const res = await commands.preloadMiniPlayer();
  if (res.status === 'error') throw new Error(res.error);
}

export async function closeMiniPlayer(): Promise<void> {
  const res = await commands.closeMiniPlayer();
  if (res.status === 'error') throw new Error(res.error);
}

export async function showMainWindow(): Promise<void> {
  const res = await commands.showMainWindow();
  if (res.status === 'error') throw new Error(res.error);
}

export async function setMiniPlayerAlwaysOnTop(args: { onTop: boolean }): Promise<void> {
  const res = await commands.setMiniPlayerAlwaysOnTop(args.onTop);
  if (res.status === 'error') throw new Error(res.error);
}

export async function setMiniPlayerDecorations(args: { decorations: boolean }): Promise<void> {
  const res = await commands.setMiniPlayerDecorations(args.decorations);
  if (res.status === 'error') throw new Error(res.error);
}

export async function getMiniPlayerAnchor(): Promise<MiniPlayerAnchor> {
  return commands.getMiniPlayerAnchor();
}

export async function setMiniPlayerAnchor(args: { anchor: MiniPlayerAnchor }): Promise<void> {
  const res = await commands.setMiniPlayerAnchor(args.anchor);
  if (res.status === 'error') throw new Error(res.error);
}

/** Default size at the chosen anchor of the monitor the mini is on. */
export async function resetMiniPlayerGeometry(args: {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}): Promise<void> {
  const res = await commands.resetMiniPlayerGeometry(args.width, args.height, args.minWidth, args.minHeight);
  if (res.status === 'error') throw new Error(res.error);
}

export async function resizeMiniPlayer(args: {
  width: number | null;
  height: number | null;
  minWidth: number | null;
  minHeight: number | null;
}): Promise<void> {
  const res = await commands.resizeMiniPlayer(args.width, args.height, args.minWidth, args.minHeight);
  if (res.status === 'error') throw new Error(res.error);
}
