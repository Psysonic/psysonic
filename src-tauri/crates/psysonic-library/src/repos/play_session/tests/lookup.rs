use super::*;
use crate::dto::ScrobbledTrackDto;

fn scrobble(artist: &str, title: &str, album: &str) -> ScrobbledTrackDto {
    ScrobbledTrackDto {
        title: title.into(),
        artist: artist.into(),
        album: album.into(),
    }
}

#[test]
fn scrobbles_find_their_track_by_name() {
    let store = LibraryStore::open_in_memory();
    for (id, seconds) in [("t1", 200), ("t2", 210), ("t3", 220), ("t4", 230)] {
        seed_track(&store, "s1", id, seconds);
    }
    store
        .with_conn("test.names", |c| {
            c.execute_batch(
                r#"UPDATE track SET title = 'Say "Hi"', artist = 'Band • Guest' WHERE id = 't1';
                   UPDATE track SET title = 'Say "Hi"', artist = 'Band', album = 'Live' WHERE id = 't2';
                   UPDATE track SET title = 'Say "Hi" Again', artist = 'Band' WHERE id = 't3';
                   UPDATE track SET title = 'Gone', artist = 'Band', deleted = 1 WHERE id = 't4';"#,
            )
        })
        .unwrap();

    let found = PlaySessionRepository::new(&store)
        .match_scrobbles(&[
            scrobble("band", "say  \"hi\"", "Album"),
            scrobble("Band", "Say \"Hi\"", "live"),
            scrobble("Ban", "Say \"Hi\"", ""),
            scrobble("Band", "Gone", ""),
            scrobble("Band", "...", ""),
            scrobble("", "", ""),
        ])
        .unwrap();
    let seconds: Vec<_> = found
        .iter()
        .map(|m| m.as_ref().map(|m| m.duration_sec))
        .collect();
    assert_eq!(seconds, [Some(200), Some(210), None, None, None, None]);
    assert_eq!(
        found[0].as_ref().unwrap().artist.as_deref(),
        Some("Band • Guest")
    );
}

#[test]
fn a_scrobbled_track_names_its_main_artist() {
    let store = LibraryStore::open_in_memory();
    seed_track(&store, "s1", "t1", 200);
    store
        .with_conn("test.names", |c| {
            c.execute_batch(
                r#"UPDATE track SET title = 'Song', artist = 'Band, Guest',
                   raw_json = '{"artists":[{"name":"Band"},{"name":"Guest"}]}';"#,
            )
        })
        .unwrap();
    let found = PlaySessionRepository::new(&store)
        .match_scrobbles(&[scrobble("Band, Guest", "Song", "")])
        .unwrap();
    assert_eq!(
        found[0].as_ref().unwrap().main_artist.as_deref(),
        Some("Band")
    );
}

#[test]
fn a_scrobbled_track_falls_back_to_the_album_cover() {
    let store = LibraryStore::open_in_memory();
    seed_track(&store, "s1", "t1", 200);
    store
        .with_conn("test.cover", |c| {
            c.execute_batch(
                "UPDATE track SET title = 'Song', artist = 'Band', album_id = 'al1', cover_art_id = NULL",
            )
        })
        .unwrap();
    let found = PlaySessionRepository::new(&store)
        .match_scrobbles(&[scrobble("Band", "Song", "")])
        .unwrap();
    assert_eq!(
        found[0].as_ref().unwrap().cover_art_id.as_deref(),
        Some("al1")
    );
}
