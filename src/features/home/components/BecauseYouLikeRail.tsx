import { getArtistForServer, getArtistInfoForServer } from '@/lib/api/subsonicArtists';
import type { SubsonicAlbum } from '@/lib/api/subsonicTypes';
import { shuffleArray } from '@/lib/util/shuffleArray';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLibraryCoverPrefetch } from '@/cover/useLibraryCoverPrefetch';
import { primeAlbumCoversForDisplay } from '@/cover/warmDiskPeek';
import {
  readBecauseYouLikeCache,
  writeBecauseYouLikeCache,
  type BecauseYouLikeAnchor,
} from '@/features/home/store/becauseYouLikeCache';
import { AlbumCardSkeleton, AlbumRow } from '@/features/album';
import BecauseLeadCard from '@/features/home/components/BecauseLeadCard';
import { COVER_DENSE_GRID_MIN_CELL_CSS_PX } from '@/cover/layoutSizes';
import {
  browseScopeLibraryIdsForServer,
  type LibraryBrowseScopePair,
} from '@/lib/library/libraryBrowseScope';
import { navidromeCanonicalBootstrapIsActive } from '@/lib/server/navidromeCanonicalCheckpointStatus';
import { useHomeStore, type BecauseYouLikeSource } from '@/features/home/store/homeStore';
import { resolveSonicPicks } from '@/features/home/utils/becauseYouLikeSonicPicks';

const ANCHOR_HISTORY_KEY_PREFIX = 'psysonic_because_anchor_history:';
const PICKS_HISTORY_KEY_PREFIX = 'psysonic_because_picks:';
/** Legacy single-anchor key from the round-robin era. The history-key prefix
 *  is `..._anchor_history:` so the colon-suffixed legacy prefix below cannot
 *  match the new keys — safe to strip on module load. */
const LEGACY_ANCHOR_KEY_PREFIX = 'psysonic_because_anchor:';

(() => {
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_ANCHOR_KEY_PREFIX)) stale.push(k);
    }
    stale.forEach(k => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
  } catch { /* ignore */ }
})();
const TOP_ARTIST_POOL = 20;
const ANCHOR_MAX_TRIES = 4;
const ANCHOR_COOLDOWN = 5;
const SIMILAR_FETCH = 25;
const SIMILAR_PICK = 6;
const SHOW_COUNT = 6;
const PICKS_HISTORY_SIZE = 30;

// ── Module-level reserve: next batch pre-fetched in background after each display ──
type BecauseReserve = {
  scopeKey: string;
  scopeVersion: number;
  // poolKey intentionally omitted — reserve is valid for any pool state on the
  // same scope. Pool (top-played artists) changes slowly; showing a slightly-off
  // anchor once before the next fill corrects it is far better than showing a
  // skeleton because the pool hadn't loaded yet.
  anchor: BecauseYouLikeAnchor;
  recs: SubsonicAlbum[];
  /** Rotation state to commit to localStorage when this reserve is consumed. */
  nextAnchorHistory: string[];
  nextPicksHistory: string[];
};
let _becauseReserve: BecauseReserve | null = null;
let _becauseReserveFilling = false;

/** Helper: read a JSON string[] from localStorage, returning [] on any failure. */
function readJsonArray(key: string | null): string[] {
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

type AnchorPicks = { anchor: BecauseYouLikeAnchor; picks: SubsonicAlbum[] };

/**
 * Resolve a set of album picks for one anchor candidate. The returned anchor
 * carries `bySound` when AudioMuse supplied the picks, so the rail can title
 * them accordingly; a fallback to similar artists returns the plain candidate.
 */
async function resolvePicks(
  candidate: BecauseYouLikeAnchor,
  recentPicks: Set<string>,
  scopes: readonly LibraryBrowseScopePair[],
  source: BecauseYouLikeSource,
): Promise<AnchorPicks | null> {
  if (source === 'audiomuse') {
    const sonic = await resolveSonicPicks(candidate, recentPicks, SHOW_COUNT).catch(() => null);
    if (sonic && sonic.length > 0) return { anchor: { ...candidate, bySound: true }, picks: sonic };
  }
  const info = await getArtistInfoForServer(candidate.serverId, candidate.id, {
    similarArtistCount: SIMILAR_FETCH,
  });
  const similar = (info.similarArtist ?? []).filter(s => s.id);
  if (similar.length === 0) return null;

  const sampled = shuffleArray(similar).slice(0, SIMILAR_PICK);
  const libraryIds = browseScopeLibraryIdsForServer(scopes, candidate.serverId);
  const results = await Promise.all(
    sampled.map(s => getArtistForServer(candidate.serverId, s.id, { libraryIds }).catch(() => null)),
  );

  const picks: SubsonicAlbum[] = [];
  for (const r of results) {
    if (!r) continue;
    const albums = r.albums.map(album => ({ ...album, serverId: candidate.serverId }));
    if (albums.length === 0) continue;
    const fresh = albums.filter(a => !recentPicks.has(ownedEntityKey(candidate.serverId, a.id)));
    const choice = fresh.length > 0 ? fresh : albums;
    const album = choice[Math.floor(Math.random() * choice.length)];
    picks.push(album);
    if (picks.length >= SHOW_COUNT) break;
  }
  return picks.length > 0 ? { anchor: candidate, picks } : null;
}

type FetchBecauseResult = {
  anchor: BecauseYouLikeAnchor;
  recs: SubsonicAlbum[];
  nextAnchorHistory: string[];
  nextPicksHistory: string[];
};

type FetchBecauseOutcome =
  | { status: 'ready'; result: FetchBecauseResult }
  | { status: 'empty' | 'error' };

/**
 * Core fetch: rotate anchor, call Last.fm / Subsonic, return result + updated
 * rotation snapshots. Does NOT touch React state or localStorage — callers do that.
 * Reads the CURRENT localStorage values so it always reflects the latest rotation.
 */
async function fetchBecauseYouLike(
  pool: BecauseYouLikeAnchor[],
  scopes: readonly LibraryBrowseScopePair[],
  source: BecauseYouLikeSource,
  anchorHistKey: string | null,
  picksHistKey: string | null,
): Promise<FetchBecauseOutcome> {
  const anchorHistory = readJsonArray(anchorHistKey);
  const picksHistory = readJsonArray(picksHistKey);

  const cooldown = Math.min(ANCHOR_COOLDOWN, Math.max(0, Math.floor(pool.length / 2)));
  const recentAnchors = new Set(anchorHistory.slice(-cooldown));
  const eligibleRaw = pool.filter(a => !recentAnchors.has(anchorKey(a)));
  const eligible = eligibleRaw.length > 0 ? eligibleRaw : pool.slice();
  const candidates = shuffleArray(eligible);
  const recentPicks = new Set(picksHistory);

  const tries = Math.min(ANCHOR_MAX_TRIES, candidates.length);
  const tryList = candidates.slice(0, tries);
  let hadError = false;

  const buildResult = (candidate: BecauseYouLikeAnchor, picks: SubsonicAlbum[]): FetchBecauseResult => ({
    anchor: candidate,
    recs: picks,
    nextAnchorHistory: [...anchorHistory, anchorKey(candidate)].slice(-ANCHOR_COOLDOWN),
    nextPicksHistory: [
      ...picksHistory,
      ...picks.map(p => ownedEntityKey(p.serverId ?? candidate.serverId, p.id)),
    ].slice(-PICKS_HISTORY_SIZE),
  });

  /** First two shuffled anchors in parallel — cuts cold-start wait on slow Last.fm. */
  if (tryList.length >= 2) {
    const raced = await Promise.all(
      tryList.slice(0, 2).map(async candidate => {
        try {
          return await resolvePicks(candidate, recentPicks, scopes, source);
        } catch {
          hadError = true;
          return null;
        }
      }),
    );
    const hit = raced.find((r): r is AnchorPicks => r != null);
    if (hit) return { status: 'ready', result: buildResult(hit.anchor, hit.picks) };
  }

  for (const candidate of tryList) {
    try {
      const hit = await resolvePicks(candidate, recentPicks, scopes, source);
      if (!hit) continue;
      return { status: 'ready', result: buildResult(hit.anchor, hit.picks) };
    } catch {
      hadError = true;
      /* try next anchor */
    }
  }

  return { status: hadError ? 'error' : 'empty' };
}

/**
 * Fire-and-forget: fetch the next batch in the background so the next visit is
 * instant. localStorage rotation is NOT updated here — the snapshots are stored
 * in the reserve and applied only when the reserve is consumed.
 * Covers are NOT pre-warmed here (avoids bumpDiskSrcCache side-effects on the
 * currently-visible page); they are warmed via primeAlbumCoversForDisplay on consume.
 */
async function fillBecauseReserve(
  pool: BecauseYouLikeAnchor[],
  scopeKey: string,
  scopeVersion: number,
  scopes: readonly LibraryBrowseScopePair[],
  source: BecauseYouLikeSource,
  anchorHistKey: string | null,
  picksHistKey: string | null,
): Promise<void> {
  if (_becauseReserveFilling) return;
  _becauseReserveFilling = true;
  try {
    const outcome = await fetchBecauseYouLike(pool, scopes, source, anchorHistKey, picksHistKey);
    if (outcome.status === 'ready') {
      const { result } = outcome;
      _becauseReserve = { scopeKey, scopeVersion, ...result };
      // Also refresh the session snapshot so a quick leave→return can pick up
      // newer cards even before the reserve is explicitly consumed.
      writeBecauseYouLikeCache({ scopeKey, scopeVersion, anchor: result.anchor, recs: result.recs });
    }
  } catch {
    /* Network failure — next visit falls back to a fresh fetch. */
  } finally {
    _becauseReserveFilling = false;
  }
}

/** Same geometry as the loaded row, so nothing shifts when the albums arrive. */
function BecauseYouLikeSkeleton({ title }: { title: string }) {
  return (
    <section className="album-row-section because-you-like-rail" aria-busy="true">
      <div className="album-row-header">
        <h2 className="section-title" style={{ marginBottom: 0 }}>{title}</h2>
      </div>
      <div className="album-grid-wrapper">
        <div className="album-grid">
          <div className="because-lead because-lead--skeleton card" aria-hidden="true">
            <div className="because-lead-art album-card-cover--skeleton" />
          </div>
          {Array.from({ length: SHOW_COUNT }, (_, i) => <AlbumCardSkeleton key={i} />)}
        </div>
      </div>
    </section>
  );
}

interface Props {
  mostPlayed: SubsonicAlbum[];
  recentlyPlayed?: SubsonicAlbum[];
  starred?: SubsonicAlbum[];
  scopeKey: string;
  scopeVersion: number;
  scopes: readonly LibraryBrowseScopePair[];
  disableArtwork?: boolean;
  onDiagnosticResult?: (result: BecauseYouLikeDiagnosticResult) => void;
}

export type BecauseYouLikeDiagnosticResult = {
  status: 'loading' | 'ready' | 'empty' | 'error' | 'timeout';
  durationMs?: number;
  itemCount?: number;
  detail?: string;
};

/** Round-robin merge of multiple album sources, dedup by owner + artistId.
 *  Cycling sources (most-played, recently-played, starred) means the per-mount
 *  rotation cursor visits a different listening *mode* each visit instead of
 *  walking only down the top-played list. */
// Exported for the focused owner-identity test below this feature boundary.
// eslint-disable-next-line react-refresh/only-export-components
export function buildAnchorPool(sources: SubsonicAlbum[][], limit: number): BecauseYouLikeAnchor[] {
  const seen = new Set<string>();
  const out: BecauseYouLikeAnchor[] = [];
  const maxLen = sources.reduce((m, s) => Math.max(m, s.length), 0);
  for (let i = 0; i < maxLen && out.length < limit; i++) {
    for (const src of sources) {
      if (out.length >= limit) break;
      const a = src[i];
      if (!a?.artistId || !a.serverId) continue;
      const key = ownedEntityKey(a.serverId, a.artistId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id: a.artistId, name: a.artist, serverId: a.serverId, seedAlbumId: a.id });
    }
  }
  return out;
}


function ownedEntityKey(serverId: string, id: string): string {
  return `${serverId}:${id}`;
}

function anchorKey(anchor: BecauseYouLikeAnchor): string {
  return ownedEntityKey(anchor.serverId, anchor.id);
}

/** Rotation memories follow the complete mixed-server browse scope. */
function anchorHistoryKey(scopeKey: string): string | null {
  return scopeKey ? `${ANCHOR_HISTORY_KEY_PREFIX}${scopeKey}` : null;
}
function picksHistoryKey(scopeKey: string): string | null {
  return scopeKey ? `${PICKS_HISTORY_KEY_PREFIX}${scopeKey}` : null;
}

function hasValidReserve(scopeKey: string, scopeVersion: number): boolean {
  return (
    _becauseReserve != null &&
    _becauseReserve.scopeKey === scopeKey &&
    _becauseReserve.scopeVersion === scopeVersion
  );
}

export default function BecauseYouLikeRail({
  mostPlayed,
  recentlyPlayed,
  starred,
  scopeKey: browseScopeKey,
  scopeVersion,
  scopes,
  disableArtwork = false,
  onDiagnosticResult,
}: Props) {
  const { t } = useTranslation();
  const source = useHomeStore(s => s.becauseYouLikeSource);
  // Reserve and session snapshot are keyed by the source too, so switching it
  // never shows the other source's cards. Rotation history stays per scope.
  const scopeKey = browseScopeKey ? `${browseScopeKey}|${source}` : '';
  const pool = useMemo(
    () => buildAnchorPool([mostPlayed, recentlyPlayed ?? [], starred ?? []], TOP_ARTIST_POOL),
    [mostPlayed, recentlyPlayed, starred],
  );
  const poolKey = useMemo(
    () => pool.slice(0, 8).map(anchorKey).join('\u0001'),
    [pool],
  );
  // Initialise state in priority order: reserve (new batch) > session cache (stale-while-
  // revalidate) > skeleton. Both checks work without poolKey so they fire correctly on the
  // first render when pool is still [] (Home.tsx loads mostPlayed asynchronously).
  const [anchor, setAnchor] = useState<BecauseYouLikeAnchor | null>(() => {
    if (hasValidReserve(scopeKey, scopeVersion)) return _becauseReserve!.anchor;
    return readBecauseYouLikeCache(scopeKey, scopeVersion)?.anchor ?? null;
  });
  const [recs, setRecs] = useState<SubsonicAlbum[]>(() => {
    if (hasValidReserve(scopeKey, scopeVersion)) return _becauseReserve!.recs;
    return readBecauseYouLikeCache(scopeKey, scopeVersion)?.recs ?? [];
  });
  const diagnosticGenerationRef = useRef(0);
  const [refreshing, setRefreshing] = useState(() => {
    if (hasValidReserve(scopeKey, scopeVersion)) return false;
    const snap = readBecauseYouLikeCache(scopeKey, scopeVersion);
    return !snap || snap.recs.length === 0;
  });
  const reportDiagnostic = useEffectEvent((result: BecauseYouLikeDiagnosticResult) => {
    onDiagnosticResult?.(result);
  });

  /** On every navigation / server / pool change: apply reserve immediately
   *  (synchronous, before browser paint) or fall back to session cache (stale-
   *  while-revalidate), only clearing to skeleton when nothing is available. */
  useLayoutEffect(() => {
    if (hasValidReserve(scopeKey, scopeVersion)) {
      // React Compiler set-state-in-effect rule: local state synced with store/prop inputs when the effect’s dependencies change.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAnchor(_becauseReserve!.anchor);
      setRecs(_becauseReserve!.recs);
      setRefreshing(false);
    } else {
      const snap = readBecauseYouLikeCache(scopeKey, scopeVersion);
      if (snap && snap.recs.length > 0) {
        setAnchor(snap.anchor);
        setRecs(snap.recs);
        setRefreshing(false);
      } else {
        setRefreshing(true);
        setAnchor(null);
        setRecs([]);
      }
    }
  }, [scopeKey, scopeVersion, poolKey]);

  useEffect(() => {
    let cancelled = false;
    if (pool.length === 0) {
      // Pool is still being loaded (Home.tsx fetches data asynchronously). Do not
      // run the fetch/reserve logic yet — useLayoutEffect already shows reserve or
      // cache content. The effect will re-run once pool is populated.
      return;
    }
    if (!scopeKey) {
      // React Compiler set-state-in-effect rule: local state synced with store/prop inputs when the effect’s dependencies change.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAnchor(null);
      setRecs([]);
      setRefreshing(false);
      return;
    }

    const anchorHistKey = anchorHistoryKey(browseScopeKey);
    const picksHistKey = picksHistoryKey(browseScopeKey);
    const snap = readBecauseYouLikeCache(scopeKey, scopeVersion);
    const startedAt = performance.now();
    const generation = ++diagnosticGenerationRef.current;
    const reportFinal = (
      status: BecauseYouLikeDiagnosticResult['status'],
      itemCount: number,
      detail: string,
    ) => {
      if (cancelled) return;
      reportDiagnostic({
        status,
        durationMs: performance.now() - startedAt,
        itemCount,
        detail: `generation ${generation}: ${detail}`,
      });
    };
    reportDiagnostic({ status: 'loading', detail: `generation ${generation}: pool ${pool.length}` });

    // Consume module-level reserve (keyed by the complete library scope).
    const reserved = hasValidReserve(scopeKey, scopeVersion) ? _becauseReserve : null;
    _becauseReserve = null;

    (async () => {
      if (reserved) {
        // ── Reserve path: instant display, no network ──────────────────────
        reportFinal('ready', reserved.recs.length, 'reserve');
        await primeAlbumCoversForDisplay(reserved.recs, COVER_DENSE_GRID_MIN_CELL_CSS_PX, {
          limit: SHOW_COUNT,
          disabled: disableArtwork,
        });
        if (cancelled) return;
        // Advance rotation in localStorage now that these picks are being shown.
        try {
          if (!navidromeCanonicalBootstrapIsActive()) {
            if (anchorHistKey) localStorage.setItem(anchorHistKey, JSON.stringify(reserved.nextAnchorHistory));
            if (picksHistKey) localStorage.setItem(picksHistKey, JSON.stringify(reserved.nextPicksHistory));
          }
        } catch { /* ignore */ }
        setAnchor(reserved.anchor);
        setRecs(reserved.recs);
        writeBecauseYouLikeCache({
          scopeKey,
          scopeVersion,
          anchor: reserved.anchor,
          recs: reserved.recs,
        });
        setRefreshing(false);
        // Pre-fetch the next batch so the next visit is also instant.
        void fillBecauseReserve(pool, scopeKey, scopeVersion, scopes, source, anchorHistKey, picksHistKey);
        return;
      }

      // Keep visible cards stable on return visits: if we already have a valid
      // session snapshot, leave it on screen and only prefetch the next batch
      // for the next mount instead of swapping cards mid-visit.
      if (snap && snap.recs.length > 0) {
        reportFinal('ready', snap.recs.length, 'cache');
        setRefreshing(false);
        void fillBecauseReserve(pool, scopeKey, scopeVersion, scopes, source, anchorHistKey, picksHistKey);
        return;
      }

      // ── Full-fetch path (first visit or reserve miss) ──────────────────
      // Only clear to skeleton if nothing is currently displayed. When cached
      // content is visible, leave it in place and swap silently (stale-while-
      // revalidate) — better UX than flashing a skeleton for a network round-trip.
      if (!snap || snap.recs.length === 0) {
        setRefreshing(true);
        setAnchor(null);
        setRecs([]);
      }

      let outcome: FetchBecauseOutcome;
      try {
        outcome = await fetchBecauseYouLike(pool, scopes, source, anchorHistKey, picksHistKey);
      } catch (error) {
        reportFinal('error', 0, error instanceof Error ? error.message : 'network');
        if (!cancelled) {
          setAnchor(null);
          setRecs([]);
          setRefreshing(false);
        }
        return;
      }
      if (cancelled) return;

      if (outcome.status === 'ready') {
        const { result } = outcome;
        reportFinal('ready', result.recs.length, 'network');
        await primeAlbumCoversForDisplay(result.recs, COVER_DENSE_GRID_MIN_CELL_CSS_PX, {
          limit: SHOW_COUNT,
          disabled: disableArtwork,
        });
        if (cancelled) return;
        try {
          if (!navidromeCanonicalBootstrapIsActive()) {
            if (anchorHistKey) localStorage.setItem(anchorHistKey, JSON.stringify(result.nextAnchorHistory));
            if (picksHistKey) localStorage.setItem(picksHistKey, JSON.stringify(result.nextPicksHistory));
          }
        } catch { /* ignore */ }
        setAnchor(result.anchor);
        setRecs(result.recs);
        writeBecauseYouLikeCache({
          scopeKey,
          scopeVersion,
          anchor: result.anchor,
          recs: result.recs,
        });
        setRefreshing(false);
        // Pre-fetch next batch so the next visit is instant.
        void fillBecauseReserve(pool, scopeKey, scopeVersion, scopes, source, anchorHistKey, picksHistKey);
      } else {
        reportFinal(outcome.status, 0, 'network');
        // Network failed — restore session cache if available.
        if (snap) {
          await primeAlbumCoversForDisplay(snap.recs, COVER_DENSE_GRID_MIN_CELL_CSS_PX, {
            limit: SHOW_COUNT,
            disabled: disableArtwork,
          });
          if (cancelled) return;
          setAnchor(snap.anchor);
          setRecs(snap.recs);
        } else if (!cancelled) {
          setAnchor(null);
          setRecs([]);
        }
        if (!cancelled) setRefreshing(false);
      }
    })();

    return () => { cancelled = true; };
    // Gate on poolKey (the stable top-anchor identity), not the `pool` array ref.
    // `pool` is rebuilt whenever Home's mostPlayed changes, so loading more Most
    // Played albums (which feeds this pool) would otherwise re-run this effect and
    // swap the cards — a height blip above the row that scroll anchoring turns into
    // an upward viewport jump. The sibling reserve effect already keys on poolKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolKey, scopeKey, scopeVersion, disableArtwork, source]);

  useLibraryCoverPrefetch(
    disableArtwork || recs.length === 0 ? [] : [{ albums: recs, priority: 'high' }],
    [recs, disableArtwork],
  );

  if (pool.length === 0) return null;
  if (refreshing) return <BecauseYouLikeSkeleton title={t('home.becauseYouLike')} />;
  if (!anchor || recs.length === 0) return null;

  return (
    <div className="because-you-like-rail">
      <AlbumRow
        title={t(anchor.bySound ? 'home.becauseYouLikeSoundFor' : 'home.becauseYouLikeFor', { artist: anchor.name })}
        albums={recs}
        disableArtwork={disableArtwork}
        leadCard={<BecauseLeadCard anchor={anchor} disableArtwork={disableArtwork} />}
      />
    </div>
  );
}
