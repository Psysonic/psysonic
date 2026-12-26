use super::*;
use crate::dto::{LibraryLabelAlbumsRequest, LibraryScopePair, LibrarySortClause, SortDir};
use crate::repos::{TrackRepository, TrackRow};

fn track(server: &str, id: &str, album_id: &str, library_id: &str, labels: &[&str]) -> TrackRow {
    TrackRow {
        server_id: server.into(),
        id: id.into(),
        title: format!("T{id}"),
        title_sort: None,
        artist: Some("Artist".into()),
        artist_id: Some("ar1".into()),
        album: album_id.into(),
        album_id: Some(album_id.into()),
        album_artist: None,
        duration_sec: 200,
        track_number: Some(1),
        disc_number: Some(1),
        year: Some(2000),
        genre: Some("Rock".into()),
        suffix: None,
        bit_rate: None,
        size_bytes: None,
        cover_art_id: None,
        starred_at: None,
        user_rating: None,
        play_count: None,
        played_at: None,
        server_path: None,
        library_id: Some(library_id.into()),
        isrc: None,
        mbid_recording: None,
        bpm: None,
        replay_gain_track_db: None,
        replay_gain_album_db: None,
        replay_gain_peak: None,
        content_hash: None,
        server_updated_at: None,
        server_created_at: None,
        deleted: false,
        synced_at: 1,
        raw_json: serde_json::json!({
            "tags": { "recordlabel": labels },
        })
        .to_string(),
    }
}

fn request(label: &str) -> LibraryLabelAlbumsRequest {
    LibraryLabelAlbumsRequest {
        server_id: "s1".into(),
        label: label.into(),
        library_scope: None,
        library_scopes: None,
        sort: vec![LibrarySortClause {
            field: "name".into(),
            dir: SortDir::Asc,
        }],
        limit: 50,
        offset: 0,
        include_total: true,
        count_only: false,
    }
}

#[test]
fn list_albums_by_label_is_case_insensitive_and_deduplicates_album() {
    let store = LibraryStore::open_in_memory();

    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "al_a", "lib1", &["Warp", "Bleep"]),
            track("s1", "t2", "al_a", "lib1", &["Warp"]),
            track("s1", "t3", "al_b", "lib1", &["Ninja Tune"]),
        ])
        .unwrap();

    let response = list_albums_by_label(&store, &request("warp")).unwrap();

    assert_eq!(response.total, Some(1));
    assert_eq!(response.albums.len(), 1);
    assert_eq!(response.albums[0].id, "al_a");
}

#[test]
fn list_albums_by_label_respects_library_scope_and_total() {
    let store = LibraryStore::open_in_memory();

    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "al_a", "lib1", &["Warp"]),
            track("s1", "t2", "al_b", "lib1", &["Warp"]),
            track("s1", "t3", "al_c", "lib2", &["Warp"]),
        ])
        .unwrap();

    let mut scoped_request = request("Warp");
    scoped_request.library_scope = Some("lib1".into());

    let scoped = list_albums_by_label(&store, &scoped_request).unwrap();

    assert_eq!(scoped.total, Some(2));
    assert_eq!(scoped.albums.len(), 2);

    let all = list_albums_by_label(&store, &request("Warp")).unwrap();

    assert_eq!(all.total, Some(3));
    assert_eq!(all.albums.len(), 3);
}

#[test]
fn count_only_returns_total_without_album_rows() {
    let store = LibraryStore::open_in_memory();

    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "al_a", "lib1", &["Bleep"]),
            track("s1", "t2", "al_b", "lib1", &["Bleep"]),
        ])
        .unwrap();

    let mut req = request("Bleep");
    req.library_scope = Some("lib1".into());
    req.count_only = true;

    let response = list_albums_by_label(&store, &req).unwrap();

    assert_eq!(response.total, Some(2));
    assert!(response.albums.is_empty());
    assert!(!response.has_more);
}

#[test]
fn list_albums_by_label_paginates() {
    let store = LibraryStore::open_in_memory();

    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "al_a", "lib1", &["Energetic"]),
            track("s1", "t2", "al_b", "lib1", &["Energetic"]),
            track("s1", "t3", "al_c", "lib1", &["Energetic"]),
        ])
        .unwrap();

    let mut first_request = request("Energetic");
    first_request.limit = 1;

    let first = list_albums_by_label(&store, &first_request).unwrap();

    assert_eq!(first.total, Some(3));
    assert_eq!(first.albums.len(), 1);
    assert_eq!(first.albums[0].id, "al_a");
    assert!(first.has_more);

    let mut second_request = first_request;
    second_request.offset = 1;

    let second = list_albums_by_label(&store, &second_request).unwrap();

    assert_eq!(second.total, Some(3));
    assert_eq!(second.albums.len(), 1);
    assert_eq!(second.albums[0].id, "al_b");
    assert!(second.has_more);
}

#[test]
fn scoped_label_query_drives_from_the_label_index() {
    let store = LibraryStore::open_in_memory();

    let scopes = vec![LibraryScopePair {
        server_id: "s1".into(),
        library_id: Some("lib1".into()),
    }];

    let (cte, binds) = scoped_label_album_cte(&scopes, "Warp");

    let sql = format!(
        "EXPLAIN QUERY PLAN {cte} \
         SELECT COUNT(*) \
         FROM ranked \
         WHERE album_rank = 1"
    );

    let details = store
        .with_read_conn(|conn| {
            let mut stmt = conn.prepare(&sql)?;

            let rows = stmt.query_map(rusqlite::params_from_iter(binds.iter()), |row| {
                row.get::<_, String>(3)
            })?;

            rows.collect::<rusqlite::Result<Vec<_>>>()
        })
        .unwrap();

    assert!(
        details
            .iter()
            .any(|detail| { detail.contains("idx_track_label_key_browse",) }),
        "query plan must use the label-first browse index: {details:?}"
    );

    assert!(
        !details.iter().any(|detail| { detail == "SCAN t" }),
        "query plan must not drive from a full track scan: {details:?}"
    );
}

#[test]
fn list_albums_by_label_matches_a_raw_tag_value_with_invisible_marks() {
    let store = LibraryStore::open_in_memory();
    TrackRepository::new(&store)
        .upsert_batch(&[track("s1", "t1", "al_a", "lib1", &["Deram \u{200e}"])])
        .unwrap();
    let response = list_albums_by_label(&store, &request("Deram \u{200e}")).unwrap();
    assert_eq!(response.total, Some(1));
    assert_eq!(response.albums[0].id, "al_a");
}

#[test]
fn unicode_case_variants_return_the_entire_label_catalog() {
    let store = LibraryStore::open_in_memory();
    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "al_a", "lib1", &["Éditions"]),
            track("s1", "t2", "al_b", "lib1", &["éditions"]),
        ])
        .unwrap();
    for label in ["Éditions", "éditions", "ÉDITIONS"] {
        for scopes in [
            None,
            Some(vec![LibraryScopePair {
                server_id: "s1".into(),
                library_id: None,
            }]),
        ] {
            let mut req = request(label);
            req.library_scopes = scopes;
            let response = list_albums_by_label(&store, &req).unwrap();
            assert_eq!(response.total, Some(2), "label: {label}");
            assert_eq!(response.albums.len(), 2);
        }
    }
}

#[test]
fn whole_server_scope_keeps_tracks_without_a_library_id() {
    let store = LibraryStore::open_in_memory();
    let mut row = track("s1", "t1", "al_a", "lib1", &["Warp"]);
    row.library_id = None;
    TrackRepository::new(&store).upsert_batch(&[row]).unwrap();
    let mut req = request("Warp");
    req.library_scopes = Some(vec![LibraryScopePair {
        server_id: "s1".into(),
        library_id: None,
    }]);
    let response = list_albums_by_label(&store, &req).unwrap();
    assert_eq!(response.total, Some(1));
    assert_eq!(response.albums[0].id, "al_a");
}

#[test]
fn multi_server_label_pages_respect_library_selection_and_unicode_identity() {
    let store = LibraryStore::open_in_memory();
    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "al_a", "lib1", &["Éditions"]),
            track("s2", "t2", "al_b", "lib1", &["éditions"]),
            track("s2", "t3", "excluded", "lib2", &["Éditions"]),
        ])
        .unwrap();
    let mut req = request("éditions");
    req.library_scopes = Some(vec![
        LibraryScopePair {
            server_id: "s1".into(),
            library_id: Some("lib1".into()),
        },
        LibraryScopePair {
            server_id: "s2".into(),
            library_id: Some("lib1".into()),
        },
    ]);
    req.limit = 1;
    let first = list_albums_by_label(&store, &req).unwrap();
    assert_eq!(first.total, Some(2));
    assert_eq!(
        (&*first.albums[0].server_id, &*first.albums[0].id),
        ("s1", "al_a")
    );
    req.offset = 1;
    let second = list_albums_by_label(&store, &req).unwrap();
    assert_eq!(second.total, Some(2));
    assert_eq!(
        (&*second.albums[0].server_id, &*second.albums[0].id),
        ("s2", "al_b")
    );
}

#[test]
fn album_record_labels_lists_the_album_labels_most_tagged_first() {
    let store = LibraryStore::open_in_memory();
    let mut gone = track("s1", "t4", "al_a", "lib1", &["Gone Records"]);
    gone.deleted = true;
    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "al_a", "lib1", &["Bleep"]),
            track("s1", "t2", "al_a", "lib1", &["Warp", "Bleep"]),
            track("s1", "t3", "al_a", "lib1", &["warp", "bleep"]),
            gone,
            track("s1", "t5", "al_b", "lib1", &["Ninja Tune"]),
            track("s2", "t1", "al_a", "lib1", &["Other Server"]),
        ])
        .unwrap();

    assert_eq!(
        album_record_labels(&store, "s1", "al_a").unwrap(),
        vec!["Bleep".to_string(), "Warp".to_string()]
    );
    assert_eq!(
        album_record_labels(&store, " s1 ", " al_b ").unwrap(),
        vec!["Ninja Tune".to_string()]
    );
    assert!(album_record_labels(&store, "s1", "al_missing")
        .unwrap()
        .is_empty());
    assert!(album_record_labels(&store, "", "al_a").unwrap().is_empty());
}

#[test]
fn album_record_labels_drives_from_the_album_index() {
    assert!(ALBUM_RECORD_LABELS_SQL.contains("track t INDEXED BY idx_track_album"));
    assert!(ALBUM_RECORD_LABELS_SQL.contains("t.deleted = 0"));
    let store = LibraryStore::open_in_memory();
    store
        .with_read_conn(|conn| conn.prepare(ALBUM_RECORD_LABELS_SQL).map(|_| ()))
        .unwrap();
}

#[test]
fn label_albums_sort_by_date_added_with_and_without_a_scope() {
    let store = LibraryStore::open_in_memory();
    let added = |id: &str, album: &str, at: i64| {
        let mut row = track("s1", id, album, "lib1", &["Rock"]);
        row.server_created_at = Some(at);
        row
    };
    TrackRepository::new(&store)
        .upsert_batch(&[
            added("t1", "alpha", 100),
            added("t2", "bravo", 300),
            added("t3", "charlie", 200),
        ])
        .unwrap();
    let scope = LibraryScopePair {
        server_id: "s1".into(),
        library_id: Some("lib1".into()),
    };
    for library_scopes in [None, Some(vec![scope])] {
        for (dir, expected) in [
            (SortDir::Desc, ["bravo", "charlie", "alpha"]),
            (SortDir::Asc, ["alpha", "charlie", "bravo"]),
        ] {
            let page = list_albums_by_label(
                &store,
                &LibraryLabelAlbumsRequest {
                    server_id: "s1".into(),
                    label: "Rock".into(),
                    library_scope: None,
                    library_scopes: library_scopes.clone(),
                    sort: vec![LibrarySortClause {
                        field: "created".into(),
                        dir,
                    }],
                    limit: 10,
                    offset: 0,
                    include_total: false,
                    count_only: false,
                },
            )
            .unwrap();
            let ids: Vec<&str> = page.albums.iter().map(|album| album.id.as_str()).collect();
            assert_eq!(ids, expected);
        }
    }
}
