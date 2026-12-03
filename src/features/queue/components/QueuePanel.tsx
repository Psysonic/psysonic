import { hubCommand, useHubStore, type HubQueue } from '@/features/hub';
import { Play } from 'lucide-react';
import { updatePlaylist } from '@/lib/api/subsonicPlaylists';
import { resolvePlaylist, resolveMediaServerId } from '@/features/offline';
import { songToTrack } from '@/lib/media/songToTrack';
import type { Track } from '@/lib/media/trackTypes';
import { useState, useRef, useMemo } from 'react';
import { usePlayerStore } from '@/features/playback/store/playerStore';
import { useOrbitStore } from '@/features/orbit';
import { OrbitGuestQueue, OrbitQueueHead } from '@/features/orbit';
import HostApprovalQueue from '@/features/orbit/components/HostApprovalQueue';
import { usePlaylistStore } from '@/features/playlist';
import { useTranslation } from 'react-i18next';
import { usePlaybackLibraryNavigate } from '@/features/playback/hooks/usePlaybackLibraryNavigate';
import { useAuthStore } from '@/store/authStore';
import { useThemeStore } from '@/store/themeStore';
import { useLyricsStore } from '@/store/lyricsStore';
import { LyricsPane } from '@/features/lyrics';
import { NowPlayingInfo } from '@/features/nowPlaying';
import { useLuckyMixStore } from '@/features/randomMix';
import { useQueueToolbarStore } from '@/store/queueToolbarStore';
import { SavePlaylistModal } from '@/features/queue/components/SavePlaylistModal';
import { LoadPlaylistModal } from '@/features/queue/components/LoadPlaylistModal';
import { QueueHeader } from '@/features/queue/components/QueueHeader';
import { QueueCurrentTrack } from '@/features/queue/components/QueueCurrentTrack';
import { useQueuePanelDrag } from '@/features/queue/hooks/useQueuePanelDrag';
import { useQueueLufsTgtPopover } from '@/features/queue/hooks/useQueueLufsTgtPopover';
import { QueueToolbar } from '@/features/queue/components/QueueToolbar';
import { QueueList } from '@/features/queue/components/QueueList';
import { QueueTabBar } from '@/features/queue/components/QueueTabBar';
import { useQueueAutoScroll } from '@/features/queue/hooks/useQueueAutoScroll';
import { useQueueShare } from '@/features/queue/hooks/useQueueShare';
import { useTimelineBootstrapOnMode, useTimelineHistoryResolver, useTimelinePlayHistory } from '@/features/playback/hooks/useTimelinePlayHistory';
import { buildTimelineDisplayRows } from '@/features/playback/utils/buildTimelineDisplayRows';
import { queueTrackIdsForServerProfile } from '@/features/playback';
import { isActivePublicShareQueue } from '@/lib/share/navidromePublicSharePlayback';

export default function QueuePanel() {
  const orbitRole = useOrbitStore(s => s.role);
  const remoteQueue = useHubStore(s => {
    if (!s.joined || s.status !== 'connected') return undefined;
    const remote = s.devices.find(device => device.active && device.id !== s.deviceId && device.kind !== 'web');
    return remote ? s.remoteQueues[remote.id] : undefined;
  });
  if (orbitRole === 'guest') {
    return (
      <aside className="queue-panel queue-panel--orbit-guest">
        <OrbitGuestQueue />
      </aside>
    );
  }
  return <QueuePanelHostOrSolo remoteQueue={remoteQueue} />;
}

function QueuePanelHostOrSolo({ remoteQueue }: { remoteQueue?: HubQueue }) {
  const { t } = useTranslation();
  const navigatePlaybackLibrary = usePlaybackLibraryNavigate();
  const orbitRole = useOrbitStore(s => s.role);
  const orbitState = useOrbitStore(s => s.state);
  /** trackId → addedBy (host username or guest username) — only populated while
   *  hosting an Orbit session, so the queue rows can surface attribution. */
  const orbitAddedByByTrack = useMemo(() => {
    const map = new Map<string, string>();
    if (orbitRole !== 'host' || !orbitState) return map;
    if (orbitState.currentTrack) {
      map.set(orbitState.currentTrack.trackId, orbitState.currentTrack.addedBy);
    }
    for (const q of orbitState.queue) map.set(q.trackId, q.addedBy);
    return map;
  }, [orbitRole, orbitState]);
  const orbitHostUsername = orbitState?.host ?? '';
  /** Attribution label for a queue row / current track while hosting. Null when
   *  not in a hosted session. Bulk-adds (album / playlist enqueue) bypass
   *  `hostEnqueueToOrbit` and therefore never land in `state.queue`, so we
   *  default those to "Added by you" rather than showing nothing. */
  const orbitAttributionLabel = (trackId: string): string | null => {
    if (orbitRole !== 'host' || !orbitState) return null;
    const addedBy = orbitAddedByByTrack.get(trackId);
    if (!addedBy || addedBy === orbitHostUsername) return t('orbit.queueAddedByYou');
    return t('orbit.queueAddedByUser', { user: addedBy });
  };
  // Thin-state: the queue is the canonical `QueueItemRef[]`; rows resolve their
  // Track from the resolver. List, header, toolbar and id/length reads (save /
  // share / playlist) all read off the refs.
  const localQueue = usePlayerStore(s => s.queueItems);
  const remoteTracks = useMemo(() => remoteQueue?.tracks.map((track): Track => ({
    ...track, title: track.title ?? track.id, artist: track.artist ?? '', album: track.album ?? '',
    albumId: track.albumId ?? '', duration: track.durationSec ?? 0,
  })), [remoteQueue]);
  const remoteRefs = useMemo(() => remoteTracks?.map(track => ({ trackId: track.id, serverId: '' })), [remoteTracks]);
  const queueItems = remoteRefs ?? localQueue;
  const servers = useAuthStore(s => s.servers);
  const activeServerId = useAuthStore(s => s.activeServerId);
  const queueServerId = usePlayerStore(s => s.queueServerId);
  const navidromePublicSharePageUrl = usePlayerStore(s => s.navidromePublicSharePageUrl);
  const publicShareQueueActive = isActivePublicShareQueue(queueServerId, queueItems);
  const localIndex = usePlayerStore(s => s.queueIndex);
  const localTrack = usePlayerStore(s => s.currentTrack);
  const queueIndex = remoteQueue ? remoteQueue.index - remoteQueue.offset : localIndex;
  const currentTrack = remoteQueue ? remoteTracks?.[queueIndex] ?? null : localTrack;
  const userRatingOverrides = usePlayerStore(s => s.userRatingOverrides);
  const isQueueVisible = usePlayerStore(s => s.isQueueVisible);
  const playTrack = usePlayerStore(s => s.playTrack);
  const clearQueue = usePlayerStore(s => s.clearQueue);
  const clearQueueExceptCurrent = usePlayerStore(s => s.clearQueueExceptCurrent);

  const moveQueueItems = usePlayerStore(s => s.moveQueueItems);
  const removeTrack = usePlayerStore(s => s.removeTrack);
  const removeQueueItems = usePlayerStore(s => s.removeQueueItems);
  const shuffleMode = usePlayerStore(s => s.shuffleMode);
  const toggleShuffleMode = usePlayerStore(s => s.toggleShuffleMode);
  const enqueue = usePlayerStore(s => s.enqueue);
  const enqueueAt = usePlayerStore(s => s.enqueueAt);
  const contextMenu = usePlayerStore(s => s.contextMenu);

  // When the user picks a track *from* the queue list, suppress the
  // upcoming auto-scroll so their click target stays in view instead of
  // the list rebasing onto the next track. Auto-advance (natural playback)
  // never sets this flag, so it keeps its original "show what's next" behavior.
  const suppressNextAutoScrollRef = useRef(false);

  const playbackSource = usePlayerStore(s => s.currentPlaybackSource);
  const normalizationNowDb = usePlayerStore(s => s.normalizationNowDb);
  const normalizationTargetLufs = usePlayerStore(s => s.normalizationTargetLufs);
  const normalizationEngineLive = usePlayerStore(s => s.normalizationEngineLive);

  const crossfadeEnabled = useAuthStore(s => s.crossfadeEnabled);
  const crossfadeSecs = useAuthStore(s => s.crossfadeSecs);
  const crossfadeTrimSilence = useAuthStore(s => s.crossfadeTrimSilence);
  const gaplessEnabled = useAuthStore(s => s.gaplessEnabled);
  const infiniteQueueEnabled = useAuthStore(s => s.infiniteQueueEnabled);
  const setCrossfadeSecs = useAuthStore(s => s.setCrossfadeSecs);
  const setInfiniteQueueEnabled = useAuthStore(s => s.setInfiniteQueueEnabled);
  const normalizationEngine = useAuthStore(s => s.normalizationEngine);

  const activeTab  = useLyricsStore(s => s.activeTab);
  const setTab     = useLyricsStore(s => s.setTab);
  const luckyRolling = useLuckyMixStore(s => s.isRolling);

  const isNowPlayingCollapsed = useAuthStore(s => s.queueNowPlayingCollapsed);
  const setIsNowPlayingCollapsed = useAuthStore(s => s.setQueueNowPlayingCollapsed);
  const queueDisplayMode = useAuthStore(s => s.queueDisplayMode);
  const setQueueDisplayMode = useAuthStore(s => s.setQueueDisplayMode);
  useTimelineBootstrapOnMode(queueDisplayMode === 'timeline');
  const timelineHistoryRefs = useTimelinePlayHistory();
  useTimelineHistoryResolver(timelineHistoryRefs, queueDisplayMode === 'timeline');
  const timelineRows = useMemo(() => {
    if (queueDisplayMode !== 'timeline') return undefined;
    return buildTimelineDisplayRows({
      historyRefs: remoteQueue ? [] : timelineHistoryRefs,
      queueItems,
      queueIndex,
    });
  }, [queueDisplayMode, timelineHistoryRefs, queueItems, queueIndex, remoteQueue]);
  const toolbarButtons = useQueueToolbarStore(s => s.buttons);
  const durationMode = useAuthStore(s => s.queueDurationDisplayMode);
  const setDurationMode = useAuthStore(s => s.setQueueDurationDisplayMode);
  const expandReplayGain = useThemeStore(s => s.expandReplayGain);
  const setExpandReplayGain = useThemeStore(s => s.setExpandReplayGain);
  const reanalyzeLoudnessForTrack = usePlayerStore(s => s.reanalyzeLoudnessForTrack);
  const authLoudnessTargetLufs = useAuthStore(s => s.loudnessTargetLufs);
  const setLoudnessTargetLufs = useAuthStore(s => s.setLoudnessTargetLufs);
  const loudnessPreAnalysisAttenuationDb = useAuthStore(s => s.loudnessPreAnalysisAttenuationDb);

  const {
    lufsTgtOpen,
    setLufsTgtOpen,
    lufsTgtPopStyle,
    lufsTgtBtnRef,
    lufsTgtMenuRef,
  } = useQueueLufsTgtPopover(expandReplayGain);

  const queueListRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);

  const {
    psyDragFromIdxRef,
    externalDropTarget,
    externalDropTargetRef,
    setExternalDropTarget,
    isQueueDrag,
    startDrag,
  } = useQueuePanelDrag({
    asideRef,
    isQueueVisible: isQueueVisible && !remoteQueue,
    moveQueueItems,
    enqueueAt,
    removeTrack,
    removeQueueItems,
  });

  useQueueAutoScroll({
    queue: queueItems,
    queueIndex,
    currentTrack,
    queueListRef,
    suppressNextAutoScrollRef,
  });

  const queueShare = useQueueShare({
    queueItems,
    servers,
    activeServerId,
    publicShareQueueActive,
    navidromePublicSharePageUrl,
  });
  const queueServerOptions = queueShare.serverOptions;
  const defaultQueueServerId = queueShare.defaultServerId;
  const [activePlaylist, setActivePlaylist] = useState<{
    id: string;
    name: string;
    serverId: string;
    songCount: number;
  } | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [loadModalOpen, setLoadModalOpen] = useState(false);
  const playlistOperationGenerationRef = useRef(0);
  const activePlaylistSaveGenerationRef = useRef(0);

  const handleSave = async () => {
    if (publicShareQueueActive) return;
    if (activePlaylist) {
      const generation = ++activePlaylistSaveGenerationRef.current;
      const exportTrackIds = queueTrackIdsForServerProfile(queueItems, activePlaylist.serverId);
      if (exportTrackIds.length === 0) return;
      setSaveState('saving');
      try {
        await updatePlaylist(
          activePlaylist.id,
          exportTrackIds,
          activePlaylist.songCount,
          activePlaylist.serverId,
        );
        if (activePlaylistSaveGenerationRef.current !== generation) return;
        setActivePlaylist(current => current?.id === activePlaylist.id && current.serverId === activePlaylist.serverId
          ? { ...current, songCount: exportTrackIds.length }
          : current);
        setSaveState('saved');
        setTimeout(() => {
          if (activePlaylistSaveGenerationRef.current === generation) setSaveState('idle');
        }, 1500);
      } catch (e) {
        console.error('Failed to update playlist', e);
        if (activePlaylistSaveGenerationRef.current === generation) setSaveState('idle');
      }
    } else {
      if (queueServerOptions.length === 0) return;
      setSaveModalOpen(true);
    }
  };

  const handleLoad = () => {
    setLoadModalOpen(true);
  };

  const finishQueueClear = () => {
    playlistOperationGenerationRef.current += 1;
    activePlaylistSaveGenerationRef.current += 1;
    setSaveState('idle');
    setActivePlaylist(null);
    setSaveModalOpen(false);
  };
  const handleClear = () => { clearQueue(); finishQueueClear(); };
  const handleClearExceptCurrent = () => { clearQueueExceptCurrent(); finishQueueClear(); };

  // Queue mode shows upcoming tracks only — the current track lives in the
  // header and drops out of the list once played. Playlist mode keeps the full
  // timeline. `queueItems` stays the canonical list either way; the slice is a
  // view. `displayBaseIndex` maps a displayed row back to its absolute queue
  // index for every index-based handler (play / remove / reorder / drag).
  const displayBaseIndex = queueDisplayMode === 'queue' ? Math.max(0, queueIndex + 1) : 0;
  const displayItems = displayBaseIndex > 0 ? queueItems.slice(displayBaseIndex) : queueItems;
  const queueEmptyLabel = queueDisplayMode === 'timeline'
    ? (timelineRows && timelineRows.length > 0 ? '' : t('queue.emptyQueue'))
    : queueDisplayMode === 'queue' && queueItems.length > 0
      ? t('queue.noUpcoming')
      : t('queue.emptyQueue');

  return (
    <aside
      ref={asideRef}
      className={`queue-panel${isQueueDrag ? ' queue-drop-active' : ''}`}
      onMouseMove={e => {
        if (remoteQueue || !isQueueDrag || !queueListRef.current) return;
        const items = queueListRef.current.querySelectorAll<HTMLElement>('[data-queue-idx]');
        let found = false;
        for (let i = 0; i < items.length; i++) {
          const rect = items[i].getBoundingClientRect();
          if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
            const before = e.clientY < rect.top + rect.height / 2;
            const idx = parseInt(items[i].dataset.queueIdx!);
            const target = { idx, before };
            externalDropTargetRef.current = target;
            setExternalDropTarget(target);
            found = true;
            break;
          }
        }
        if (!found) {
          externalDropTargetRef.current = null;
          setExternalDropTarget(null);
        }
      }}
      style={{
        borderLeftWidth: isQueueVisible ? 1 : 0,
      }}
    >
      {orbitRole === 'host' && orbitState && (
        <>
          <OrbitQueueHead state={orbitState} />
          <HostApprovalQueue />
        </>
      )}
      <QueueHeader
        queue={queueItems}
        queueIndex={queueIndex}
        trackMetadata={remoteTracks}
        activePlaylist={remoteQueue ? null : activePlaylist}
        isNowPlayingCollapsed={isNowPlayingCollapsed}
        setIsNowPlayingCollapsed={setIsNowPlayingCollapsed}
        durationMode={durationMode}
        setDurationMode={setDurationMode}
        queueDisplayMode={queueDisplayMode}
        setQueueDisplayMode={setQueueDisplayMode}
        t={t}
      />

      {currentTrack && !isNowPlayingCollapsed && (
        <QueueCurrentTrack
          currentTrack={currentTrack}
          userRatingOverrides={userRatingOverrides}
          orbitAttributionLabel={orbitAttributionLabel}
          navigate={navigatePlaybackLibrary}
          playbackSource={remoteQueue ? null : playbackSource}
          normalizationEngine={normalizationEngine}
          normalizationEngineLive={normalizationEngineLive}
          normalizationNowDb={normalizationNowDb}
          normalizationTargetLufs={normalizationTargetLufs}
          authLoudnessTargetLufs={authLoudnessTargetLufs}
          loudnessPreAnalysisAttenuationDb={loudnessPreAnalysisAttenuationDb}
          expandReplayGain={expandReplayGain}
          setExpandReplayGain={setExpandReplayGain}
          reanalyzeLoudnessForTrack={reanalyzeLoudnessForTrack}
          setLoudnessTargetLufs={setLoudnessTargetLufs}
          lufsTgtOpen={lufsTgtOpen}
          setLufsTgtOpen={setLufsTgtOpen}
          lufsTgtBtnRef={lufsTgtBtnRef}
          lufsTgtMenuRef={lufsTgtMenuRef}
          lufsTgtPopStyle={lufsTgtPopStyle}
          t={t}
        />
      )}

      {/* Queue mode hides the current track from the list, so a collapsed
          now-playing card would leave nothing showing what's playing. This
          slim strip fills that gap; clicking it re-expands the full card. */}
      {currentTrack && isNowPlayingCollapsed && queueDisplayMode === 'queue' && (
        <button
          type="button"
          className="queue-now-playing-mini"
          onClick={() => setIsNowPlayingCollapsed(false)}
          data-tooltip={t('queue.showNowPlaying')}
          aria-label={t('queue.showNowPlaying')}
        >
          <Play size={11} fill="currentColor" style={{ flexShrink: 0 }} />
          <span className="truncate" style={{ minWidth: 0 }}>
            <span style={{ fontWeight: 600 }}>{currentTrack.title}</span>
            <span style={{ color: 'var(--text-muted)' }}> · {currentTrack.artist}</span>
          </span>
        </button>
      )}

      {activeTab === 'queue' ? (<>
        {!remoteQueue && !isNowPlayingCollapsed && toolbarButtons.some(b => b.visible && b.id !== 'separator') && (
          <QueueToolbar
            activePlaylist={activePlaylist}
            saveState={saveState}
            toolbarButtons={toolbarButtons}
            shuffleMode={shuffleMode}
            toggleShuffleMode={toggleShuffleMode}
            handleSave={handleSave}
            handleLoad={handleLoad}
            queueShare={queueShare}
            handleClear={handleClear}
            handleClearExceptCurrent={handleClearExceptCurrent}
            publicShareQueueActive={publicShareQueueActive}
            gaplessEnabled={gaplessEnabled}
            crossfadeEnabled={crossfadeEnabled}
            crossfadeTrimSilence={crossfadeTrimSilence}
            crossfadeSecs={crossfadeSecs}
            setCrossfadeSecs={setCrossfadeSecs}
            infiniteQueueEnabled={infiniteQueueEnabled}
            setInfiniteQueueEnabled={setInfiniteQueueEnabled}
            t={t}
          />
        )}

      {/* "Next Tracks" only labels the upcoming-only list in queue mode. In
          playlist mode the list also holds the current + played rows, so the
          divider would be misleading — hide it. */}
      {queueDisplayMode === 'queue' && displayItems.length > 0 && <div className="queue-divider"><span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>{t('queue.nextTracks')}</span></div>}

      <QueueList
        queue={displayItems}
        timelineRows={timelineRows}
        canonicalQueue={queueItems}
        queueIndex={queueIndex}
        displayBaseIndex={displayBaseIndex}
        queueDisplayMode={queueDisplayMode}
        emptyLabel={queueEmptyLabel}
        contextMenu={contextMenu}
        remoteTracks={remoteTracks}
        playTrack={remoteQueue ? (track, _queue, _manual, _confirmed, index) => {
          if (index !== undefined) hubCommand('playIndex', { index: index + remoteQueue.offset, trackId: track.id });
        } : playTrack}
        activeTab={activeTab}
        queueListRef={queueListRef}
        suppressNextAutoScrollRef={suppressNextAutoScrollRef}
        isQueueDrag={isQueueDrag}
        psyDragFromIdxRef={psyDragFromIdxRef}
        externalDropTarget={externalDropTarget}
        startDrag={startDrag}
        orbitAttributionLabel={orbitAttributionLabel}
        luckyRolling={luckyRolling}
        t={t}
      />
      </>) : activeTab === 'lyrics' ? (
        <LyricsPane currentTrack={currentTrack} />
      ) : (
        <NowPlayingInfo />
      )}

      <QueueTabBar activeTab={activeTab} setTab={setTab} t={t} />

      {saveModalOpen && (
        <SavePlaylistModal
          onClose={() => {
            playlistOperationGenerationRef.current += 1;
            setSaveModalOpen(false);
          }}
          serverOptions={queueServerOptions}
          initialServerId={defaultQueueServerId}
          onSave={async (name, serverId) => {
            const generation = ++playlistOperationGenerationRef.current;
            activePlaylistSaveGenerationRef.current += 1;
            setSaveState('idle');
            const trackIds = queueTrackIdsForServerProfile(queueItems, serverId);
            if (
              trackIds.length === 0
              || !queueServerOptions.some(server => server.id === serverId)
            ) {
              setSaveModalOpen(false);
              return;
            }
            try {
              const createPlaylist = usePlaylistStore.getState().createPlaylist;
              const pl = await createPlaylist(name, trackIds, serverId);
              if (playlistOperationGenerationRef.current !== generation) return;
              if (pl) setActivePlaylist({
                id: pl.id,
                name: pl.name,
                serverId,
                songCount: trackIds.length,
              });
              setSaveModalOpen(false);
            } catch (e) {
              console.error('Failed to save playlist', e);
            }
          }}
        />
      )}

      {loadModalOpen && (
        <LoadPlaylistModal
          onClose={() => {
            playlistOperationGenerationRef.current += 1;
            setLoadModalOpen(false);
          }}
          onLoad={async (playlist, mode) => {
            const generation = ++playlistOperationGenerationRef.current;
            activePlaylistSaveGenerationRef.current += 1;
            setSaveState('idle');
            try {
              const serverId = resolveMediaServerId(playlist.serverId);
              if (!serverId) return;
              const data = await resolvePlaylist(serverId, playlist.id);
              if (!data || playlistOperationGenerationRef.current !== generation) return;
              const tracks: Track[] = data.songs.map(songToTrack);
              if (mode === 'append') {
                if (tracks.length > 0) enqueue(tracks);
              } else {
                clearQueue();
                if (tracks.length > 0) {
                  playTrack(tracks[0], tracks);
                }
              }
              setActivePlaylist({
                id: playlist.id,
                name: playlist.name,
                serverId,
                songCount: playlist.songCount,
              });
              setLoadModalOpen(false);
            } catch (e) {
              console.error('Failed to load playlist', e);
            }
          }}
        />
      )}
    </aside>
  );
}
