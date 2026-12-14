use super::*;

/// In-memory `ProgressEmitter` that records every event for assertion.
#[derive(Default)]
struct MockEmitter {
    progress: Mutex<Vec<ProgressPayload>>,
    track_switched: Mutex<Vec<f64>>,
    formats: Mutex<Vec<crate::decode::AudioFormatEvent>>,
    ended: std::sync::atomic::AtomicUsize,
}

impl MockEmitter {
    fn progress_count(&self) -> usize {
        self.progress.lock().unwrap().len()
    }
    fn ended_count(&self) -> usize {
        self.ended.load(Ordering::SeqCst)
    }
    fn track_switched_count(&self) -> usize {
        self.track_switched.lock().unwrap().len()
    }
    fn last_progress_time(&self) -> Option<f64> {
        self.progress.lock().unwrap().last().map(|p| p.current_time)
    }
}

impl ProgressEmitter for Arc<MockEmitter> {
    fn emit_progress(&self, payload: ProgressPayload) {
        self.progress.lock().unwrap().push(payload);
    }
    fn emit_track_switched(&self, duration_secs: f64) {
        self.track_switched.lock().unwrap().push(duration_secs);
    }
    fn emit_ended(&self) {
        self.ended.fetch_add(1, Ordering::SeqCst);
    }
    fn emit_format(&self, ev: crate::decode::AudioFormatEvent) {
        self.formats.lock().unwrap().push(ev);
    }
}

/// Bundle of every Arc<…> the spawn function needs, with sane defaults.
struct TaskHarness {
    gen: u64,
    gen_counter: Arc<AtomicU64>,
    current: Arc<Mutex<AudioCurrent>>,
    chained: Arc<Mutex<Option<ChainedInfo>>>,
    crossfade_enabled: Arc<AtomicBool>,
    crossfade_secs: Arc<AtomicU32>,
    autodj_suppress: Arc<AtomicBool>,
    done: Arc<AtomicBool>,
    current_source_done: CurrentSourceDone,
    samples_played: Arc<AtomicU64>,
    chained_sample_counter: ChainedSampleCounter,
    sample_rate: Arc<AtomicU32>,
    channels: Arc<AtomicU32>,
    gapless_switch_at: Arc<AtomicU64>,
    playback_url: Arc<Mutex<Option<String>>>,
    stream_playback_armed: Arc<AtomicBool>,
    pending_seek: Arc<Mutex<PendingSeekState>>,
    source_transition_lock: Arc<tokio::sync::RwLock<()>>,
    playback_rate: PlaybackRateAtomics,
}

impl TaskHarness {
    fn new(duration_secs: f64) -> Self {
        let done = Arc::new(AtomicBool::new(false));
        let current = AudioCurrent {
            sink: None,
            duration_secs,
            seek_offset: 0.0,
            play_started: None,
            paused_at: None,
            replay_gain_linear: 1.0,
            base_volume: 1.0,
            fadeout_trigger: None,
            fadeout_samples: None,
            streaming_seek: None,
        };
        Self {
            gen: 1,
            gen_counter: Arc::new(AtomicU64::new(1)),
            current: Arc::new(Mutex::new(current)),
            chained: Arc::new(Mutex::new(None)),
            crossfade_enabled: Arc::new(AtomicBool::new(false)),
            crossfade_secs: Arc::new(AtomicU32::new(0f32.to_bits())),
            autodj_suppress: Arc::new(AtomicBool::new(false)),
            current_source_done: Arc::new(Mutex::new(Some((1, done.clone())))),
            done,
            samples_played: Arc::new(AtomicU64::new(0)),
            chained_sample_counter: Arc::new(Mutex::new(None)),
            sample_rate: Arc::new(AtomicU32::new(44_100)),
            channels: Arc::new(AtomicU32::new(2)),
            gapless_switch_at: Arc::new(AtomicU64::new(0)),
            playback_url: Arc::new(Mutex::new(None)),
            stream_playback_armed: Arc::new(AtomicBool::new(true)),
            pending_seek: Arc::new(Mutex::new(PendingSeekState::default())),
            source_transition_lock: Arc::new(tokio::sync::RwLock::new(())),
            playback_rate: PlaybackRateAtomics::new(),
        }
    }

    fn spawn_with(&self, emitter: Arc<MockEmitter>) {
        spawn_progress_task(
            self.gen,
            self.gen_counter.clone(),
            self.current.clone(),
            self.chained.clone(),
            self.crossfade_enabled.clone(),
            self.crossfade_secs.clone(),
            self.autodj_suppress.clone(),
            self.current_source_done.clone(),
            emitter,
            None,
            self.samples_played.clone(),
            self.chained_sample_counter.clone(),
            self.sample_rate.clone(),
            self.channels.clone(),
            self.gapless_switch_at.clone(),
            self.playback_url.clone(),
            self.stream_playback_armed.clone(),
            self.pending_seek.clone(),
            self.source_transition_lock.clone(),
            self.playback_rate.clone(),
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn progress_emits_buffering_while_stream_not_armed() {
    let h = TaskHarness::new(240.0);
    h.stream_playback_armed.store(false, Ordering::SeqCst);
    h.samples_played.store(441_000, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(250)).await;
    assert!(
        emitter.progress.lock().unwrap().iter().any(|p| p.buffering),
        "progress payload must flag HTTP stream buffering before armed"
    );
    h.gen_counter.store(99, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(200)).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn legacy_stream_holds_progress_at_zero_until_armed() {
    let h = TaskHarness::new(240.0);
    h.stream_playback_armed.store(false, Ordering::SeqCst);
    h.samples_played.store(441_000, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(250)).await;
    assert!(
        emitter.last_progress_time().unwrap_or(0.0) < 0.01,
        "progress must stay at 0 while legacy stream is buffering"
    );
    assert!(
        emitter.progress.lock().unwrap().iter().any(|p| p.buffering),
        "progress payload must flag legacy stream buffering"
    );
    h.stream_playback_armed.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(250)).await;
    assert!(
        emitter.last_progress_time().unwrap_or(0.0) > 4.0,
        "progress should follow samples once armed (got {:?})",
        emitter.last_progress_time()
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn pending_seek_holds_optimistic_target_and_reports_buffering() {
    let h = TaskHarness::new(240.0);
    h.samples_played
        .store((10.0 * 44_100.0 * 2.0) as u64, Ordering::SeqCst);
    let request_id = h
        .pending_seek
        .lock()
        .unwrap()
        .begin(1, (30.0 * 44_100.0 * 2.0) as u64, 30.0);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());

    tokio::time::sleep(Duration::from_millis(250)).await;
    {
        let payloads = emitter.progress.lock().unwrap();
        let pending = payloads.last().expect("pending seek progress payload");
        assert!(
            pending.buffering,
            "pending seek must freeze UI interpolation"
        );
        assert!(
            (29.8..=30.0).contains(&pending.current_time),
            "pending seek should stay at its target, got {}",
            pending.current_time
        );
    }

    h.samples_played
        .store((30.0 * 44_100.0 * 2.0) as u64, Ordering::Relaxed);
    assert!(h.pending_seek.lock().unwrap().finish(request_id, 1));
    tokio::time::sleep(Duration::from_millis(250)).await;
    assert!(
        emitter
            .progress
            .lock()
            .unwrap()
            .last()
            .is_some_and(|payload| !payload.buffering),
        "seek commit must publish the buffering transition"
    );
    h.gen_counter.store(99, Ordering::SeqCst);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn task_breaks_immediately_when_generation_already_changed() {
    let h = TaskHarness::new(120.0);
    h.gen_counter.store(99, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(emitter.progress_count(), 0);
    assert_eq!(emitter.ended_count(), 0);
    assert_eq!(emitter.track_switched_count(), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn stale_end_waiter_cannot_clear_a_new_generation_seek() {
    let h = TaskHarness::new(0.0);
    h.done.store(true, Ordering::SeqCst);
    let transition_guard = h.source_transition_lock.write().await;
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());

    // Let the old progress task observe source completion and block on the
    // transition lock, then replace playback before it can commit audio:ended.
    tokio::time::sleep(Duration::from_millis(150)).await;
    h.gen_counter.store(2, Ordering::SeqCst);
    h.pending_seek.lock().unwrap().begin(2, 1234, 12.34);
    drop(transition_guard);
    tokio::time::sleep(Duration::from_millis(150)).await;

    assert_eq!(h.gen_counter.load(Ordering::SeqCst), 2);
    assert_eq!(h.pending_seek.lock().unwrap().target_samples(), Some(1234));
    assert_eq!(emitter.ended_count(), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn completed_source_is_rechecked_after_waiting_for_transition_lock() {
    let h = TaskHarness::new(0.0);
    h.done.store(true, Ordering::SeqCst);
    let transition_guard = h.source_transition_lock.write().await;
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());

    tokio::time::sleep(Duration::from_millis(150)).await;
    h.done.store(false, Ordering::SeqCst);
    drop(transition_guard);
    tokio::time::sleep(Duration::from_millis(150)).await;

    assert_eq!(h.gen_counter.load(Ordering::SeqCst), h.gen);
    assert_eq!(emitter.ended_count(), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn timer_end_waits_for_active_seek_reader() {
    let h = TaskHarness::new(10.0);
    h.crossfade_enabled.store(true, Ordering::SeqCst);
    h.crossfade_secs.store(1.0f32.to_bits(), Ordering::SeqCst);
    h.samples_played
        .store((9.5 * 44_100.0 * 2.0) as u64, Ordering::SeqCst);
    let seek_reader = h.source_transition_lock.read().await;
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());

    tokio::time::sleep(Duration::from_millis(1_200)).await;
    assert_eq!(emitter.ended_count(), 0);
    drop(seek_reader);
    tokio::time::sleep(Duration::from_millis(200)).await;

    assert_eq!(emitter.ended_count(), 1);
    assert_eq!(h.gen_counter.load(Ordering::SeqCst), h.gen + 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn radio_with_dur_zero_emits_ended_when_done_flag_flips() {
    let h = TaskHarness::new(0.0);
    h.done.store(true, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(emitter.ended_count(), 1, "audio:ended must fire");
    assert_eq!(
        emitter.progress_count(),
        0,
        "no progress emit before exhaustion"
    );
    assert!(h.gen_counter.load(Ordering::SeqCst) > h.gen);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn task_emits_progress_payload_with_duration_after_first_tick() {
    let h = TaskHarness::new(120.0);
    let played = (5.0 * 44_100.0 * 2.0) as u64;
    h.samples_played.store(played, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(200)).await;
    let first_payload = {
        let payloads = emitter.progress.lock().unwrap();
        assert!(!payloads.is_empty(), "first tick must emit progress");
        payloads[0].clone()
    };
    assert_eq!(first_payload.duration, 120.0);
    assert!(first_payload.current_time >= 0.0 && first_payload.current_time <= 120.0);
    h.gen_counter.store(99, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(200)).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn done_with_chained_info_swaps_to_chain_and_emits_track_switched() {
    let h = TaskHarness::new(120.0);
    h.done.store(true, Ordering::SeqCst);
    let chain_url = "psysonic-local:///next/track.flac".to_string();
    let chained_done = Arc::new(AtomicBool::new(false));
    let chained_fade_trigger = Arc::new(AtomicBool::new(false));
    let chained_fade_samples = Arc::new(AtomicU64::new(0));
    *h.chained.lock().unwrap() = Some(ChainedInfo {
        url: chain_url.clone(),
        analysis_track_id: Some("next-track".into()),
        server_id: Some("srv-1".into()),
        local_original_verified: None,
        generation: 1,
        raw_bytes: Arc::new(Vec::new()),
        resolved_format: Some(crate::decode::ResolvedCodecInfo {
            codec_name: "flac",
            sample_rate: Some(96_000),
            bits_per_sample: Some(16),
            channels: Some(1),
            channel_layout: None,
            lossless: true,
        }),
        output_rate: 96_000,
        output_channels: 1,
        duration_secs: 200.0,
        replay_gain_linear: 1.0,
        base_volume: 1.0,
        fadeout_trigger: chained_fade_trigger.clone(),
        fadeout_samples: chained_fade_samples.clone(),
        source_done: chained_done.clone(),
        cancel: Arc::new(AtomicBool::new(false)),
        sample_counter: Arc::new(AtomicU64::new(0)),
    });
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(emitter.track_switched_count(), 1);
    assert_eq!(emitter.track_switched.lock().unwrap()[0], 200.0);
    assert_eq!(emitter.ended_count(), 0);
    assert_eq!(*h.playback_url.lock().unwrap(), Some(chain_url));
    assert!(h.gapless_switch_at.load(Ordering::SeqCst) > 0);
    assert_eq!(h.sample_rate.load(Ordering::Relaxed), 96_000);
    assert_eq!(h.channels.load(Ordering::Relaxed), 1);
    {
        let current = h.current.lock().unwrap();
        // A later AutoDJ sink swap must trigger the successor's fade.
        assert!(Arc::ptr_eq(
            current.fadeout_trigger.as_ref().unwrap(),
            &chained_fade_trigger
        ));
        assert!(Arc::ptr_eq(
            current.fadeout_samples.as_ref().unwrap(),
            &chained_fade_samples
        ));
    }
    {
        let formats = emitter.formats.lock().unwrap();
        assert_eq!(formats.len(), 1);
        assert_eq!(formats[0].codec, "flac");
        assert_eq!(formats[0].track_id.as_deref(), Some("next-track"));
        assert_eq!(formats[0].server_id.as_deref(), Some("srv-1"));
    }
    chained_done.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(emitter.ended_count(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn gapless_transition_publishes_the_successor_counter() {
    let h = TaskHarness::new(120.0);
    h.done.store(true, Ordering::SeqCst);
    let successor_counter = Arc::new(AtomicU64::new(0));
    *h.chained.lock().unwrap() = Some(ChainedInfo {
        url: "psysonic-local:///next/track.flac".to_string(),
        analysis_track_id: None,
        server_id: None,
        local_original_verified: None,
        generation: 1,
        raw_bytes: Arc::new(Vec::new()),
        resolved_format: None,
        output_rate: 44_100,
        output_channels: 2,
        duration_secs: 200.0,
        replay_gain_linear: 1.0,
        base_volume: 1.0,
        fadeout_trigger: Arc::new(AtomicBool::new(false)),
        fadeout_samples: Arc::new(AtomicU64::new(0)),
        source_done: Arc::new(AtomicBool::new(false)),
        cancel: Arc::new(AtomicBool::new(false)),
        sample_counter: successor_counter.clone(),
    });

    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(200)).await;

    assert_eq!(emitter.track_switched_count(), 1);
    let active = crate::state::active_sample_counter(
        &h.chained_sample_counter,
        &h.gen_counter,
        &h.samples_played,
    );
    assert!(Arc::ptr_eq(&active, &successor_counter));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn gapless_transition_clears_stale_streaming_seek() {
    let h = TaskHarness::new(120.0);
    let handle = crate::preserve_worker::test_streaming_seek_handle();
    h.current.lock().unwrap().streaming_seek = Some(handle);
    h.done.store(true, Ordering::SeqCst);
    let chain_url = "psysonic-local:///next/track.flac".to_string();
    let chained_done = Arc::new(AtomicBool::new(false));
    *h.chained.lock().unwrap() = Some(ChainedInfo {
        url: chain_url.clone(),
        analysis_track_id: Some("next-track".into()),
        server_id: Some("srv-1".into()),
        local_original_verified: None,
        generation: 1,
        raw_bytes: Arc::new(Vec::new()),
        resolved_format: None,
        output_rate: 44_100,
        output_channels: 2,
        duration_secs: 200.0,
        replay_gain_linear: 1.0,
        base_volume: 1.0,
        fadeout_trigger: Arc::new(AtomicBool::new(false)),
        fadeout_samples: Arc::new(AtomicU64::new(0)),
        source_done: chained_done.clone(),
        cancel: Arc::new(AtomicBool::new(false)),
        sample_counter: Arc::new(AtomicU64::new(0)),
    });
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(emitter.track_switched_count(), 1);

    let cur = h.current.lock().unwrap();
    assert!(
        cur.streaming_seek.is_none(),
        "stale streaming_seek handle from predecessor must be cleared on gapless transition"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn done_without_chain_emits_ended_immediately() {
    let h = TaskHarness::new(120.0);
    h.done.store(true, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(emitter.ended_count(), 1);
    assert_eq!(emitter.track_switched_count(), 0);
    assert!(h.gen_counter.load(Ordering::SeqCst) > h.gen);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn replacement_source_done_flag_drives_end_detection_in_same_generation() {
    let h = TaskHarness::new(120.0);
    let replacement_done = Arc::new(AtomicBool::new(false));
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    *h.current_source_done.lock().unwrap() = Some((h.gen, replacement_done.clone()));
    replacement_done.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(emitter.ended_count(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn near_end_without_crossfade_waits_for_source_done() {
    let h = TaskHarness::new(120.0);
    let played = (120.0 * 44_100.0 * 2.0) as u64;
    h.samples_played.store(played, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(emitter.ended_count(), 0);
    h.done.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(emitter.ended_count(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn near_end_with_crossfade_emits_ended_on_timer() {
    let h = TaskHarness::new(120.0);
    h.crossfade_enabled.store(true, Ordering::SeqCst);
    h.crossfade_secs.store(5.0f32.to_bits(), Ordering::SeqCst);
    let played = (117.0 * 44_100.0 * 2.0) as u64;
    h.samples_played.store(played, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(1300)).await;
    assert_eq!(emitter.ended_count(), 1);
    assert!(h.gen_counter.load(Ordering::SeqCst) > h.gen);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn autodj_suppress_does_not_fire_crossfade_timer() {
    let h = TaskHarness::new(120.0);
    h.crossfade_enabled.store(true, Ordering::SeqCst);
    h.crossfade_secs.store(5.0f32.to_bits(), Ordering::SeqCst);
    h.autodj_suppress.store(true, Ordering::SeqCst);
    let played = (117.0 * 44_100.0 * 2.0) as u64;
    h.samples_played.store(played, Ordering::SeqCst);
    let emitter = Arc::new(MockEmitter::default());
    h.spawn_with(emitter.clone());
    tokio::time::sleep(Duration::from_millis(1300)).await;
    assert_eq!(emitter.ended_count(), 0);
    h.done.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(emitter.ended_count(), 1);
}
