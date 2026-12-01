/**
 * One place where another part of the app may take over player actions, for
 * example to send them to the device that actually plays (the hub client).
 *
 * The player store wraps these actions once, when it is created. Each wrapped
 * action first asks the registered router; when the router handles the call,
 * its result is returned and the local action does not run. Without a router,
 * which is the case for everyone not using such a feature, every action runs
 * exactly as before.
 */

/** Transport actions: what the play, skip, seek and volume controls call. */
export const ROUTED_TRANSPORT_ACTIONS = [
  'togglePlay', 'resume', 'pause', 'next', 'previous', 'seek', 'setVolume', 'playTrack',
  'toggleShuffleMode', 'toggleRepeat',
] as const;

/** Queue edits. */
export const ROUTED_QUEUE_ACTIONS = [
  'enqueue', 'enqueueAt', 'playNext', 'enqueueRadio', 'removeTrack', 'removeQueueItems',
  'moveQueueItems', 'reorderQueue', 'clearQueue', 'clearQueueExceptCurrent', 'pruneUpcomingToCurrent',
  'shuffleQueue', 'shuffleUpcomingQueue', 'undoLastQueueEdit', 'redoLastQueueEdit',
] as const;

export type RoutedTransportAction = typeof ROUTED_TRANSPORT_ACTIONS[number];
export type RoutedQueueAction = typeof ROUTED_QUEUE_ACTIONS[number];
export type RoutedPlaybackAction = RoutedTransportAction | RoutedQueueAction;

/** The routed actions as plain functions; typed against the store in remotePlaybackPort.ts. */
export type RoutedPlaybackActions = Record<RoutedPlaybackAction, (...args: never[]) => unknown>;

/** The answer of a router that handled a call: `value` is what the action returns. */
export interface RoutedCall {
  value?: unknown;
}

export interface PlaybackRouter {
  /**
   * Called before each routed action with its arguments. Return a `RoutedCall`
   * to handle the call instead of the local player, or null to let it run here.
   */
  route(action: RoutedPlaybackAction, args: readonly unknown[]): RoutedCall | null;
}

const ROUTED = new Set<string>([...ROUTED_TRANSPORT_ACTIONS, ...ROUTED_QUEUE_ACTIONS]);

let router: PlaybackRouter | null = null;
let localActions: RoutedPlaybackActions | null = null;

/**
 * Register the router. Only one is active at a time; registering another
 * replaces it. Returns a function that removes this router again (and does
 * nothing if another one has replaced it meanwhile).
 */
export function setPlaybackRouter(next: PlaybackRouter): () => void {
  router = next;
  return () => {
    if (router === next) router = null;
  };
}

/** The player's own actions, bypassing any router. */
export function getLocalPlaybackActions(): RoutedPlaybackActions {
  if (!localActions) throw new Error('player store is not created yet');
  return localActions;
}

/**
 * Wraps the routed actions of the player store's initial state. Called once by
 * the store; the unwrapped actions stay reachable through getLocalPlaybackActions.
 */
export function withPlaybackRouting<T extends RoutedPlaybackActions>(actions: T): T {
  const local: Record<string, unknown> = {};
  const wrapped: Record<string, unknown> = { ...actions };
  for (const name of ROUTED) {
    const original = (actions as unknown as Record<string, unknown>)[name];
    if (typeof original !== 'function') throw new Error(`player action ${name} is missing`);
    local[name] = original;
    wrapped[name] = (...args: unknown[]) => {
      const routed = router?.route(name as RoutedPlaybackAction, args);
      return routed ? routed.value : (original as (...a: unknown[]) => unknown)(...args);
    };
  }
  localActions = local as unknown as RoutedPlaybackActions;
  return wrapped as unknown as T;
}

export function _resetPlaybackRouterForTest(): void {
  router = null;
}
