//! Finds the library's track for a play that another service recorded. Such a
//! service knows names only; the track adds the length, the album and the year.

use rusqlite::params;

use super::outbox::{COVER_ART_SQL, MAIN_ARTIST_SQL};
use super::PlaySessionRepository;
use crate::album_release_year::{TRACK_NATIVE_ORIGINAL_YEAR_SQL, TRACK_NATIVE_RELEASE_YEAR_SQL};
use crate::dto::{ScrobbledTrackDto, ScrobbledTrackMatchDto};

/// Copies of one song a library plausibly holds (albums, live versions, servers).
const MAX_CANDIDATES: u32 = 50;

/// Spelling that does not matter when comparing names.
fn name_key(name: &str) -> String {
    name.to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// A scrobble names the main artist where the library may list all of them
/// ("Band" and "Band • Guest").
fn is_main_artist(scrobbled: &str, artist: &str) -> bool {
    artist
        .strip_prefix(scrobbled)
        .is_some_and(|rest| !rest.starts_with(char::is_alphanumeric))
}

/// `text` as one FTS5 phrase.
fn phrase(text: &str) -> String {
    format!("\"{}\"", text.replace('"', "\"\""))
}

impl PlaySessionRepository<'_> {
    /// One answer per scrobble, in the same order. With several copies of a song
    /// the one on the scrobbled album wins.
    pub fn match_scrobbles(
        &self,
        scrobbles: &[ScrobbledTrackDto],
    ) -> Result<Vec<Option<ScrobbledTrackMatchDto>>, String> {
        let sql = format!(
            "SELECT t.title, t.artist, t.album, t.album_artist, t.duration_sec, t.genre, \
                    COALESCE({original}, NULLIF(y.original_year, 0), \
                             {release}, NULLIF(y.release_year, 0), NULLIF(t.year, 0)), \
                    {COVER_ART_SQL}, {MAIN_ARTIST_SQL} \
             FROM track_fts f \
             JOIN track t ON t.rowid = f.rowid AND t.deleted = 0 \
             LEFT JOIN album_release_year y \
                    ON y.server_id = t.server_id AND y.album_id = t.album_id \
             WHERE track_fts MATCH ?1 LIMIT ?2",
            original = TRACK_NATIVE_ORIGINAL_YEAR_SQL,
            release = TRACK_NATIVE_RELEASE_YEAR_SQL,
        );
        self.store
            .with_read_conn(|conn| {
                let mut stmt = conn.prepare_cached(&sql)?;
                scrobbles
                    .iter()
                    .map(|scrobble| {
                        let title = name_key(&scrobble.title);
                        let artist = name_key(&scrobble.artist);
                        let album = name_key(&scrobble.album);
                        if title.is_empty() || artist.is_empty() {
                            return Ok(None);
                        }
                        let query = format!(
                            "title : {} AND artist : {}",
                            phrase(&scrobble.title),
                            phrase(&scrobble.artist)
                        );
                        let mut found = None;
                        let rows = stmt.query_map(params![query, MAX_CANDIDATES], |row| {
                            Ok(ScrobbledTrackMatchDto {
                                title: row.get(0)?,
                                artist: row.get(1)?,
                                album: row.get(2)?,
                                album_artist: row.get(3)?,
                                duration_sec: row.get(4)?,
                                genre: row.get(5)?,
                                year: row.get(6)?,
                                cover_art_id: row.get(7)?,
                                main_artist: row.get(8)?,
                            })
                        })?;
                        for row in rows {
                            let track = row?;
                            let named = track.artist.as_deref().map(name_key).unwrap_or_default();
                            if name_key(&track.title) != title || !is_main_artist(&artist, &named) {
                                continue;
                            }
                            if name_key(&track.album) == album {
                                return Ok(Some(track));
                            }
                            found.get_or_insert(track);
                        }
                        Ok(found)
                    })
                    .collect()
            })
            .map_err(|e| e.to_string())
    }
}
