//! Materialized browse rows maintained alongside track ingest.
//!
//! The `track` catalog remains authoritative. These compact rows avoid grouping
//! every track in a selected library before the first All Albums page can render.

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use tauri::{AppHandle, Emitter};

use crate::repos::TrackRow;
use crate::store::LibraryStore;

pub(crate) type AlbumScope = (String, String, String);
pub const MIGRATION_ID: &str = "scope_browse_album_projection_v1";
const BACKFILL_BATCH_SIZE: i64 = 10_000;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeBrowseProjectionInspectDto {
    pub needed: bool,
    pub total_tracks: u64,
    pub done_tracks: u64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeBrowseProjectionProgressEvent {
    pub done: u64,
    pub total: u64,
}

pub(crate) fn logical_progress(
    completed_work: u64,
    total_work: u64,
    total_tracks: u64,
) -> ScopeBrowseProjectionProgressEvent {
    let done = if total_work == 0 || completed_work >= total_work {
        total_tracks
    } else {
        ((completed_work as u128 * total_tracks as u128) / total_work as u128) as u64
    };
    ScopeBrowseProjectionProgressEvent {
        done,
        total: total_tracks,
    }
}

mod refresh;

pub(crate) use refresh::add_scope;
pub(crate) use refresh::{
    collect_affected_album_scopes, collect_album_scopes_for_track_ids, rebuild_scope,
    rebuild_server, reconcile_identity_keys, reconcile_invalidated_identity_keys,
    reconcile_release_base_identity_keys, refresh_album_created_at, refresh_album_scopes,
    refresh_library_tagged_albums,
};

fn migration_completed(conn: &Connection) -> rusqlite::Result<bool> {
    let completed: Option<Option<i64>> = conn
        .query_row(
            "SELECT completed_at FROM library_data_migration WHERE id = ?1",
            params![MIGRATION_ID],
            |r| r.get(0),
        )
        .optional()?;
    Ok(completed.flatten().is_some())
}

fn cursor_rowid(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT cursor_rowid FROM library_data_migration WHERE id = ?1",
        params![MIGRATION_ID],
        |r| r.get(0),
    )
    .optional()
    .map(|cursor| cursor.unwrap_or(0))
}

fn inspect_album(store: &LibraryStore) -> Result<ScopeBrowseProjectionInspectDto, String> {
    store
        .with_read_conn(|conn| {
            let total: i64 =
                conn.query_row("SELECT COUNT(*) FROM track WHERE deleted = 0", [], |r| {
                    r.get(0)
                })?;
            if total == 0 || migration_completed(conn)? {
                return Ok(ScopeBrowseProjectionInspectDto {
                    needed: false,
                    total_tracks: total.max(0) as u64,
                    done_tracks: total.max(0) as u64,
                });
            }
            let cursor = cursor_rowid(conn)?;
            let done: i64 = conn.query_row(
                "SELECT COUNT(*) FROM track WHERE deleted = 0 AND rowid <= ?1",
                params![cursor],
                |r| r.get(0),
            )?;
            Ok(ScopeBrowseProjectionInspectDto {
                needed: true,
                total_tracks: total.max(0) as u64,
                done_tracks: done.max(0) as u64,
            })
        })
        .map_err(|error| error.to_string())
}

pub fn inspect(store: &LibraryStore) -> Result<ScopeBrowseProjectionInspectDto, String> {
    let album = inspect_album(store)?;
    let composer = crate::composer_projection::inspect(store)?;
    let artist_credit = crate::artist_credit_projection::inspect(store)?;
    let pending = [album.clone(), composer.clone(), artist_credit.clone()]
        .into_iter()
        .filter(|item| item.needed)
        .collect::<Vec<_>>();
    if pending.is_empty() {
        return Ok(ScopeBrowseProjectionInspectDto {
            needed: false,
            total_tracks: album
                .total_tracks
                .max(composer.total_tracks)
                .max(artist_credit.total_tracks),
            done_tracks: album
                .done_tracks
                .max(composer.done_tracks)
                .max(artist_credit.done_tracks),
        });
    }
    Ok(ScopeBrowseProjectionInspectDto {
        needed: true,
        total_tracks: pending
            .iter()
            .map(|item| item.total_tracks)
            .max()
            .unwrap_or_else(|| {
                album
                    .total_tracks
                    .max(composer.total_tracks)
                    .max(artist_credit.total_tracks)
            }),
        done_tracks: pending
            .iter()
            .map(|item| item.done_tracks)
            .min()
            .unwrap_or(0),
    })
}

pub fn is_ready(store: &LibraryStore) -> Result<bool, String> {
    inspect(store).map(|state| !state.needed)
}

pub fn run_backfill(store: &LibraryStore, app: &AppHandle) -> Result<(), String> {
    run_backfill_impl(store, Some(app))
}

fn run_backfill_impl(store: &LibraryStore, app: Option<&AppHandle>) -> Result<(), String> {
    let album_inspect = inspect_album(store)?;
    let composer_inspect = crate::composer_projection::inspect(store)?;
    let artist_credit_inspect = crate::artist_credit_projection::inspect(store)?;
    let album_work = if album_inspect.needed {
        album_inspect.total_tracks
    } else {
        0
    };
    let composer_work = if composer_inspect.needed {
        composer_inspect.total_tracks
    } else {
        0
    };
    let artist_credit_work = if artist_credit_inspect.needed {
        artist_credit_inspect.total_tracks
    } else {
        0
    };
    let total_work = album_work
        .saturating_add(composer_work)
        .saturating_add(artist_credit_work);
    let total_tracks = album_work.max(composer_work).max(artist_credit_work);

    // Album and artist-credit batches intentionally write physical fallback
    // identities. Persist a server rebuild request first so a crash can never
    // leave a completed projection marker without a later canonical reconcile.
    // Composer rows key on the normalized composer name, not on cluster keys, so
    // a composer-only backfill leaves the cluster sidecar alone.
    if album_work > 0 || artist_credit_work > 0 {
        store.with_conn_mut("browse_projection.mark_identity_dirty", |conn| {
            let server_ids = {
                let mut statement = conn.prepare(
                    "SELECT DISTINCT server_id FROM track WHERE deleted = 0 ORDER BY server_id",
                )?;
                let rows = statement
                    .query_map([], |row| row.get::<_, String>(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            let tx = conn.transaction()?;
            crate::identity::mark_cluster_keys_dirty(&tx, server_ids.iter().map(String::as_str))?;
            tx.commit()
        })?;
    }
    run_album_backfill_impl(store, app, 0, total_work, total_tracks)?;
    crate::composer_projection::run_backfill_with_progress(
        store,
        app,
        album_work,
        total_work,
        total_tracks,
    )?;
    crate::artist_credit_projection::run_backfill_with_progress(
        store,
        app,
        album_work.saturating_add(composer_work),
        total_work,
        total_tracks,
    )?;
    crate::identity::ensure_pending_cluster_keys(store)?;
    Ok(())
}

fn run_album_backfill_impl(
    store: &LibraryStore,
    app: Option<&AppHandle>,
    progress_offset: u64,
    progress_total: u64,
    total_tracks: u64,
) -> Result<(), String> {
    let inspect_result = inspect_album(store)?;
    if !inspect_result.needed {
        return Ok(());
    }
    loop {
        let (done, finished) = store.with_conn_mut("browse_projection.backfill", |conn| {
            if migration_completed(conn)? {
                return Ok((inspect_result.total_tracks, true));
            }
            conn.execute(
                "INSERT INTO library_data_migration (id, cursor_rowid, started_at) \
                 VALUES (?1, 0, strftime('%s','now')) \
                 ON CONFLICT(id) DO NOTHING",
                params![MIGRATION_ID],
            )?;
            let cursor = cursor_rowid(conn)?;
            let tx = conn.transaction()?;
            let rows = {
                let mut stmt = tx.prepare(
                    "SELECT rowid, server_id, COALESCE(library_id, ''), album_id \
                     FROM track WHERE deleted = 0 AND rowid > ?1 \
                     ORDER BY rowid LIMIT ?2",
                )?;
                let rows = stmt.query_map(params![cursor, BACKFILL_BATCH_SIZE], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, Option<String>>(3)?,
                    ))
                })?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            };
            if let Some(last_rowid) = rows.last().map(|row| row.0) {
                let mut scopes = HashSet::new();
                for (_, server_id, library_id, album_id) in rows {
                    add_scope(&mut scopes, &server_id, Some(library_id), album_id);
                }
                let server_ids = scopes
                    .iter()
                    .map(|(server_id, _, _)| server_id.clone())
                    .collect::<HashSet<_>>();
                refresh_album_scopes(&tx, scopes)?;
                // Keep the reconcile request atomic with every physical-key batch.
                // An unrelated read may drain an earlier request while migration runs.
                crate::identity::mark_cluster_keys_dirty(
                    &tx,
                    server_ids.iter().map(String::as_str),
                )?;
                tx.execute(
                    "UPDATE library_data_migration SET cursor_rowid = ?2 WHERE id = ?1",
                    params![MIGRATION_ID, last_rowid],
                )?;
                tx.commit()?;
                let done: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM track WHERE deleted = 0 AND rowid <= ?1",
                    params![last_rowid],
                    |r| r.get(0),
                )?;
                Ok((done.max(0) as u64, false))
            } else {
                tx.execute(
                    "UPDATE library_data_migration SET completed_at = strftime('%s','now') WHERE id = ?1",
                    params![MIGRATION_ID],
                )?;
                tx.commit()?;
                Ok((inspect_result.total_tracks, true))
            }
        })?;
        if let Some(app) = app {
            app.emit(
                "scope_browse_projection:progress",
                logical_progress(
                    progress_offset.saturating_add(done),
                    progress_total,
                    total_tracks,
                ),
            )
            .map_err(|error| error.to_string())?;
        }
        if finished {
            return Ok(());
        }
    }
}

#[cfg(test)]
#[path = "browse_projection/tests.rs"]
mod tests;
