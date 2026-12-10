import { getSongForServer } from '@/lib/api/subsonicLibrary';
import { getArtistInfoForServer } from '@/lib/api/subsonicArtists';
import type { SubsonicArtistInfo, SubsonicSong } from '@/lib/api/subsonicTypes';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { usePlaybackServerId } from '@/features/playback/hooks/usePlaybackServerId';
import CachedImage from '@/ui/CachedImage';
import OverlayScrollArea from '@/ui/OverlayScrollArea';
import { primaryTrackArtistRef } from '@/features/playback/utils/playback/trackArtistRefs';

const BIO_CLAMP_LINES = 4;

/**
 * Cross-mount caches keyed by stable IDs so jumping between tracks of the same
 * artist / album doesn't refire the network call. Cleared on app restart.
 */
const artistInfoCache = new Map<string, SubsonicArtistInfo | null>();
const songDetailCache = new Map<string, SubsonicSong | null>();

type ArtistInfoEntry = { id: string; info: SubsonicArtistInfo | null };
type SongDetailEntry = { id: string; song: SubsonicSong | null };

interface ContributorRow {
  role: string;
  names: string[];
}

/**
 * Build credits from OpenSubsonic `contributors[]` only. The legacy
 * artist/albumArtist/composer fallback is intentionally dropped — it
 * just repeats what's already shown above the tab.
 */
function buildContributorRows(
  song: SubsonicSong | null | undefined,
  mainArtistName: string,
): ContributorRow[] {
  if (!song?.contributors || song.contributors.length === 0) return [];
  const mainLower = mainArtistName.trim().toLowerCase();
  const rows = new Map<string, Set<string>>();
  for (const c of song.contributors) {
    const role = c.role?.trim();
    const name = c.artist?.name?.trim();
    if (!role || !name) continue;
    const label = c.subRole ? `${role} • ${c.subRole}` : role;
    let bucket = rows.get(label);
    if (!bucket) { bucket = new Set(); rows.set(label, bucket); }
    bucket.add(name);
  }
  // Drop a row that only restates the main artist under the "artist" role.
  const out: ContributorRow[] = [];
  for (const [role, names] of rows.entries()) {
    const list = Array.from(names);
    const isMainArtistOnly =
      role.toLowerCase().startsWith('artist') &&
      list.length === 1 &&
      list[0].toLowerCase() === mainLower;
    if (isMainArtistOnly) continue;
    out.push({ role, names: list });
  }
  return out;
}

function queuePanelCacheKey(serverId: string, id: string): string {
  return serverId ? `${serverId}:${id}` : id;
}

export default function NowPlayingInfo() {
  const { t } = useTranslation();
  const currentTrack = usePlayerStore(s => s.currentTrack);
  const subsonicServerId = usePlaybackServerId();
  const subsonicReady = Boolean(subsonicServerId);

  const primaryArtist = currentTrack ? primaryTrackArtistRef(currentTrack) : null;
  const artistName = primaryArtist?.name ?? currentTrack?.artist ?? '';
  const artistId = primaryArtist?.id ?? '';
  const songId = currentTrack?.id || '';

  // Tuple { id, info } gates rendering on "info matches the current artistId" so
  // `heroImage` (from info) and `heroCacheKey` (from artistId) can never be from
  // different tracks. Otherwise a track switch would render one frame with a
  // lagging url under the new key, and CachedImage's IndexedDB would persist
  // the wrong blob under the new key — sticky "previous track" image (#…).
  const [artistInfoEntry, setArtistInfoEntry] = useState<ArtistInfoEntry | null>(() => {
    if (!artistId || !subsonicServerId) return null;
    const cached = artistInfoCache.get(queuePanelCacheKey(subsonicServerId, artistId));
    return cached === undefined ? null : { id: artistId, info: cached };
  });
  const [songDetailEntry, setSongDetailEntry] = useState<SongDetailEntry | null>(() => {
    if (!songId || !subsonicServerId) return null;
    const cached = songDetailCache.get(queuePanelCacheKey(subsonicServerId, songId));
    return cached === undefined ? null : { id: songId, song: cached };
  });
  const [bioExpanded, setBioExpanded] = useState(false);
  const [bioOverflows, setBioOverflows] = useState(false);

  const bioRef = useRef<HTMLParagraphElement | null>(null);

  // Reset per-track UI state when the track changes
  // React Compiler set-state-in-effect rule: state set from an async result resolved in this effect.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setBioExpanded(false); }, [artistId, songId]);

  // Artist bio + image
  useEffect(() => {
    // React Compiler set-state-in-effect rule: state set from an async result resolved in this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!subsonicReady || !subsonicServerId || !artistId) { setArtistInfoEntry(null); return; }
    const cacheKey = queuePanelCacheKey(subsonicServerId, artistId);
    const cached = artistInfoCache.get(cacheKey);
    if (cached !== undefined) { setArtistInfoEntry({ id: artistId, info: cached }); return; }
    setArtistInfoEntry(null);
    let cancelled = false;
    getArtistInfoForServer(subsonicServerId, artistId)
      .then(info => { if (!cancelled) { artistInfoCache.set(cacheKey, info ?? null); setArtistInfoEntry({ id: artistId, info: info ?? null }); } })
      .catch(() => { if (!cancelled) { artistInfoCache.set(cacheKey, null); setArtistInfoEntry({ id: artistId, info: null }); } });
    return () => { cancelled = true; };
  }, [subsonicReady, subsonicServerId, artistId]);

  // Song detail (for OpenSubsonic contributors[])
  useEffect(() => {
    // React Compiler set-state-in-effect rule: state set from an async result resolved in this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!subsonicReady || !subsonicServerId || !songId) { setSongDetailEntry(null); return; }
    const cacheKey = queuePanelCacheKey(subsonicServerId, songId);
    const cached = songDetailCache.get(cacheKey);
    if (cached !== undefined) { setSongDetailEntry({ id: songId, song: cached }); return; }
    setSongDetailEntry(null);
    let cancelled = false;
    getSongForServer(subsonicServerId, songId)
      .then(song => { if (!cancelled) { songDetailCache.set(cacheKey, song ?? null); setSongDetailEntry({ id: songId, song: song ?? null }); } })
      .catch(() => { if (!cancelled) { songDetailCache.set(cacheKey, null); setSongDetailEntry({ id: songId, song: null }); } });
    return () => { cancelled = true; };
  }, [subsonicReady, subsonicServerId, songId]);

  // Only consume info that belongs to the current track — never render with a
  // stale entry from the previous track.
  const matchedArtistInfo =
    artistInfoEntry && artistInfoEntry.id === artistId ? artistInfoEntry.info : null;
  const matchedSongDetail =
    songDetailEntry && songDetailEntry.id === songId ? songDetailEntry.song : null;

  // Detect whether the (clamped) bio actually overflows so we hide the toggle
  // when it would do nothing.
  const bio = matchedArtistInfo?.biography?.trim() || '';
  const bioClean = bio.replace(/<a [^>]*>.*?<\/a>\.?/gi, '').trim();
  useLayoutEffect(() => {
    const el = bioRef.current;
    if (!el) { setBioOverflows(false); return; }
    setBioOverflows(el.scrollHeight - el.clientHeight > 1);
  }, [bioClean]);

  const contributorRows = useMemo(
    () => buildContributorRows(matchedSongDetail, currentTrack?.artist ?? ''),
    [matchedSongDetail, currentTrack?.artist],
  );

  if (!currentTrack) {
    return (
      <div className="np-info-empty">
        {t('nowPlayingInfo.empty', 'Play something to see info')}
      </div>
    );
  }

  const heroImage =
    matchedArtistInfo?.largeImageUrl || matchedArtistInfo?.mediumImageUrl || '';
  const heroCacheKey = matchedArtistInfo && artistId ? `artistInfo:${artistId}:hero` : '';

  return (
    <OverlayScrollArea
      className="np-info"
      viewportClassName="np-info__viewport"
      railInset="panel"
      measureDeps={[
        currentTrack?.id,
        artistId,
        songId,
        bioExpanded,
        bioOverflows,
        bioClean.length,
        contributorRows.length,
      ]}
    >
      {/* Artist card */}
      <section className="np-info-section np-info-artist">
        {heroImage && heroCacheKey && (
          <div className="np-info-artist-image-wrap">
            <CachedImage
              src={heroImage}
              cacheKey={heroCacheKey}
              alt={artistName}
              className="np-info-artist-image"
            />
          </div>
        )}
        <div className="np-info-artist-body">
          <div className="np-info-section-title">{t('nowPlayingInfo.artist', 'Artist')}</div>
          <div className="np-info-artist-name">{artistName || t('common.unknownArtist', 'Unknown artist')}</div>
          {bioClean && (
            <>
              <p
                ref={bioRef}
                className={`np-info-artist-bio${bioExpanded ? '' : ' is-clamped'}`}
                style={bioExpanded ? undefined : { WebkitLineClamp: BIO_CLAMP_LINES }}
              >
                {bioClean}
              </p>
              {(bioOverflows || bioExpanded) && (
                <button
                  type="button"
                  className="np-info-link-btn"
                  onClick={() => setBioExpanded(v => !v)}
                >
                  {bioExpanded
                    ? t('nowPlayingInfo.bioReadLess', 'Show less')
                    : t('nowPlayingInfo.bioReadMore', 'Read more')}
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {/* Song info / contributors — only when OpenSubsonic provided real credits */}
      {contributorRows.length > 0 && (
        <section className="np-info-section">
          <div className="np-info-section-title">{t('nowPlayingInfo.songInfo', 'Song info')}</div>
          <ul className="np-info-credits">
            {contributorRows.map(row => (
              <li key={row.role} className="np-info-credit-row">
                <span className="np-info-credit-names">{row.names.join(', ')}</span>
                <span className="np-info-credit-role">{t(`nowPlayingInfo.role.${row.role}`, row.role)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </OverlayScrollArea>
  );
}
