use super::*;
use crate::repos::TrackRow;
use psysonic_integration::subsonic::{SubsonicClient, SubsonicCredentials};
use serde_json::json;
use wiremock::matchers::{header, method as wm_method, path as wm_path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn test_subsonic(uri: &str) -> SubsonicClient {
    SubsonicClient::with_static_credentials(
        uri,
        SubsonicCredentials::with_static("user", "tok", "salt"),
        reqwest::Client::new(),
    )
}

fn flags(bits: u32) -> CapabilityFlags {
    CapabilityFlags::new(bits)
}

fn seed_track(store: &LibraryStore, id: &str, album_id: &str, server_updated_at: i64) {
    TrackRepository::new(store)
        .upsert_batch(&[TrackRow {
            server_id: "s1".into(),
            id: id.into(),
            title: "seed".into(),
            title_sort: None,
            artist: None,
            artist_id: None,
            album: "A".into(),
            album_id: Some(album_id.into()),
            album_artist: None,
            duration_sec: 240,
            track_number: None,
            disc_number: None,
            year: None,
            genre: None,
            suffix: None,
            bit_rate: None,
            size_bytes: None,
            cover_art_id: None,
            starred_at: None,
            user_rating: None,
            play_count: None,
            played_at: None,
            server_path: None,
            library_id: None,
            isrc: None,
            mbid_recording: None,
            bpm: None,
            replay_gain_track_db: None,
            replay_gain_album_db: None,
            replay_gain_peak: None,
            content_hash: None,
            server_updated_at: Some(server_updated_at),
            server_created_at: None,
            deleted: false,
            synced_at: 1,
            raw_json: "{}".into(),
        }])
        .unwrap();
}

// ── DS-2: getArtists watermark match → short-circuit ─────────────

#[tokio::test(flavor = "multi_thread")]
async fn ds2_short_circuits_when_artists_watermark_matches() {
    let server = MockServer::start().await;
    Mock::given(wm_method("GET"))
        .and(wm_path("/rest/getArtists.view"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "subsonic-response": {
                "status": "ok",
                "artists": {
                    "lastModified": 1_700_000_000_000_i64,
                    "ignoredArticles": "",
                    "index": []
                }
            }
        })))
        .mount(&server)
        .await;

    let store = LibraryStore::open_in_memory();
    let sync_state = SyncStateRepository::new(&store);
    sync_state.ensure("s1", "").unwrap();
    sync_state
        .set_artists_last_modified_ms("s1", "", 1_700_000_000_000)
        .unwrap();

    let subsonic = test_subsonic(&server.uri());
    let report = DeltaSyncRunner::new(
        &store,
        &subsonic,
        "s1",
        "",
        flags(CapabilityFlags::SUBSONIC_SEARCH3_BULK),
    )
    .with_sleep_disabled()
    .run()
    .await
    .unwrap();

    assert!(report.up_to_date);
    assert_eq!(report.changed_count, 0);
    assert!(!report.deferred_scanning);
}

// ── DS-2: getIndexes watermark when getArtists has none ──────────

async fn mount_ok(server: &MockServer, method: &str, key: &str, body: serde_json::Value) {
    Mock::given(wm_method("GET"))
        .and(wm_path(format!("/rest/{method}.view")))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "subsonic-response": { "status": "ok", key: body }
        })))
        .mount(server)
        .await;
}

/// `getArtists` without `lastModified`, plus one album for the S2 crawl.
async fn mount_library_without_artists_watermark(server: &MockServer) {
    let artists = json!({
        "index": [{ "name": "A", "artist": [{ "id": "ar_1", "name": "Artist" }] }]
    });
    mount_ok(server, "getArtists", "artists", artists).await;
    let albums = json!({ "album": [{ "id": "al_1", "name": "Album" }] });
    mount_ok(server, "getAlbumList2", "albumList2", albums).await;
    let album = json!({
        "id": "al_1",
        "name": "Album",
        "song": [{ "id": "tr_1", "title": "Song", "albumId": "al_1", "duration": 200 }]
    });
    mount_ok(server, "getAlbum", "album", album).await;
}

async fn run_delta(
    store: &LibraryStore,
    server: &MockServer,
    bits: u32,
) -> Result<DeltaSyncReport, SyncError> {
    DeltaSyncRunner::new(
        store,
        &test_subsonic(&server.uri()),
        "s1",
        "",
        flags(CapabilityFlags::SUBSONIC_SEARCH3_BULK | bits),
    )
    .with_sleep_disabled()
    .run()
    .await
}

async fn count_requests(server: &MockServer, method: &str) -> usize {
    let path = format!("/rest/{method}.view");
    let requests = server.received_requests().await.unwrap();
    requests.iter().filter(|r| r.url.path() == path).count()
}

#[tokio::test(flavor = "multi_thread")]
async fn ds2_short_circuits_on_get_indexes_when_get_artists_has_no_watermark() {
    let server = MockServer::start().await;
    mount_library_without_artists_watermark(&server).await;
    let indexes = json!({ "lastModified": 1_716_840_000_000_i64, "index": [] });
    mount_ok(&server, "getIndexes", "indexes", indexes).await;
    let store = LibraryStore::open_in_memory();

    let first = run_delta(&store, &server, CapabilityFlags::FILE_TREE_BROWSE)
        .await
        .unwrap();
    assert!(!first.up_to_date, "nothing stored to compare yet");
    let artists: i64 = store
        .with_read_conn(|c| c.query_row("SELECT COUNT(*) FROM artist", [], |r| r.get(0)))
        .unwrap();
    assert_eq!(artists, 1, "a changed library refreshes the artist index");

    let second = run_delta(&store, &server, CapabilityFlags::FILE_TREE_BROWSE)
        .await
        .unwrap();
    assert!(second.up_to_date);
    assert_eq!(count_requests(&server, "getAlbum").await, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn ds2_rate_limited_get_indexes_is_an_error_not_a_missing_watermark() {
    let server = MockServer::start().await;
    mount_library_without_artists_watermark(&server).await;
    Mock::given(wm_method("GET"))
        .and(wm_path("/rest/getIndexes.view"))
        .respond_with(ResponseTemplate::new(429))
        .mount(&server)
        .await;
    let store = LibraryStore::open_in_memory();

    let err = run_delta(&store, &server, CapabilityFlags::FILE_TREE_BROWSE)
        .await
        .unwrap_err();
    assert!(matches!(err, SyncError::Transport(ref m) if m.contains("429")));
    assert_eq!(count_requests(&server, "getAlbumList2").await, 0);
    assert_eq!(count_requests(&server, "getAlbum").await, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn ds2_get_indexes_refused_by_the_server_counts_as_no_watermark() {
    let server = MockServer::start().await;
    mount_library_without_artists_watermark(&server).await;
    Mock::given(wm_method("GET"))
        .and(wm_path("/rest/getIndexes.view"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "subsonic-response": {
                "status": "failed",
                "error": { "code": 0, "message": "not implemented" }
            }
        })))
        .mount(&server)
        .await;
    let store = LibraryStore::open_in_memory();

    let report = run_delta(&store, &server, CapabilityFlags::FILE_TREE_BROWSE)
        .await
        .unwrap();
    assert!(!report.up_to_date);
    assert_eq!(count_requests(&server, "getAlbum").await, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn ds2_constant_zero_from_get_indexes_never_counts_as_up_to_date() {
    let server = MockServer::start().await;
    mount_library_without_artists_watermark(&server).await;
    let indexes = json!({ "lastModified": 0, "index": [] });
    mount_ok(&server, "getIndexes", "indexes", indexes).await;
    let store = LibraryStore::open_in_memory();

    for _ in 0..2 {
        let report = run_delta(&store, &server, CapabilityFlags::FILE_TREE_BROWSE)
            .await
            .unwrap();
        assert!(!report.up_to_date);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn ds2_huge_tier_without_last_scan_falls_back_to_last_modified() {
    let server = MockServer::start().await;
    mount_library_without_artists_watermark(&server).await;
    let scan = json!({ "scanning": false, "count": 10_000 });
    mount_ok(&server, "getScanStatus", "scanStatus", scan).await;
    let indexes = json!({ "lastModified": 1_716_840_000_000_i64, "index": [] });
    mount_ok(&server, "getIndexes", "indexes", indexes).await;
    let store = LibraryStore::open_in_memory();
    let sync_state = SyncStateRepository::new(&store);
    sync_state.ensure("s1", "").unwrap();
    sync_state.set_library_tier("s1", "", "huge").unwrap();

    let bits = CapabilityFlags::SCAN_STATUS_AVAILABLE | CapabilityFlags::FILE_TREE_BROWSE;
    assert!(!run_delta(&store, &server, bits).await.unwrap().up_to_date);
    assert!(run_delta(&store, &server, bits).await.unwrap().up_to_date);
}

#[tokio::test(flavor = "multi_thread")]
async fn ds9_huge_tier_refreshes_the_artist_index_after_a_new_scan() {
    let server = MockServer::start().await;
    mount_library_without_artists_watermark(&server).await;
    let scan = json!({ "scanning": false, "lastScan": "2026-05-01T12:00:00Z" });
    mount_ok(&server, "getScanStatus", "scanStatus", scan).await;
    let store = LibraryStore::open_in_memory();
    let sync_state = SyncStateRepository::new(&store);
    sync_state.ensure("s1", "").unwrap();
    sync_state.set_library_tier("s1", "", "huge").unwrap();

    run_delta(&store, &server, CapabilityFlags::SCAN_STATUS_AVAILABLE)
        .await
        .unwrap();
    let artists: i64 = store
        .with_read_conn(|c| c.query_row("SELECT COUNT(*) FROM artist", [], |r| r.get(0)))
        .unwrap();
    assert_eq!(artists, 1);
}

// ── DS-3: huge-tier scan in progress → defer ─────────────────────

#[tokio::test(flavor = "multi_thread")]
async fn ds3_defers_when_getscanstatus_is_scanning() {
    let server = MockServer::start().await;
    Mock::given(wm_method("GET"))
        .and(wm_path("/rest/getScanStatus.view"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "subsonic-response": {
                "status": "ok",
                "scanStatus": { "scanning": true, "count": 10000 }
            }
        })))
        .mount(&server)
        .await;

    let store = LibraryStore::open_in_memory();
    let sync_state = SyncStateRepository::new(&store);
    sync_state.ensure("s1", "").unwrap();
    sync_state.set_library_tier("s1", "", "huge").unwrap();

    let subsonic = test_subsonic(&server.uri());
    let report = DeltaSyncRunner::new(
        &store,
        &subsonic,
        "s1",
        "",
        flags(CapabilityFlags::SCAN_STATUS_AVAILABLE),
    )
    .with_sleep_disabled()
    .run()
    .await
    .unwrap();

    assert!(report.deferred_scanning);
    assert!(!report.up_to_date);
    assert_eq!(report.changed_count, 0);
}
