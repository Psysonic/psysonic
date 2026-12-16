use std::collections::BTreeSet;

use rusqlite::types::Value as SqlValue;
use serde_json::Value;

use super::filters::{push_artist_letter_bucket_for_column, resolve_clause, WhereBuilder};
use super::sql::{
    query_rows, scoped_fts_rowid_subquery_sql, scoped_fts_subquery_bind,
    track_credit_artist_order_sql, trimmed_nonempty,
};
use crate::dto::{LibraryAdvancedSearchRequest, LibraryArtistDto, LibraryFilterClause};
use crate::filter::EntityKind;
use crate::search::{library_scope_sargable_equals_sql, like_contains_folded};
use crate::store::LibraryStore;

#[allow(clippy::too_many_arguments)]
pub(super) fn build_artist_from_tracks(
    store: &LibraryStore,
    req: &LibraryAdvancedSearchRequest,
    text: Option<&str>,
    scalar: &[&LibraryFilterClause],
    limit: u32,
    offset: u32,
    skip_totals: bool,
    applied: &mut BTreeSet<String>,
) -> Result<(Vec<LibraryArtistDto>, u32), String> {
    let mut w = WhereBuilder::new();
    w.push_raw("t.deleted = 0");
    w.push_param("t.server_id = ?", SqlValue::Text(req.server_id.clone()));
    w.push_raw("t.artist_id IS NOT NULL AND t.artist_id != ''");
    w.push_raw(
        "NOT EXISTS (SELECT 1 FROM artist ar WHERE ar.server_id = t.server_id AND ar.id = t.artist_id)",
    );
    if req.starred_only == Some(true) {
        w.push_raw("1 = 0");
        applied.insert("starred".to_string());
    }
    if let Some(scope) = trimmed_nonempty(req.library_scope.as_deref()) {
        let clause = library_scope_sargable_equals_sql("t");
        w.push_param(&clause, SqlValue::Text(scope));
    }
    if let Some(t) = text {
        w.push_param(
            "t.artist LIKE ? ESCAPE '\\'",
            SqlValue::Text(like_contains_folded(t)),
        );
        applied.insert("text".to_string());
    }
    for c in scalar {
        if let Some(frag) = resolve_clause(c, EntityKind::Track)? {
            applied.insert(c.field.clone());
            w.push(frag);
        }
    }

    query_artist_track_groups(store, req, w, limit, offset, skip_totals, applied)
}

/// Text search for artists when the `artist` table is empty — FTS + dedupe.
#[allow(clippy::too_many_arguments)]
pub(super) fn build_artist_from_fts(
    store: &LibraryStore,
    req: &LibraryAdvancedSearchRequest,
    fts: &str,
    scalar: &[&LibraryFilterClause],
    limit: u32,
    offset: u32,
    skip_totals: bool,
    applied: &mut BTreeSet<String>,
) -> Result<(Vec<LibraryArtistDto>, u32), String> {
    applied.insert("text".to_string());
    let need = limit.saturating_add(offset) as i64;
    let pool = (need.saturating_mul(8)).clamp(64, 2_000);
    let scope = trimmed_nonempty(req.library_scope.as_deref());

    let mut w = WhereBuilder::new();
    w.push_params(
        &format!(
            "t.rowid IN ({})",
            scoped_fts_rowid_subquery_sql(pool, scope.as_deref())
        ),
        {
            let mut p = vec![SqlValue::Text(fts.to_string())];
            p.extend(scoped_fts_subquery_bind(&req.server_id, scope.as_deref()));
            p
        },
    );
    w.push_raw("t.deleted = 0");
    w.push_param("t.server_id = ?", SqlValue::Text(req.server_id.clone()));
    w.push_raw("t.artist_id IS NOT NULL AND t.artist_id != ''");
    if req.starred_only == Some(true) {
        w.push_raw(
            "EXISTS (SELECT 1 FROM artist starred_ar \
             WHERE starred_ar.server_id = t.server_id \
               AND starred_ar.id = t.artist_id \
               AND starred_ar.starred_at IS NOT NULL)",
        );
        applied.insert("starred".to_string());
    }
    if let Some(scope) = scope {
        let clause = library_scope_sargable_equals_sql("t");
        w.push_param(&clause, SqlValue::Text(scope));
    }
    for c in scalar {
        if let Some(frag) = resolve_clause(c, EntityKind::Track)? {
            applied.insert(c.field.clone());
            w.push(frag);
        }
    }

    let (mut artists, total) =
        query_artist_track_groups(store, req, w, limit, offset, skip_totals, applied)?;
    for artist in &mut artists {
        artist.album_count = None;
    }
    Ok((artists, total))
}

#[allow(clippy::too_many_arguments)]
fn query_artist_track_groups(
    store: &LibraryStore,
    req: &LibraryAdvancedSearchRequest,
    w: WhereBuilder,
    limit: u32,
    offset: u32,
    skip_totals: bool,
    applied: &mut BTreeSet<String>,
) -> Result<(Vec<LibraryArtistDto>, u32), String> {
    let key = crate::artist_sort::track_credit_sort_key_sql("d.artist", "d.server_id", "''");
    let from = format!(
        "(SELECT d.*, {key} AS name_sort FROM (\
           SELECT t.server_id, t.artist_id, COALESCE(MAX(t.artist), '') AS artist, \
                  COUNT(DISTINCT t.album_id) AS album_count, MAX(t.synced_at) AS synced_at, \
                  MAX((SELECT ar.starred_at FROM artist ar \
                       WHERE ar.server_id = t.server_id AND ar.id = t.artist_id)) AS starred_at \
           FROM track t WHERE {} GROUP BY t.artist_id) d) keyed",
        w.where_sql()
    );
    let mut outer = WhereBuilder::new();
    outer.params = w.params;
    outer.push_raw("1 = 1");
    if let Some(bucket) = req.artist_letter_bucket.as_deref() {
        push_artist_letter_bucket_for_column(&mut outer, "name_sort", bucket, applied);
    }
    query_rows(
        store,
        "server_id, artist_id, artist, album_count, starred_at, synced_at, name_sort",
        &from,
        &outer,
        &track_credit_artist_order_sql(&req.sort),
        limit,
        offset,
        skip_totals,
        map_artist_from_tracks,
    )
}

fn map_artist_from_tracks(r: &rusqlite::Row<'_>) -> rusqlite::Result<LibraryArtistDto> {
    let name: String = r.get(2)?;
    Ok(LibraryArtistDto {
        server_id: r.get(0)?,
        id: r.get(1)?,
        name,
        name_sort: r.get(6)?,
        album_count: Some(r.get(3)?),
        starred_at: r.get(4)?,
        synced_at: r.get(5)?,
        raw_json: Value::Null,
    })
}
