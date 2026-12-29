//! Read-only access to recorded plays in the order they were written, for sending
//! them on to another place (the shared statistics of a Psysonic Hub). The table
//! itself is the queue: the caller remembers the last id it is done with.

use rusqlite::params;

use super::PlaySessionRepository;
use crate::album_release_year::{TRACK_NATIVE_ORIGINAL_YEAR_SQL, TRACK_NATIVE_RELEASE_YEAR_SQL};
use crate::dto::{PlaySessionOutboxBoundsDto, PlaySessionOutboxRowDto};

const MAX_ROWS: u32 = 500;

/// First single artist of track `t`: OpenSubsonic `artists`, or `participants` of
/// Navidrome's native API. NULL when the server only gave the joined line.
pub(super) const MAIN_ARTIST_SQL: &str = "CASE WHEN json_valid(t.raw_json) \
     THEN COALESCE(json_extract(t.raw_json, '$.artists[0].name'), \
                   json_extract(t.raw_json, '$.participants.artist[0].name')) END";

/// Cover of track `t`. Tracks synced over Navidrome's native API carry no cover id;
/// the album id then stands for the album's cover, as in the rest of the library.
pub(super) const COVER_ART_SQL: &str =
    "COALESCE(NULLIF(TRIM(t.cover_art_id), ''), NULLIF(TRIM(t.album_id), ''))";

impl PlaySessionRepository<'_> {
    /// Plays with an id above `after_id`, oldest first, with what is known about
    /// their track. Every play has one: removing a track removes its plays.
    pub fn outbox(
        &self,
        after_id: i64,
        limit: u32,
    ) -> Result<Vec<PlaySessionOutboxRowDto>, String> {
        // Both spellings of the year are only trusted as far as they say which one
        // they are; a plain `year` is the last resort (see `album_release_year`).
        let sql = format!(
            "SELECT p.id, p.started_at_ms, p.listened_sec, p.completion, p.end_reason, \
                    t.duration_sec, t.title, t.artist, t.album, t.album_artist, t.genre, \
                    COALESCE({original}, NULLIF(y.original_year, 0), \
                             {release}, NULLIF(y.release_year, 0), NULLIF(t.year, 0)), \
                    {COVER_ART_SQL}, {MAIN_ARTIST_SQL} \
             FROM play_session p \
             JOIN track t ON t.server_id = p.server_id AND t.id = p.track_id \
             LEFT JOIN album_release_year y \
                    ON y.server_id = t.server_id AND y.album_id = t.album_id \
             WHERE p.id > ?1 ORDER BY p.id LIMIT ?2",
            original = TRACK_NATIVE_ORIGINAL_YEAR_SQL,
            release = TRACK_NATIVE_RELEASE_YEAR_SQL,
        );
        self.store
            .with_read_conn(|conn| {
                conn.prepare_cached(&sql)?
                    .query_map(params![after_id, limit.min(MAX_ROWS)], |row| {
                        Ok(PlaySessionOutboxRowDto {
                            id: row.get(0)?,
                            started_at_ms: row.get(1)?,
                            listened_sec: row.get(2)?,
                            completion: row.get(3)?,
                            end_reason: row.get(4)?,
                            duration_sec: row.get(5)?,
                            title: row.get(6)?,
                            artist: row.get(7)?,
                            album: row.get(8)?,
                            album_artist: row.get(9)?,
                            genre: row.get(10)?,
                            year: row.get(11)?,
                            cover_art_id: row.get(12)?,
                            main_artist: row.get(13)?,
                        })
                    })?
                    .collect()
            })
            .map_err(|e| e.to_string())
    }

    /// How much waits behind `after_id`, and where the queue ends right now.
    /// `id_at_start` finds the place again by time when the ids started over
    /// (a new library database).
    pub fn outbox_bounds(
        &self,
        after_id: i64,
        started_at_ms: i64,
    ) -> Result<PlaySessionOutboxBoundsDto, String> {
        self.store
            .with_read_conn(|conn| {
                conn.query_row(
                    "SELECT COALESCE(MAX(id), 0), COALESCE(MAX(started_at_ms), 0), \
                            COUNT(CASE WHEN id > ?1 THEN 1 END), \
                            COALESCE(MAX(CASE WHEN started_at_ms <= ?2 THEN id END), 0) \
                     FROM play_session",
                    params![after_id, started_at_ms],
                    |row| {
                        Ok(PlaySessionOutboxBoundsDto {
                            max_id: row.get(0)?,
                            max_started_at_ms: row.get(1)?,
                            waiting: row.get(2)?,
                            id_at_start: row.get(3)?,
                        })
                    },
                )
            })
            .map_err(|e| e.to_string())
    }
}
