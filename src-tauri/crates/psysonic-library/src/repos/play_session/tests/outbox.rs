use super::*;

fn play(track_id: &str, started_at_ms: i64) -> PlaySessionInputDto {
    PlaySessionInputDto {
        server_id: "s1".into(),
        track_id: track_id.into(),
        started_at_ms,
        listened_sec: 60.0,
        position_max_sec: 60.0,
        end_reason: "skip".into(),
        duration_sec_hint: None,
    }
}

#[test]
fn outbox_returns_plays_behind_the_cursor_with_their_track() {
    let store = LibraryStore::open_in_memory();
    seed_track(&store, "s1", "t1", 200);
    let repo = PlaySessionRepository::new(&store);
    for n in 1..=3 {
        repo.insert(&play("t1", n * 1000)).unwrap();
    }

    let all = repo.outbox(0, 10).unwrap();
    assert_eq!(
        all.iter().map(|r| r.started_at_ms).collect::<Vec<_>>(),
        [1000, 2000, 3000]
    );
    assert_eq!(all[0].title, "Test");
    assert_eq!(all[0].artist.as_deref(), Some("Artist"));
    assert_eq!(all[0].duration_sec, 200);

    let rest = repo.outbox(all[0].id, 1).unwrap();
    assert_eq!(rest.len(), 1);
    assert_eq!(rest[0].id, all[1].id);
}

#[test]
fn outbox_prefers_the_original_year() {
    let store = LibraryStore::open_in_memory();
    seed_track(&store, "s1", "t1", 200);
    let repo = PlaySessionRepository::new(&store);
    repo.insert(&play("t1", 1000)).unwrap();
    let year_with = |sql: &str| {
        store
            .with_conn("test.year", |c| c.execute_batch(sql))
            .unwrap();
        repo.outbox(0, 1).unwrap()[0].year
    };

    assert_eq!(
        year_with("UPDATE track SET year = 2011, album_id = 'al1'"),
        Some(2011)
    );
    assert_eq!(
        year_with("INSERT INTO album_release_year VALUES ('s1', 'al1', 1975, 2009)"),
        Some(1975)
    );
    assert_eq!(
        year_with(r#"UPDATE track SET raw_json = '{"originalYear":1974,"releaseYear":2011}'"#),
        Some(1974)
    );
}

#[test]
fn outbox_bounds_count_what_waits_and_find_a_place_by_time() {
    let store = LibraryStore::open_in_memory();
    seed_track(&store, "s1", "t1", 200);
    let repo = PlaySessionRepository::new(&store);
    let empty = repo.outbox_bounds(0, 0).unwrap();
    assert_eq!((empty.max_id, empty.waiting, empty.id_at_start), (0, 0, 0));

    for n in 1..=3 {
        repo.insert(&play("t1", n * 1000)).unwrap();
    }
    let ids: Vec<i64> = repo.outbox(0, 10).unwrap().iter().map(|r| r.id).collect();
    let bounds = repo.outbox_bounds(ids[0], 2500).unwrap();
    assert_eq!(bounds.max_id, ids[2]);
    assert_eq!(bounds.max_started_at_ms, 3000);
    assert_eq!(bounds.waiting, 2);
    assert_eq!(bounds.id_at_start, ids[1]);
}

#[test]
fn outbox_names_the_main_artist_when_the_server_does() {
    let store = LibraryStore::open_in_memory();
    seed_track(&store, "s1", "t1", 200);
    let repo = PlaySessionRepository::new(&store);
    repo.insert(&play("t1", 1000)).unwrap();
    let main_artist_with = |raw: &str| {
        store
            .with_conn("test.artist", |c| {
                c.execute("UPDATE track SET raw_json = ?1", [raw])
            })
            .unwrap();
        repo.outbox(0, 1).unwrap().remove(0).main_artist
    };

    assert_eq!(main_artist_with("{}"), None);
    assert_eq!(
        main_artist_with(r#"{"artists":[{"id":"1","name":"Band"},{"name":"Guest"}]}"#).as_deref(),
        Some("Band")
    );
    assert_eq!(
        main_artist_with(r#"{"participants":{"artist":[{"id":"1","name":"Band"}]}}"#).as_deref(),
        Some("Band")
    );
}

#[test]
fn outbox_falls_back_to_the_album_cover() {
    let store = LibraryStore::open_in_memory();
    seed_track(&store, "s1", "t1", 200);
    let repo = PlaySessionRepository::new(&store);
    repo.insert(&play("t1", 1000)).unwrap();
    let cover_with = |sql: &str| {
        store
            .with_conn("test.cover", |c| c.execute_batch(sql))
            .unwrap();
        repo.outbox(0, 1).unwrap().remove(0).cover_art_id
    };

    assert_eq!(
        cover_with("UPDATE track SET album_id = 'al1', cover_art_id = 'mf-1'").as_deref(),
        Some("mf-1")
    );
    assert_eq!(
        cover_with("UPDATE track SET cover_art_id = NULL").as_deref(),
        Some("al1")
    );
    assert_eq!(
        cover_with("UPDATE track SET cover_art_id = ''").as_deref(),
        Some("al1")
    );
    assert_eq!(cover_with("UPDATE track SET album_id = NULL"), None);
}
