use super::support::{insert_artist, insert_artist_with_album_count, req, track};
use crate::advanced_search::run_advanced_search;
use crate::dto::{ArtistCreditMode, LibrarySortClause, SortDir};
use crate::filter::EntityKind;
use crate::repos::TrackRepository;
use crate::store::LibraryStore;

#[test]
fn text_prefix_query_matches_partial_artist_name() {
    let store = LibraryStore::open_in_memory();
    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "Enter Sandman", "Metallica", "Metallica"),
            track("s1", "t2", "Other", "Other Artist", "Other Album"),
        ])
        .unwrap();
    let mut r = req("s1", &[EntityKind::Track]);
    r.query = Some("metal".into());
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.tracks.len(), 1);
    assert_eq!(resp.tracks[0].artist.as_deref(), Some("Metallica"));
}

#[test]
fn text_query_matches_track_via_fts() {
    let store = LibraryStore::open_in_memory();
    TrackRepository::new(&store)
        .upsert_batch(&[
            track("s1", "t1", "Aurora", "Anna", "Skylines"),
            track("s1", "t2", "Sunset", "Beth", "Skylines"),
        ])
        .unwrap();
    let mut r = req("s1", &[EntityKind::Track]);
    r.query = Some("aurora".into());
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.tracks.len(), 1);
    assert_eq!(resp.tracks[0].id, "t1");
    assert_eq!(resp.totals.tracks, 1);
    assert!(resp.applied_filters.contains(&"text".to_string()));
    assert_eq!(resp.source, "local");
}

#[test]
fn text_query_matches_album_and_artist_via_like() {
    let store = LibraryStore::open_in_memory();
    super::support::insert_album(&store, "s1", "al1", "Aurora Nights", None, None);
    super::support::insert_album(&store, "s1", "al2", "Other", None, None);
    insert_artist(&store, "s1", "ar1", "Aurora Quartet");
    let mut r = req("s1", &[EntityKind::Album, EntityKind::Artist]);
    r.query = Some("aurora".into());
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.albums.len(), 1);
    assert_eq!(resp.albums[0].id, "al1");
    assert_eq!(resp.artists.len(), 1);
    assert_eq!(resp.artists[0].id, "ar1");
}

#[test]
fn artist_text_query_is_case_insensitive_for_cyrillic_name_sort() {
    let store = LibraryStore::open_in_memory();
    store
        .with_conn("misc", |c| {
            c.execute(
                "INSERT INTO artist (server_id, id, name, name_sort, album_count, synced_at, raw_json) \
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, '{}')",
                rusqlite::params!["s1", "ar_kino", "Кино", "кино", 3_i64],
            )
        })
        .unwrap();
    let mut r = req("s1", &[EntityKind::Artist]);
    r.query = Some("КИН".into());
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.artists.len(), 1);
    assert_eq!(resp.artists[0].id, "ar_kino");
}

#[test]
fn artist_text_query_is_case_insensitive_for_latin_display_name() {
    let store = LibraryStore::open_in_memory();
    insert_artist(&store, "s1", "ar1", "Metallica");
    let mut r = req("s1", &[EntityKind::Artist]);
    r.query = Some("METAL".into());
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.artists.len(), 1);
    assert_eq!(resp.artists[0].id, "ar1");
}

#[test]
fn text_query_derives_album_and_artist_from_tracks_when_tables_empty() {
    let store = LibraryStore::open_in_memory();
    let mut t1 = track("s1", "t1", "Song One", "Aurora Quartet", "Aurora Nights");
    t1.cover_art_id = Some("cv1".into());
    TrackRepository::new(&store)
        .upsert_batch(&[
            t1,
            track("s1", "t2", "Song Two", "Other Artist", "Other Album"),
        ])
        .unwrap();
    let mut r = req("s1", &[EntityKind::Album, EntityKind::Artist]);
    r.query = Some("aurora".into());
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.albums.len(), 1);
    assert_eq!(resp.albums[0].id, "al_Aurora Nights");
    assert_eq!(resp.albums[0].cover_art_id.as_deref(), Some("cv1"));
    // Artist rows come from the `artist` table only (#1209) — not track fallthrough.
    assert!(resp.artists.is_empty());
}

#[test]
fn artist_credit_album_mode_excludes_backfill_only_rows() {
    let store = LibraryStore::open_in_memory();
    insert_artist_with_album_count(&store, "s1", "ar_va", "Various Artists", Some(12));
    insert_artist_with_album_count(&store, "s1", "ar_guest", "Soundtrack Guest", None);
    let mut r = req("s1", &[EntityKind::Artist]);
    r.artist_credit_mode = Some(ArtistCreditMode::Album);
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.artists.len(), 1);
    assert_eq!(resp.artists[0].id, "ar_va");
}

#[test]
fn artist_credit_track_mode_includes_backfill_rows() {
    let store = LibraryStore::open_in_memory();
    insert_artist_with_album_count(&store, "s1", "ar_va", "Various Artists", Some(12));
    insert_artist_with_album_count(&store, "s1", "ar_guest", "Soundtrack Guest", None);
    let mut r = req("s1", &[EntityKind::Artist]);
    r.artist_credit_mode = Some(ArtistCreditMode::Track);
    r.sort = vec![LibrarySortClause {
        field: "name".into(),
        dir: SortDir::Asc,
    }];
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.artists.len(), 2);
    assert_eq!(resp.artists[0].id, "ar_guest");
    assert_eq!(resp.artists[1].id, "ar_va");
}

#[test]
fn artist_credit_album_mode_text_search_uses_artist_table_only() {
    let store = LibraryStore::open_in_memory();
    insert_artist_with_album_count(&store, "s1", "ar_va", "Various Artists", Some(12));
    insert_artist_with_album_count(&store, "s1", "ar_guest", "Soundtrack Guest", None);
    let mut r = req("s1", &[EntityKind::Artist]);
    r.query = Some("guest".into());
    r.artist_credit_mode = Some(ArtistCreditMode::Album);
    let resp = run_advanced_search(&store, &r).unwrap();
    assert!(resp.artists.is_empty());
    let mut r2 = req("s1", &[EntityKind::Artist]);
    r2.query = Some("guest".into());
    r2.artist_credit_mode = Some(ArtistCreditMode::Track);
    let resp2 = run_advanced_search(&store, &r2).unwrap();
    assert_eq!(resp2.artists.len(), 1);
    assert_eq!(resp2.artists[0].id, "ar_guest");
}

#[test]
fn artist_letter_bucket_filters_by_name_sort_prefix() {
    let store = LibraryStore::open_in_memory();
    insert_artist_with_album_count(&store, "s1", "ar_a", "Alpha", Some(1));
    insert_artist_with_album_count(&store, "s1", "ar_m", "Mike", Some(1));
    store
        .with_conn("misc", |c| {
            c.execute(
                "UPDATE artist SET name_sort = 'alpha' WHERE id = 'ar_a'",
                [],
            )?;
            c.execute("UPDATE artist SET name_sort = 'mike' WHERE id = 'ar_m'", [])
        })
        .unwrap();
    let mut r = req("s1", &[EntityKind::Artist]);
    r.artist_letter_bucket = Some("M".into());
    let resp = run_advanced_search(&store, &r).unwrap();
    assert_eq!(resp.artists.len(), 1);
    assert_eq!(resp.artists[0].id, "ar_m");
}

#[test]
fn special_chars_in_query_do_not_crash_fts() {
    let store = LibraryStore::open_in_memory();
    TrackRepository::new(&store)
        .upsert_batch(&[track("s1", "t1", "Hello World", "A", "B")])
        .unwrap();
    let mut r = req("s1", &[EntityKind::Track]);
    // Each of these is a raw FTS5 syntax error if passed unescaped; the
    // builder must quote them into safe terms so the call returns Ok.
    for q in ["\"", "AND", "foo*", "a OR b", "((", "near/"] {
        r.query = Some(q.to_string());
        assert!(
            run_advanced_search(&store, &r).is_ok(),
            "query `{q}` must not raise an FTS syntax error"
        );
    }
}

#[test]
fn quoted_token_query_still_matches_clean_terms() {
    let store = LibraryStore::open_in_memory();
    TrackRepository::new(&store)
        .upsert_batch(&[track("s1", "t1", "Hello World", "A", "B")])
        .unwrap();
    let mut r = req("s1", &[EntityKind::Track]);
    // Multi-token query AND-s its terms — both present → one hit.
    r.query = Some("hello world".into());
    assert_eq!(run_advanced_search(&store, &r).unwrap().tracks.len(), 1);
}

#[test]
fn track_credit_artist_sort_buckets_and_pages_share_the_display_key() {
    use super::support::{scope_pair, scoped_track};
    let store = LibraryStore::open_in_memory();
    let names = [
        "The Rolling Stones",
        "Rush",
        "The 1975",
        "The 北村",
        "Élan",
        "  ",
    ];
    for (i, name) in names.iter().enumerate() {
        // Include both indexed performers and a track-only performer.
        if i != 0 {
            insert_artist(&store, "s1", &format!("ar_{name}"), name);
        }
        TrackRepository::new(&store)
            .upsert_batch(&[scoped_track(
                "s1",
                &format!("t{i}"),
                "Song",
                name,
                name,
                &format!("al{i}"),
                "lib-a",
                None,
                None,
                None,
            )])
            .unwrap();
    }
    for scopes in [
        vec![scope_pair("s1", "lib-a")],
        vec![scope_pair("s1", "lib-a"), scope_pair("s1", "lib-b")],
        vec![scope_pair("s1", "lib-a"), scope_pair("s2", "lib-b")],
    ] {
        let mut r = req("s1", &[EntityKind::Artist]);
        r.library_scopes = Some(scopes);
        r.artist_credit_mode = Some(ArtistCreditMode::Track);
        let all = run_advanced_search(&store, &r).unwrap();
        assert_eq!(all.totals.artists, 6);
        assert_eq!(
            all.artists
                .iter()
                .map(|a| a.name.as_str())
                .collect::<Vec<_>>(),
            vec![
                "  ",
                "The 1975",
                "The Rolling Stones",
                "Rush",
                "Élan",
                "The 北村"
            ]
        );
        assert_eq!(all.artists[0].name_sort.as_deref(), Some(""));
        assert_eq!(all.artists[2].name_sort.as_deref(), Some("rolling stones"));
        for (bucket, expected) in [("R", 2), ("T", 0), ("#", 1), ("OTHER", 3)] {
            r.artist_letter_bucket = Some(bucket.into());
            let found = run_advanced_search(&store, &r).unwrap();
            assert_eq!(found.totals.artists, expected, "bucket {bucket}");
            assert_eq!(found.artists.len(), expected as usize);
        }
        r.artist_letter_bucket = Some("R".into());
        r.limit = 1;
        for dir in [SortDir::Asc, SortDir::Desc] {
            r.sort = vec![LibrarySortClause {
                field: "name".into(),
                dir,
            }];
            for offset in 0..2 {
                r.offset = offset;
                let page = run_advanced_search(&store, &r).unwrap();
                assert_eq!(page.totals.artists, 2);
                let index = if matches!(dir, SortDir::Asc) {
                    offset
                } else {
                    1 - offset
                };
                assert_eq!(
                    page.artists[0].name,
                    ["The Rolling Stones", "Rush"][index as usize]
                );
            }
        }
        r.skip_totals = true;
        assert_eq!(run_advanced_search(&store, &r).unwrap().totals.artists, 0);
    }
}

#[test]
fn track_credit_artist_uses_scoped_articles_not_an_unrelated_index_name() {
    use super::support::{scope_pair, scoped_track};
    use crate::repos::SyncStateRepository;
    let store = LibraryStore::open_in_memory();
    for (lib, id, name) in [
        ("lib-a", "die", "Die Ärzte"),
        ("lib-b", "the", "The Rolling Stones"),
    ] {
        let mut row = scoped_track("s1", id, "Song", name, id, id, lib, None, None, None);
        row.artist_id = Some(id.into());
        TrackRepository::new(&store).upsert_batch(&[row]).unwrap();
        insert_artist(&store, "s1", id, "ZZZ unrelated index display");
    }
    SyncStateRepository::new(&store)
        .set_ignored_articles("s1", "", "The")
        .unwrap();
    SyncStateRepository::new(&store)
        .set_ignored_articles("s1", "lib-a", "Die")
        .unwrap();
    for scopes in [
        vec![scope_pair("s1", "lib-a")],
        vec![scope_pair("s1", "lib-a"), scope_pair("s1", "lib-b")],
        vec![scope_pair("s1", "lib-a"), scope_pair("s2", "lib-b")],
    ] {
        let mut r = req("s1", &[EntityKind::Artist]);
        r.library_scopes = Some(scopes);
        r.artist_credit_mode = Some(ArtistCreditMode::Track);
        r.artist_letter_bucket = Some("OTHER".into());
        let found = run_advanced_search(&store, &r).unwrap();
        assert_eq!(found.totals.artists, 1);
        assert_eq!(found.artists[0].name, "Die Ärzte");
        assert_eq!(found.artists[0].name_sort.as_deref(), Some("ärzte"));
        r.artist_letter_bucket = Some("D".into());
        assert!(run_advanced_search(&store, &r).unwrap().artists.is_empty());
    }
}

#[test]
fn track_credit_artist_letter_does_not_promote_a_losing_scope() {
    use super::support::{scope_pair, scoped_track};
    use crate::repos::SyncStateRepository;
    for low_server in ["s1", "s2"] {
        let store = LibraryStore::open_in_memory();
        for (server, lib, id) in [("s1", "lib-a", "high"), (low_server, "lib-b", "low")] {
            let mut row = scoped_track(
                server,
                id,
                "Song",
                "The Rolling Stones",
                "Album",
                id,
                lib,
                None,
                None,
                None,
            );
            row.artist_id = Some("stones".into());
            if server != "s1" || lib == "lib-a" {
                insert_artist(&store, server, "stones", "The Rolling Stones");
            }
            TrackRepository::new(&store).upsert_batch(&[row]).unwrap();
        }
        let sync = SyncStateRepository::new(&store);
        sync.set_ignored_articles("s1", "lib-a", "Die").unwrap();
        sync.set_ignored_articles(low_server, "lib-b", "The")
            .unwrap();
        let mut r = req("s1", &[EntityKind::Artist]);
        r.artist_credit_mode = Some(ArtistCreditMode::Track);
        r.library_scopes = Some(vec![
            scope_pair("s1", "lib-a"),
            scope_pair(low_server, "lib-b"),
        ]);
        let all = run_advanced_search(&store, &r).unwrap();
        assert_eq!(all.totals.artists, 1);
        assert_eq!(
            all.artists[0].name_sort.as_deref(),
            Some("the rolling stones")
        );
        r.artist_letter_bucket = Some("R".into());
        let filtered = run_advanced_search(&store, &r).unwrap();
        assert_eq!(
            filtered.totals.artists, 0,
            "letter must not replace the winner"
        );
        assert!(filtered.artists.is_empty());
        r.library_scopes.as_mut().unwrap().reverse();
        let reversed = run_advanced_search(&store, &r).unwrap();
        assert_eq!(reversed.totals.artists, 1);
        assert_eq!(
            reversed.artists[0].name_sort.as_deref(),
            Some("rolling stones")
        );
    }
}

#[test]
fn track_credit_artist_unscoped_nullable_keys_and_track_filter_pages_are_canonical() {
    use super::support::clause;
    use crate::filter::FilterOp;
    let store = LibraryStore::open_in_memory();
    for name in ["The Amber", "The Aurora"] {
        insert_artist(&store, "s1", &format!("ar_{name}"), name);
    }
    store
        .with_conn("test.null_sort_key", |c| {
            c.execute("UPDATE artist SET name_sort = NULL", [])
        })
        .unwrap();
    let mut r = req("s1", &[EntityKind::Artist]);
    r.artist_credit_mode = Some(ArtistCreditMode::Track);
    r.artist_letter_bucket = Some("A".into());
    r.limit = 1;
    r.offset = 1;
    let indexed = run_advanced_search(&store, &r).unwrap();
    assert_eq!(indexed.totals.artists, 2);
    assert_eq!(indexed.artists[0].name_sort.as_deref(), Some("aurora"));

    // The mood-derived fallback also handles track-only rows, with or without FTS.
    let tracks = [
        track("s2", "amber", "Song", "The Amber", "Amber"),
        track("s2", "aurora", "Song", "The Aurora", "Aurora"),
    ];
    TrackRepository::new(&store).upsert_batch(&tracks).unwrap();
    store.with_conn("test.artist_moods", |c| {
        for id in ["amber", "aurora"] {
            c.execute("INSERT INTO track_fact (server_id, track_id, fact_kind, value_text, source_kind, source_id, confidence, fetched_at) \
                       VALUES ('s2', ?1, 'mood_tag', 'happy', 'analysis', 'test', 1.0, 1)", [id])?;
        }
        Ok(())
    }).unwrap();
    r.server_id = "s2".into();
    r.filters = vec![clause(
        "mood_tag",
        FilterOp::Eq,
        Some(serde_json::json!("happy")),
        None,
    )];
    for query in [None, Some("The".into())] {
        r.query = query;
        let filtered = run_advanced_search(&store, &r).unwrap();
        assert_eq!(filtered.totals.artists, 2);
        assert_eq!(filtered.artists.len(), 1);
        assert_eq!(filtered.artists[0].name_sort.as_deref(), Some("aurora"));
    }
}
