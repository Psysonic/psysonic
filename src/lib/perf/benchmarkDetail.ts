/**
 * Readiness contract for detail pages in the route benchmark.
 *
 * A detail page has no browse trace the harness can wait on, so without a
 * marker the harness stopped at the first quiet window, often while the page
 * still showed its loading spinner. Each detail page now marks its rendered
 * root with its kind, the id from the route and a state; the harness waits
 * for `ready` on the page the route names, so a preceding page or a spinner
 * never counts as loaded.
 */

export type BenchmarkDetailKind = 'album' | 'artist' | 'composer' | 'label' | 'genre' | 'playlist';

export const BENCHMARK_DETAIL_SELECTOR = '[data-benchmark-detail]';

/** Route prefix of each detail page, as the app router defines it. */
const DETAIL_ROUTE_PREFIXES: ReadonlyArray<[string, BenchmarkDetailKind]> = [
  ['/album/', 'album'],
  ['/artist/', 'artist'],
  ['/composer/', 'composer'],
  ['/label/', 'label'],
  ['/genres/', 'genre'],
  ['/playlists/', 'playlist'],
];

/**
 * Attributes for a detail page's rendered root. `ready` is true once the page
 * shows its content, or a terminal empty or not-found state.
 */
export function benchmarkDetailAttrs(
  kind: BenchmarkDetailKind,
  id: string | undefined,
  ready: boolean,
): Record<string, string> {
  return {
    'data-benchmark-detail': kind,
    'data-benchmark-detail-id': id ?? '',
    'data-benchmark-detail-state': ready ? 'ready' : 'loading',
  };
}

/** The detail page a benchmark route names, or `null` for any other route. */
export function benchmarkDetailTarget(route: string): { kind: BenchmarkDetailKind; id: string } | null {
  const { pathname } = new URL(route, 'http://benchmark.invalid');
  for (const [prefix, kind] of DETAIL_ROUTE_PREFIXES) {
    if (!pathname.startsWith(prefix)) continue;
    const rest = pathname.slice(prefix.length);
    if (!rest || rest.includes('/')) return null;
    return { kind, id: decodeURIComponent(rest) };
  }
  return null;
}

/** True when the marked root belongs to the page `route` names and that page is ready. */
export function benchmarkDetailReady(route: string, root: Element | null): boolean {
  const target = benchmarkDetailTarget(route);
  if (!target || !root) return false;
  return root.getAttribute('data-benchmark-detail') === target.kind
    && root.getAttribute('data-benchmark-detail-id') === target.id
    && root.getAttribute('data-benchmark-detail-state') === 'ready';
}
