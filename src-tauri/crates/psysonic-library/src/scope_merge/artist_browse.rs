use rusqlite::params_from_iter;
use rusqlite::types::Value as SqlValue;
use std::collections::HashSet;

use super::artist_album_counts::overlay_artist_album_counts;
use super::browse_lists::{artist_row_to_dto, map_artist_list_row};
use super::common::{
    append_extra_where, ensure_cluster_keys_for_scopes, merge_binds, non_empty_scopes,
    scope_cte_sql, scoped_track_join, scoped_track_join_layer1, ARTIST_DEDUP_KEY, ARTIST_PICK_KEY,
};
use crate::dto::{LibraryArtistDto, LibraryScopePair};
use crate::store::LibraryStore;

/// Star reconciliation is already filtered to the active libraries by the
/// server. Read those artist rows directly: role artists can be valid favorites
/// without an exact `track.artist_id` or `album.artist_id` edge in the index.
#[allow(clippy::too_many_arguments)]
pub(crate) fn list_index_starred_artists_filtered(
    store: &LibraryStore,
    scopes: &[LibraryScopePair],
    extra_where: &str,
    extra_params: &[SqlValue],
    order_sql: &str,
    track_credit: bool,
    letter_bucket: Option<&str>,
    limit: u32,
    offset: u32,
    skip_totals: bool,
) -> Result<(Vec<LibraryArtistDto>, u32), String> {
    let scopes = non_empty_scopes(scopes)?;
    let mut seen = HashSet::new();
    let servers: Vec<(&str, usize)> = scopes
        .iter()
        .enumerate()
        .filter_map(|(priority, scope)| {
            seen.insert(scope.server_id.as_str())
                .then_some((scope.server_id.as_str(), priority))
        })
        .collect();
    let values = servers
        .iter()
        .map(|(_, priority)| format!("(?, ?, {priority})"))
        .collect::<Vec<_>>()
        .join(", ");
    let dedup_key = if servers.len() == 1 {
        "ar.server_id || ':' || ar.id"
    } else {
        "COALESCE(NULLIF(ar.name_fold, ''), 'null:' || ar.server_id || ':' || ar.id)"
    };
    let where_sql = if extra_where.trim().is_empty() {
        "ar.starred_at IS NOT NULL".to_string()
    } else {
        format!("ar.starred_at IS NOT NULL AND {extra_where}")
    };
    let cte = format!(
        "WITH server_scope(server_id, library_id, pr) AS (VALUES {values}), \
         candidates AS ( \
            SELECT ar.server_id, ar.id AS artist_id, ar.name AS artist, \
                   s.library_id, \
                  COALESCE(ar.album_count, 0) AS album_count, ar.starred_at, ar.synced_at, \
                  {dedup_key} AS artist_dedup, \
                  printf('%08d|%s|%s', s.pr, ar.server_id, ar.id) AS _pick \
           FROM server_scope s \
           CROSS JOIN artist ar ON ar.server_id = s.server_id \
           WHERE {where_sql} \
         ), \
         deduped AS ( \
            SELECT server_id, artist_id, artist, library_id, album_count, starred_at, synced_at, \
                  MIN(_pick) AS _pick \
           FROM candidates GROUP BY artist_dedup \
         )"
    );
    let count_sql = format!("{cte} SELECT COUNT(*) FROM deduped");
    let select_sql = format!(
        "{cte} SELECT server_id, artist_id, artist, album_count, starred_at, synced_at \
         FROM deduped {order_sql} LIMIT ? OFFSET ?"
    );
    let mut binds = servers
        .iter()
        .flat_map(|(server_id, priority)| {
            [
                SqlValue::Text((*server_id).to_string()),
                SqlValue::Text(scopes[*priority].library_id.clone().unwrap_or_default()),
            ]
        })
        .collect::<Vec<_>>();
    binds.extend_from_slice(extra_params);

    if track_credit {
        return super::track_browse::query_track_credit_artists(
            store,
            &cte,
            binds,
            letter_bucket,
            order_sql,
            limit,
            offset,
            skip_totals,
        );
    }

    let total = if skip_totals {
        0
    } else {
        store.with_read_conn(|conn| {
            let count: i64 =
                conn.query_row(&count_sql, params_from_iter(binds.iter()), |row| row.get(0))?;
            Ok(count.max(0) as u32)
        })?
    };
    binds.push(SqlValue::Integer(i64::from(limit)));
    binds.push(SqlValue::Integer(i64::from(offset)));
    let artists = store.with_read_conn(|conn| {
        let mut stmt = conn.prepare(&select_sql)?;
        let rows = stmt
            .query_map(params_from_iter(binds.iter()), map_artist_list_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows.into_iter().map(artist_row_to_dto).collect())
    })?;
    Ok((artists, total))
}

/// Layer-1 scoped artist browse — sargable scope join; two-stage merge when `scopes.len() > 1`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn list_artists_layer1_filtered(
    store: &LibraryStore,
    scopes: &[LibraryScopePair],
    extra_where: &str,
    extra_params: &[SqlValue],
    order_sql: &str,
    letter_bucket: Option<&str>,
    limit: u32,
    offset: u32,
    skip_totals: bool,
) -> Result<(Vec<LibraryArtistDto>, u32), String> {
    let scopes = non_empty_scopes(scopes)?;
    ensure_cluster_keys_for_scopes(store, scopes)?;
    let (cte, scope_binds) = scope_cte_sql(scopes);
    let scoped = if scopes.len() == 1 {
        scoped_track_join_layer1()
    } else {
        scoped_track_join()
    };
    let base_where = append_extra_where(
        &format!("{scoped} AND t.artist_id IS NOT NULL AND t.artist_id != ''"),
        extra_where,
    );
    let binds = merge_binds(scope_binds, extra_params);

    let artist_cte = if scopes.len() == 1 {
        format!(
                "{cte}, deduped AS ( \
                 SELECT t.server_id, t.artist_id, MAX(t.artist) AS artist, \
                        MAX(t.library_id) AS library_id, COUNT(DISTINCT t.album_id) AS album_count, \
                        MAX((SELECT ar.starred_at FROM artist ar \
                             WHERE ar.server_id = t.server_id AND ar.id = t.artist_id)) AS starred_at, \
                        MAX(t.synced_at) AS synced_at \
                 {base_where} \
                 GROUP BY t.artist_id)"
            )
    } else {
        format!(
                "{cte}, \
                 per_lib AS ( \
                    SELECT t.server_id, t.artist_id, t.artist, t.album_id, t.library_id, \
                           (SELECT ar.starred_at FROM artist ar \
                            WHERE ar.server_id = t.server_id AND ar.id = t.artist_id) AS starred_at, \
                           t.synced_at, s.pr, \
                          {ARTIST_DEDUP_KEY} AS artist_dedup, MIN({ARTIST_PICK_KEY}) AS _pick \
                   {base_where} \
                   GROUP BY artist_dedup, t.server_id, t.artist_id, s.pr \
                 ), deduped AS ( \
                   SELECT server_id, artist_id, artist, library_id, starred_at, synced_at, \
                          COUNT(DISTINCT album_id) AS album_count, MIN(_pick) AS _pick \
                   FROM per_lib GROUP BY artist_dedup \
                 )"
            )
    };
    let (mut artists, total) = super::track_browse::query_track_credit_artists(
        store,
        &artist_cte,
        binds,
        letter_bucket,
        order_sql,
        limit,
        offset,
        skip_totals,
    )?;
    overlay_artist_album_counts(store, scopes, &mut artists)?;
    Ok((artists, total))
}

/// Layer-1 scoped browse over the `artist` table (#1209) — drive from the scoped
/// track set (sargable `scope` CTE join), then join `artist` rows. Avoids a
/// correlated EXISTS over the full server-wide `artist` table.
///
/// The `CROSS JOIN` in `scoped_ids` is what makes that description true rather
/// than merely intended. `album_scoped` is a CTE, so SQLite has no row estimate
/// for it, and the only thing tying `artist` to it is a function call
/// (`psysonic_lower_name`) — not a column it can index on. Left as a plain
/// `INNER JOIN` the planner drove from `artist` instead and re-scanned the whole
/// CTE per artist row: on a 172k-track library that is 4.9k × 11.2k rows and the
/// query never returns. `CROSS JOIN` fixes the order; the `INDEXED BY` then
/// guarantees the inner lookup uses `(server_id, name_fold)` and fails loudly if
/// that index is ever dropped.
///
/// The multi-scope sibling does not need this: its join carries
/// `ar.server_id = ac.server_id`, a real column equality the planner can cost.
///
/// Held as a constant so a test can assert the two keywords are still there —
/// dropping either one produces a query that is correct and never returns, which
/// no result-based test can catch.
pub(crate) const LAYER1_ARTIST_CREDIT_JOIN_SQL: &str =
    "CROSS JOIN artist ar INDEXED BY idx_artist_name_fold \
       ON ar.server_id = ? AND ar.album_count IS NOT NULL \
       AND ar.name_fold = psysonic_lower_name(ac.credit_name)";

#[allow(clippy::too_many_arguments)]
pub(crate) fn list_index_artists_layer1_filtered(
    store: &LibraryStore,
    server_id: &str,
    scopes: &[LibraryScopePair],
    album_artists_only: bool,
    extra_where: &str,
    extra_params: &[SqlValue],
    order_sql: &str,
    limit: u32,
    offset: u32,
    skip_totals: bool,
) -> Result<(Vec<LibraryArtistDto>, u32), String> {
    let scopes = non_empty_scopes(scopes)?;
    ensure_cluster_keys_for_scopes(store, scopes)?;
    let (cte, scope_binds) = scope_cte_sql(scopes);
    let scoped_from = "FROM scope s \
         CROSS JOIN track t ON t.server_id = s.server_id AND t.library_id = s.library_id";
    let credited_cte = if album_artists_only {
        // Structured albumArtists ids are authoritative. Use the flat-name path only
        // for physical albums that carry no structured album credit; otherwise two
        // distinct server ids with the same folded name would both match one credit.
        format!(
            "{cte}, \
              album_scoped AS ( \
                 SELECT t.library_id, t.album_id, \
                         COALESCE(NULLIF(MAX(trim(t.album_artist)), ''), MIN(t.artist)) AS credit_name \
                {scoped_from} \
                 WHERE t.deleted = 0 AND t.album_id IS NOT NULL AND t.album_id != '' \
                 GROUP BY t.library_id, t.album_id \
               ), \
              structured_ids AS ( \
                 SELECT DISTINCT ac.artist_id AS id \
                 FROM scope s \
                 CROSS JOIN artist_credit_projection ac \
                   ON ac.server_id = s.server_id AND ac.library_id = s.library_id \
                 WHERE ac.credit_kind = 'album' \
              ), \
              legacy_ranked AS ( \
                 SELECT ar.id, ROW_NUMBER() OVER ( \
                          PARTITION BY COALESCE(NULLIF(ar.name_fold, ''), 'null:' || ar.id) \
                          ORDER BY COALESCE(ar.album_count, 0) DESC, ar.id ASC \
                        ) AS rn \
                 FROM album_scoped ac \
                  {LAYER1_ARTIST_CREDIT_JOIN_SQL} \
                 WHERE NOT EXISTS ( \
                   SELECT 1 FROM artist_credit_projection p \
                   WHERE p.server_id = ar.server_id AND p.library_id = ac.library_id \
                     AND p.album_id = ac.album_id AND p.credit_kind = 'album' \
                 ) \
               ), \
              scoped_ids AS ( \
                SELECT id FROM structured_ids \
                UNION \
                SELECT id FROM legacy_ranked WHERE rn = 1 \
              )"
        )
    } else {
        format!(
            "{cte}, \
             scoped_ids AS ( \
               SELECT DISTINCT t.artist_id AS id \
               {scoped_from} \
               WHERE t.deleted = 0 AND t.artist_id IS NOT NULL AND t.artist_id != '' \
             )"
        )
    };
    let mut ar_where = "FROM artist ar \
         INNER JOIN scoped_ids si ON si.id = ar.id \
         WHERE ar.server_id = ?"
        .to_string();
    if album_artists_only {
        ar_where.push_str(" AND ar.album_count IS NOT NULL");
    }
    if !extra_where.trim().is_empty() {
        ar_where = append_extra_where(&ar_where, extra_where);
    }

    let count_sql = format!("{credited_cte} SELECT COUNT(*) {ar_where}");
    let select_sql = format!(
        "{credited_cte} SELECT ar.server_id, ar.id, ar.name, ar.album_count, ar.starred_at, ar.synced_at \
         {ar_where} {order_sql} LIMIT ? OFFSET ?"
    );

    let mut binds = scope_binds;
    if album_artists_only {
        binds.push(SqlValue::Text(server_id.to_string()));
    }
    binds.push(SqlValue::Text(server_id.to_string()));
    binds.extend_from_slice(extra_params);

    let total = if skip_totals {
        0u32
    } else {
        store.with_read_conn(|conn| {
            let n: i64 =
                conn.query_row(&count_sql, params_from_iter(binds.iter()), |r| r.get(0))?;
            Ok(n.max(0) as u32)
        })?
    };

    binds.push(SqlValue::Integer(i64::from(limit)));
    binds.push(SqlValue::Integer(i64::from(offset)));

    let mut artists: Vec<LibraryArtistDto> = store.with_read_conn(|conn| {
        let mut stmt = conn.prepare(&select_sql)?;
        let rows = stmt
            .query_map(params_from_iter(binds.iter()), map_artist_list_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows.into_iter().map(artist_row_to_dto).collect())
    })?;
    overlay_artist_album_counts(store, scopes, &mut artists)?;
    Ok((artists, total))
}

/// Multi-server Album artists browse. Album credits can differ from every track
/// performer, so derive them from `album_artist` and resolve the matching indexed
/// artist row by its persisted Unicode fold before priority-deduplicating names.
#[allow(clippy::too_many_arguments)]
pub(crate) fn list_index_artists_multi_scope_album_filtered(
    store: &LibraryStore,
    scopes: &[LibraryScopePair],
    extra_where: &str,
    extra_params: &[SqlValue],
    order_sql: &str,
    limit: u32,
    offset: u32,
    skip_totals: bool,
) -> Result<(Vec<LibraryArtistDto>, u32), String> {
    let scopes = non_empty_scopes(scopes)?;
    let (cte, scope_binds) = scope_cte_sql(scopes);
    let artist_where = if extra_where.trim().is_empty() {
        "ar.album_count IS NOT NULL".to_string()
    } else {
        format!("ar.album_count IS NOT NULL AND {extra_where}")
    };
    // Enumerate album IDs from the covering index, then look up projection
    // coverage once per album. Reading track names before this check makes
    // even fully projected scopes build an automatic index over the tracks.
    let credits_cte = format!(
        "{cte}, \
          scoped_albums AS ( \
            SELECT DISTINCT t.server_id, t.library_id, t.album_id, s.pr \
            FROM scope s \
            CROSS JOIN track t INDEXED BY idx_track_library_album \
              ON t.server_id = s.server_id AND t.library_id = s.library_id \
            WHERE t.deleted = 0 AND t.album_id IS NOT NULL AND t.album_id != '' \
          ), \
          unprojected_albums AS MATERIALIZED ( \
            SELECT sa.* FROM scoped_albums sa \
            WHERE NOT EXISTS ( \
              SELECT 1 FROM artist_credit_projection p \
              WHERE p.server_id = sa.server_id AND p.library_id = sa.library_id \
                AND p.album_id = sa.album_id AND p.credit_kind = 'album' \
            ) \
          ), \
          album_credits AS ( \
            SELECT ua.server_id, ua.library_id, ua.album_id, ua.pr, \
                   COALESCE(NULLIF(MAX(trim(t.album_artist)), ''), MIN(t.artist)) AS credit_name \
            FROM unprojected_albums ua \
            CROSS JOIN track t INDEXED BY idx_track_library_album \
              ON t.server_id = ua.server_id AND t.library_id = ua.library_id AND t.album_id = ua.album_id \
            WHERE t.deleted = 0 \
            GROUP BY ua.server_id, ua.library_id, ua.album_id, ua.pr \
          ), \
          credit_candidates AS ( \
            SELECT ac.server_id, ac.artist_id, ac.album_id, s.pr \
            FROM scope s \
            CROSS JOIN artist_credit_projection ac \
              ON ac.server_id = s.server_id AND ac.library_id = s.library_id \
            WHERE ac.credit_kind = 'album' \
            UNION \
            SELECT ar.server_id, ar.id AS artist_id, ac.album_id, ac.pr \
            FROM album_credits ac \
            INNER JOIN artist ar ON ar.server_id = ac.server_id \
              AND ar.name_fold = psysonic_lower_name(ac.credit_name) \
          ), \
          matched AS ( \
             SELECT ar.server_id, ar.id AS artist_id, ar.name AS artist, ar.name_fold, \
                    cc.album_id, cc.pr, ar.album_count AS indexed_album_count, \
                    ar.starred_at, ar.synced_at \
             FROM credit_candidates cc \
             INNER JOIN artist ar ON ar.server_id = cc.server_id AND ar.id = cc.artist_id \
             WHERE {artist_where} \
          ), \
          deduped AS ( \
            SELECT server_id, artist_id, artist, starred_at, synced_at, \
                   COUNT(DISTINCT server_id || ':' || album_id) AS album_count, \
                   MIN(printf('%08d|%012d|%s|%s', pr, \
                        999999999999 - COALESCE(indexed_album_count, 0), server_id, artist_id)) AS _pick \
            FROM matched GROUP BY name_fold \
          )"
    );
    let count_sql = format!("{credits_cte} SELECT COUNT(*) FROM deduped");
    let select_sql = format!(
        "{credits_cte} SELECT server_id, artist_id, artist, album_count, starred_at, synced_at \
         FROM deduped {order_sql} LIMIT ? OFFSET ?"
    );
    let mut binds = merge_binds(scope_binds, extra_params);
    let total = if skip_totals {
        0
    } else {
        store.with_read_conn(|conn| {
            let count: i64 =
                conn.query_row(&count_sql, params_from_iter(binds.iter()), |row| row.get(0))?;
            Ok(count.max(0) as u32)
        })?
    };
    binds.push(SqlValue::Integer(i64::from(limit)));
    binds.push(SqlValue::Integer(i64::from(offset)));
    let mut artists: Vec<LibraryArtistDto> = store.with_read_conn(|conn| {
        let mut stmt = conn.prepare(&select_sql)?;
        let rows = stmt
            .query_map(params_from_iter(binds.iter()), map_artist_list_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows.into_iter().map(artist_row_to_dto).collect())
    })?;
    overlay_artist_album_counts(store, scopes, &mut artists)?;
    Ok((artists, total))
}
