use std::path::Path;
use std::sync::Arc;

use psysonic_analysis::analysis_runtime::enqueue_offline_library_analysis_from_file;
use psysonic_core::media_layout::{
    absolute_track_path, ensure_track_path_within_tier, layout_fingerprint, LocalTier,
};
use psysonic_library::repos::TrackRepository;
use psysonic_library::LibraryRuntime;
use tauri::{AppHandle, Manager, State};

use crate::file_transfer::{
    acquire_download_destination_lock, acquire_download_permit,
    finalize_resumable_download_cancellable, max_download_bytes,
    prepare_resumable_download_cancellable, promote_completed_partial,
    subsonic_download_http_client, subsonic_http_client,
};
use crate::{offline_download_cancellation, DownloadSemaphore};

use super::super::provenance::read_original_prefix;
use super::paths::{
    resolve_media_dir, resolve_track_path_for_tier, track_row_to_path_input, unique_part_path,
    ResolveTrackPathForTier, ResolvedLibraryTrackPath,
};
use super::LocalTrackDownloadResult;

struct LocalTrackHitArgs<'a> {
    file_path: &'a Path,
    path_str: &'a str,
    fingerprint: &'a str,
    app: &'a AppHandle,
    server_index_key: &'a str,
    library_server_id: &'a str,
    track_id: &'a str,
    url: &'a str,
    client: &'a reqwest::Client,
    registry: Option<&'a psysonic_core::server_http::ServerHttpRegistry>,
    retry_probe: bool,
}

async fn local_track_hit_if_exists(
    args: &LocalTrackHitArgs<'_>,
    mut cancellation: Option<&mut crate::file_transfer::DownloadCancellation>,
) -> Result<Option<LocalTrackDownloadResult>, String> {
    if cancellation
        .as_ref()
        .is_some_and(|cancel| cancel.is_cancelled())
    {
        return Err("CANCELLED".to_string());
    }
    if !args.file_path.is_file() {
        return Ok(None);
    }
    if !existing_file_matches_trusted_original(
        args.file_path,
        args.client,
        args.registry,
        args.server_index_key,
        args.url,
        args.retry_probe,
        cancellation.as_deref_mut(),
    )
    .await?
    {
        tokio::fs::remove_file(args.file_path)
            .await
            .map_err(|e| format!("remove stale unverified local file: {e}"))?;
        return Ok(None);
    }
    let size = tokio::fs::metadata(args.file_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);
    let app_seed = args.app.clone();
    let tid = args.track_id.to_string();
    let index_key = args.server_index_key.to_string();
    let library_id = args.library_server_id.to_string();
    let fp = args.file_path.to_path_buf();
    tokio::spawn(async move {
        let _ = enqueue_offline_library_analysis_from_file(
            &app_seed,
            &index_key,
            &library_id,
            &tid,
            &fp,
            None,
            true,
        )
        .await;
    });
    if cancellation
        .as_ref()
        .is_some_and(|cancel| cancel.is_cancelled())
    {
        return Err("CANCELLED".to_string());
    }
    Ok(Some(LocalTrackDownloadResult {
        path: args.path_str.to_string(),
        size,
        layout_fingerprint: args.fingerprint.to_string(),
        original_bytes_verified: true,
    }))
}

async fn existing_file_matches_trusted_original(
    file_path: &Path,
    client: &reqwest::Client,
    registry: Option<&psysonic_core::server_http::ServerHttpRegistry>,
    server_index_key: &str,
    url: &str,
    retry_probe: bool,
    mut cancellation: Option<&mut crate::file_transfer::DownloadCancellation>,
) -> Result<bool, String> {
    let trusted = fetch_trusted_original_md5_cancellable(
        client,
        registry,
        server_index_key,
        url,
        retry_probe,
        cancellation.as_deref_mut(),
    )
    .await
    .map_err(|error| probe_failure_context(error, "existing local file"))?;

    let read = read_original_prefix(file_path);
    tokio::pin!(read);
    let prefix = if let Some(cancel) = cancellation.as_deref_mut() {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("CANCELLED".to_string()),
            prefix = &mut read => prefix,
        }
    } else {
        read.await
    };
    if cancellation
        .as_ref()
        .is_some_and(|cancel| cancel.is_cancelled())
    {
        return Err("CANCELLED".to_string());
    }
    let prefix = prefix.map_err(|error| error.to_string())?;
    Ok(psysonic_analysis::raw_probe::bytes_match_trusted(
        &prefix, &trusted,
    ))
}

fn probe_failure_context(error: String, context: &str) -> String {
    if error == "CANCELLED" {
        error
    } else {
        format!("trusted original identity unavailable for {context}: {error}")
    }
}

async fn fetch_trusted_original_md5_cancellable(
    client: &reqwest::Client,
    registry: Option<&psysonic_core::server_http::ServerHttpRegistry>,
    server_index_key: &str,
    url: &str,
    retry_probe: bool,
    mut cancellation: Option<&mut crate::file_transfer::DownloadCancellation>,
) -> Result<String, String> {
    // At most three bounded probes, only for offline tiers. Both in-flight
    // requests and the short backoff are dropped immediately on cancellation.
    let fetch = async {
        const BACKOFFS_MS: [u64; 2] = [300, 800];
        let mut attempt = 0;
        loop {
            let failure = match psysonic_analysis::raw_probe::probe_trusted_original_md5(
                client,
                registry,
                Some(server_index_key),
                url,
            )
            .await
            {
                psysonic_analysis::raw_probe::TrustedOriginalProbeResult::Trusted(hash) => {
                    return Ok(hash);
                }
                failure => failure,
            };
            let retry = retry_probe && failure.is_retryable() && attempt < BACKOFFS_MS.len();
            crate::app_eprintln!(
                "[offline] original probe failed attempt={} retry={retry}: {failure}",
                attempt + 1,
            );
            if !retry {
                return Err(failure.to_string());
            }
            tokio::time::sleep(std::time::Duration::from_millis(BACKOFFS_MS[attempt])).await;
            attempt += 1;
        }
    };
    tokio::pin!(fetch);
    let trusted = if let Some(cancel) = cancellation.as_deref_mut() {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("CANCELLED".to_string()),
            trusted = &mut fetch => trusted,
        }
    } else {
        fetch.await
    };
    if cancellation
        .as_ref()
        .is_some_and(|cancel| cancel.is_cancelled())
    {
        return Err("CANCELLED".to_string());
    }
    trusted
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn download_track_local(
    tier: String,
    track_id: String,
    server_index_key: String,
    library_server_id: String,
    url: String,
    suffix: String,
    media_dir: Option<String>,
    download_id: Option<String>,
    runtime: State<'_, LibraryRuntime>,
    dl_sem: State<'_, DownloadSemaphore>,
    app: AppHandle,
) -> Result<LocalTrackDownloadResult, String> {
    let local_tier =
        LocalTier::parse(&tier).ok_or_else(|| format!("unknown local tier: `{tier}`"))?;

    let resolved = if local_tier == LocalTier::Library || local_tier == LocalTier::Favorites {
        resolve_track_path_for_tier(ResolveTrackPathForTier {
            tier: local_tier,
            track_id: &track_id,
            server_index_key: &server_index_key,
            library_server_id: &library_server_id,
            suffix: &suffix,
            media_dir: media_dir.as_deref(),
            app: &app,
            runtime: &runtime,
        })?
    } else {
        let repo = TrackRepository::new(&runtime.store);
        let Some(row) = repo.find_one(&library_server_id, &track_id)? else {
            return Err("TRACK_NOT_INDEXED".to_string());
        };
        let path_input = track_row_to_path_input(&row);
        let fingerprint = layout_fingerprint(&path_input);
        let media_root = resolve_media_dir(media_dir.as_deref(), &app)?;
        let file_path = absolute_track_path(
            &media_root,
            local_tier,
            &server_index_key,
            &path_input,
            &suffix,
        );
        ResolvedLibraryTrackPath {
            path_str: file_path.to_string_lossy().to_string(),
            file_path,
            layout_fingerprint: fingerprint,
            expected_size_bytes: row.size_bytes.and_then(|size| u64::try_from(size).ok()),
        }
    };
    let ResolvedLibraryTrackPath {
        file_path,
        path_str,
        layout_fingerprint: fingerprint,
        expected_size_bytes,
    } = resolved;

    let media_root = resolve_media_dir(media_dir.as_deref(), &app)?;
    ensure_track_path_within_tier(&media_root, local_tier, &file_path)
        .map_err(|e| e.to_string())?;
    if let Some(parent) = file_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| error.to_string())?;
    }

    let client = if local_tier == LocalTier::Ephemeral {
        subsonic_http_client(std::time::Duration::from_secs(120))?
    } else {
        subsonic_download_http_client()?
    };
    let http_registry = app
        .try_state::<Arc<psysonic_core::server_http::ServerHttpRegistry>>()
        .map(|s| Arc::clone(&*s));
    let verified_original_request = psysonic_analysis::raw_probe::is_verified_original_request(
        http_registry.as_deref(),
        Some(&server_index_key),
        &url,
    );
    if !verified_original_request {
        return Err("trusted original request unavailable for local download".to_string());
    }
    let local_track_hit_args = LocalTrackHitArgs {
        file_path: &file_path,
        path_str: &path_str,
        fingerprint: &fingerprint,
        app: &app,
        server_index_key: &server_index_key,
        library_server_id: &library_server_id,
        track_id: &track_id,
        url: &url,
        client: &client,
        registry: http_registry.as_deref(),
        retry_probe: local_tier != LocalTier::Ephemeral,
    };

    let mut cancellation = download_id.as_deref().map(offline_download_cancellation);
    let _destination_guard =
        acquire_download_destination_lock(&file_path, cancellation.as_mut()).await?;

    if cancellation
        .as_ref()
        .is_some_and(|cancel| cancel.is_cancelled())
    {
        return Err("CANCELLED".to_string());
    }

    if let Some(hit) =
        local_track_hit_if_exists(&local_track_hit_args, cancellation.as_mut()).await?
    {
        return Ok(hit);
    }

    let _permit = acquire_download_permit(&dl_sem, cancellation.as_mut()).await?;

    if cancellation
        .as_ref()
        .is_some_and(|cancel| cancel.is_cancelled())
    {
        return Err("CANCELLED".to_string());
    }

    let trusted_original_hash = fetch_trusted_original_md5_cancellable(
        &client,
        http_registry.as_deref(),
        &server_index_key,
        &url,
        local_tier != LocalTier::Ephemeral,
        cancellation.as_mut(),
    )
    .await
    .map_err(|error| probe_failure_context(error, "local download"))?;

    let part_path = unique_part_path(&file_path, &track_id);
    let max_bytes = max_download_bytes(expected_size_bytes);
    if !promote_completed_partial(&part_path, &file_path, &url, max_bytes).await? {
        let prepared = prepare_resumable_download_cancellable(
            &client,
            http_registry.as_deref(),
            Some(&server_index_key),
            &url,
            &part_path,
            max_bytes,
            cancellation.as_mut(),
        )
        .await
        .map_err(|error| {
            crate::app_eprintln!(
                "[offline] request failed server={} track={}: {}",
                server_index_key,
                track_id,
                error,
            );
            error
        })?;
        if let Err(error) = prepared.validate_status() {
            crate::app_eprintln!(
                "[offline] HTTP failure server={} track={} status={}",
                server_index_key,
                track_id,
                prepared.response.status().as_u16(),
            );
            return Err(error);
        }
        if let Err(error) = finalize_resumable_download_cancellable(
            prepared,
            &file_path,
            &part_path,
            max_bytes,
            cancellation.as_mut(),
        )
        .await
        {
            if error != "CANCELLED" {
                crate::app_eprintln!(
                    "[offline] transfer failed server={} track={}: {}",
                    server_index_key,
                    track_id,
                    error,
                );
            }
            return Err(error);
        }
    }

    if cancellation
        .as_ref()
        .is_some_and(|cancel| cancel.is_cancelled())
    {
        let _ = tokio::fs::remove_file(&file_path).await;
        return Err("CANCELLED".to_string());
    }

    let prefix = read_original_prefix(&file_path)
        .await
        .map_err(|e| e.to_string())?;
    if !psysonic_analysis::raw_probe::bytes_match_trusted(&prefix, &trusted_original_hash) {
        let _ = tokio::fs::remove_file(&file_path).await;
        return Err("trusted original changed or did not match the downloaded bytes".to_string());
    }

    enqueue_offline_library_analysis_from_file(
        &app,
        &server_index_key,
        &library_server_id,
        &track_id,
        &file_path,
        None,
        true,
    )
    .await
    .map_err(|error| {
        crate::app_eprintln!(
            "[offline] post-download analysis enqueue failed server={} track={}: {}",
            server_index_key,
            track_id,
            error,
        );
        error
    })?;

    if cancellation
        .as_ref()
        .is_some_and(|cancel| cancel.is_cancelled())
    {
        let _ = tokio::fs::remove_file(&file_path).await;
        return Err("CANCELLED".to_string());
    }

    let size = tokio::fs::metadata(&file_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    Ok(LocalTrackDownloadResult {
        path: path_str,
        size,
        layout_fingerprint: fingerprint,
        original_bytes_verified: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use psysonic_core::server_http::{
        EndpointKind, ServerHttpContextSyncWire, ServerHttpEndpointWire, ServerHttpRegistry,
    };
    use std::io::Read;
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::thread;
    use std::time::Duration;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn probe_registry(endpoint: &str) -> ServerHttpRegistry {
        let registry = ServerHttpRegistry::new();
        registry.sync(ServerHttpContextSyncWire {
            server_id: "server.test".to_string(),
            app_server_id: "server.test".to_string(),
            endpoints: vec![ServerHttpEndpointWire {
                url: endpoint.to_string(),
                kind: EndpointKind::Local,
            }],
            custom_headers: Vec::new(),
            custom_headers_apply_to: None,
            supports_raw_stream: true,
        });
        registry
    }

    async fn offline_probe(
        server: &MockServer,
        retry_probe: bool,
        cancellation: Option<&mut crate::file_transfer::DownloadCancellation>,
    ) -> Result<String, String> {
        fetch_trusted_original_md5_cancellable(
            &reqwest::Client::new(),
            Some(&probe_registry(&server.uri())),
            "server.test",
            &format!("{}/rest/stream.view?id=track&t=secret", server.uri()),
            retry_probe,
            cancellation,
        )
        .await
    }

    #[tokio::test]
    async fn offline_probe_recovers_after_transient_status() {
        let server = MockServer::start().await;
        Mock::given(wiremock::matchers::method("GET"))
            .respond_with(ResponseTemplate::new(503))
            .up_to_n_times(1)
            .mount(&server)
            .await;
        let body = b"fLaC-original";
        Mock::given(wiremock::matchers::method("GET"))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(body.to_vec()))
            .mount(&server)
            .await;

        let hash = offline_probe(&server, true, None).await.unwrap();

        assert!(psysonic_analysis::raw_probe::bytes_match_trusted(
            body, &hash
        ));
        assert_eq!(server.received_requests().await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn offline_probe_retry_budget_is_bounded_and_ephemeral_is_single_attempt() {
        for (retry_probe, expected_attempts) in [(true, 3), (false, 1)] {
            let server = MockServer::start().await;
            Mock::given(wiremock::matchers::method("GET"))
                .respond_with(ResponseTemplate::new(503))
                .mount(&server)
                .await;

            assert_eq!(
                offline_probe(&server, retry_probe, None).await.unwrap_err(),
                "HTTP 503"
            );
            assert_eq!(
                server.received_requests().await.unwrap().len(),
                expected_attempts
            );
        }
    }

    #[tokio::test]
    async fn offline_probe_does_not_retry_or_delete_existing_files_without_provenance() {
        for response in [
            ResponseTemplate::new(401),
            ResponseTemplate::new(403),
            ResponseTemplate::new(404),
            ResponseTemplate::new(206),
            ResponseTemplate::new(200).set_body_bytes(b"<subsonic-response/>".to_vec()),
            ResponseTemplate::new(200).set_body_bytes(
                br#"{"subsonic-response":{"error":{"code":40,"message":"https://private.example/?t=secret"}}}"#.to_vec(),
            ),
        ] {
            let server = MockServer::start().await;
            Mock::given(wiremock::matchers::method("GET"))
                .respond_with(response)
                .mount(&server)
                .await;
            let dir = tempfile::tempdir().unwrap();
            let file = dir.path().join("existing.flac");
            tokio::fs::write(&file, b"existing bytes").await.unwrap();

            let error = existing_file_matches_trusted_original(
                &file,
                &reqwest::Client::new(),
                Some(&probe_registry(&server.uri())),
                "server.test",
                &format!("{}/rest/stream.view?id=track&t=secret", server.uri()),
                true,
                None,
            )
            .await
            .unwrap_err();

            assert!(error
                .starts_with("trusted original identity unavailable for existing local file:"));
            assert!(!error.contains("secret"), "{error}");
            assert!(!error.contains("http"), "{error}");
            assert_eq!(server.received_requests().await.unwrap().len(), 1);
            assert_eq!(tokio::fs::read(&file).await.unwrap(), b"existing bytes");
        }
    }

    #[tokio::test]
    async fn cancellation_interrupts_offline_probe_retry_backoff() {
        let server = MockServer::start().await;
        Mock::given(wiremock::matchers::method("GET"))
            .respond_with(ResponseTemplate::new(503))
            .mount(&server)
            .await;
        let flag = Arc::new(AtomicBool::new(false));
        let (sender, receiver) = tokio::sync::watch::channel(false);
        let mut cancellation =
            crate::file_transfer::DownloadCancellation::new(Arc::clone(&flag), receiver);
        let probe = offline_probe(&server, true, Some(&mut cancellation));
        tokio::pin!(probe);

        let first_response = async {
            while server.received_requests().await.unwrap().is_empty() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        };
        tokio::select! {
            result = &mut probe => panic!("probe completed before cancellation: {result:?}"),
            observed = tokio::time::timeout(Duration::from_secs(2), first_response) => observed.unwrap(),
        }
        assert_eq!(server.received_requests().await.unwrap().len(), 1);
        flag.store(true, Ordering::Relaxed);
        sender.send_replace(true);

        assert_eq!(
            tokio::time::timeout(Duration::from_secs(1), probe)
                .await
                .unwrap()
                .unwrap_err(),
            "CANCELLED"
        );
        assert_eq!(server.received_requests().await.unwrap().len(), 1);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn cancellation_interrupts_existing_file_identity_probe() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let (request_started, mut request_started_rx) = tokio::sync::oneshot::channel();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 1024];
            let _ = stream.read(&mut request);
            let _ = request_started.send(());
            thread::sleep(Duration::from_secs(2));
        });
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("track.flac");
        tokio::fs::write(&file, b"existing bytes").await.unwrap();
        let flag = Arc::new(AtomicBool::new(false));
        let (sender, receiver) = tokio::sync::watch::channel(false);
        let mut cancellation =
            crate::file_transfer::DownloadCancellation::new(Arc::clone(&flag), receiver);
        let client = reqwest::Client::new();
        let url = format!("http://{address}/rest/stream.view?id=track");
        let registry = probe_registry(&format!("http://{address}"));
        let probe = existing_file_matches_trusted_original(
            &file,
            &client,
            Some(&registry),
            "server.test",
            &url,
            true,
            Some(&mut cancellation),
        );
        tokio::pin!(probe);

        tokio::select! {
            _ = &mut probe => panic!("probe completed before issuing its HTTP request"),
            started = &mut request_started_rx => started.unwrap(),
        }
        flag.store(true, Ordering::Relaxed);
        sender.send_replace(true);
        let result = tokio::time::timeout(Duration::from_secs(1), probe)
            .await
            .unwrap();

        assert!(matches!(result, Err(ref error) if error == "CANCELLED"));
        drop(server);
    }
}
