//! Finds out whether the server has a new image for a cover already on disk
//! (cover-art-pipeline contract §11). Entity dirs are named by id only, so a
//! replaced image keeps its path and is otherwise never asked for again.
//!
//! A small probe (`size=128`) is hashed and compared with the hash of the last
//! one, kept in the dir's `meta.json`. Only a different probe leads to a full
//! download. The stored tiers stay in place until the new ones are encoded.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use image::DynamicImage;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

use super::cache_state::CoverCacheState;
use super::disk::{
    cover_dir, meta_path, replace_file, tier_exists, tier_path, tier_version, DERIVE_TIERS,
};
use super::dto::CoverCacheEnsureArgs;
use super::encode::{encode_webp, resize_tier};
use super::ensure::{
    cover_http_registry, decode_image_bytes, download_cover_sized, inflight_dir_flight,
};
use super::fetch::is_navidrome_artist_placeholder;
use super::metrics::invalidate_dir_usage_cache;

const PROBE_SIZE: u32 = 128;
const DISPLAY_SIZE: u32 = 800;
const FULL_RES_TIER: u32 = 2000;

/// `meta.json` field: MD5 of the server's last `size=128` answer.
const PROBE_HASH_FIELD: &str = "tier128_md5";

/// A tier file and the bytes that belong in it now.
type TierUpdate = (PathBuf, Vec<u8>);

fn probe_hash(probe: &[u8]) -> String {
    format!("{:x}", md5::compute(probe))
}

fn stored_probe_hash(dir: &Path) -> Option<String> {
    let meta: serde_json::Value =
        serde_json::from_slice(&std::fs::read(meta_path(dir)).ok()?).ok()?;
    Some(meta.get(PROBE_HASH_FIELD)?.as_str()?.to_string())
}

fn remember_probe(dir: &Path, hash: &str) {
    let meta = serde_json::json!({ PROBE_HASH_FIELD: hash });
    let _ = replace_file(&meta_path(dir), meta.to_string().as_bytes());
}

fn has_display_tier(dir: &Path) -> bool {
    DERIVE_TIERS
        .iter()
        .any(|&tier| tier_exists(dir, tier).is_some())
}

/// The display tiers on disk that `img` would write differently. Covers stored
/// before there was a probe hash are told apart this way: the same image gives
/// the same bytes, so an unchanged cover is not rewritten.
fn outdated_display_tiers(dir: &Path, img: &DynamicImage) -> Result<Vec<TierUpdate>, String> {
    let mut outdated = Vec::new();
    for tier in DERIVE_TIERS {
        let Some(path) = tier_exists(dir, tier) else {
            continue;
        };
        let bytes = encode_webp(&resize_tier(img, tier), tier)?;
        if std::fs::read(&path).ok().as_deref() != Some(bytes.as_slice()) {
            outdated.push((path, bytes));
        }
    }
    Ok(outdated)
}

/// Rewrites the tiers in place. The hash lands only after every file did, so a
/// failed write is found and finished by the next check.
fn write_updates(dir: &Path, updates: &[TierUpdate], hash: &str) -> Result<(), String> {
    for (path, bytes) in updates {
        replace_file(path, bytes)?;
    }
    remember_probe(dir, hash);
    Ok(())
}

/// Asks the server whether the cover of `args` changed and brings the tiers on
/// disk up to date. Returns true when they were rewritten. A failed request or
/// the server's placeholder keeps the stored art.
pub(super) async fn revalidate_entity(
    state: &Arc<Mutex<CoverCacheState>>,
    app: &AppHandle,
    args: &CoverCacheEnsureArgs,
) -> Result<bool, String> {
    if args.cache_kind != "artist" {
        return Ok(false);
    }
    super::ensure_migration_write_allowed(app)?;
    let (dir, client, http_sem, cpu_sem, flight) = {
        let this = state.lock().await;
        let dir = cover_dir(
            &this.root,
            &args.server_index_key,
            &args.cache_kind,
            &args.cache_entity_id,
        );
        let flight = inflight_dir_flight(&this.inflight_dirs, &dir);
        (
            dir,
            this.client.clone(),
            this.http_sem.clone(),
            this.cpu_sem_for(false),
            flight,
        )
    };
    if !has_display_tier(&dir) {
        return Ok(false);
    }
    // No flight lock while downloading: an ensure for this cover must not wait.
    let download =
        |size| download_cover_sized(&client, &http_sem, args, size, cover_http_registry(app));

    let probe = download(PROBE_SIZE).await?;
    let hash = probe_hash(&probe);
    if is_navidrome_artist_placeholder(&probe)
        || stored_probe_hash(&dir).as_deref() == Some(hash.as_str())
    {
        return Ok(false);
    }

    let display = download(DISPLAY_SIZE).await?;
    if is_navidrome_artist_placeholder(&display) {
        return Ok(false);
    }
    let permit = cpu_sem
        .clone()
        .acquire_owned()
        .await
        .map_err(|e| e.to_string())?;
    let scan_dir = dir.clone();
    let mut updates = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        outdated_display_tiers(&scan_dir, &decode_image_bytes(&display)?)
    })
    .await
    .map_err(|e| e.to_string())??;

    if !updates.is_empty() && tier_exists(&dir, FULL_RES_TIER).is_some() {
        let full = download(FULL_RES_TIER).await?;
        if is_navidrome_artist_placeholder(&full) {
            return Ok(false);
        }
        let permit = cpu_sem.acquire_owned().await.map_err(|e| e.to_string())?;
        let bytes = tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            let img = decode_image_bytes(&full)?;
            encode_webp(&resize_tier(&img, FULL_RES_TIER), FULL_RES_TIER)
        })
        .await
        .map_err(|e| e.to_string())??;
        updates.push((tier_path(&dir, FULL_RES_TIER), bytes));
    }

    let _flight = flight.lock().await;
    super::ensure_migration_write_allowed(app)?;
    let (written_dir, updates) = (dir.clone(), updates);
    let paths = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<String>, String> {
        write_updates(&written_dir, &updates, &hash)?;
        Ok(updates
            .iter()
            .map(|(path, _)| format!("{}|{}", path.to_string_lossy(), tier_version(path)))
            .collect())
    })
    .await
    .map_err(|e| e.to_string())??;
    if paths.is_empty() {
        return Ok(false);
    }
    invalidate_dir_usage_cache(&args.server_index_key);
    let _ = app.emit(
        "cover:tiers-rewritten",
        serde_json::json!({ "paths": paths }),
    );
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cover_cache::disk::write_derived_webp_tiers;
    use crate::cover_cache::test_support::fresh_tmpdir;
    use image::{Rgba, RgbaImage};
    use std::fs;

    fn cover(color: [u8; 4]) -> DynamicImage {
        DynamicImage::ImageRgba8(RgbaImage::from_pixel(600, 600, Rgba(color)))
    }

    const OLD: [u8; 4] = [200, 0, 200, 255];
    const NEW: [u8; 4] = [0, 0, 200, 255];

    #[test]
    fn a_new_image_replaces_every_display_tier_on_disk() {
        let dir = fresh_tmpdir("revalidate-new");
        write_derived_webp_tiers(&dir, &cover(OLD), 256).unwrap();
        fs::write(dir.join("2000-fanart.webp"), b"external").unwrap();

        let updates = outdated_display_tiers(&dir, &cover(NEW)).unwrap();
        write_updates(&dir, &updates, "hash-new").unwrap();

        assert_eq!(updates.len(), 2);
        for tier in [128, 256] {
            let stored = image::open(tier_path(&dir, tier)).unwrap().to_rgba8();
            assert!(stored.get_pixel(5, 5)[0] < 40, "tier {tier} is still old");
        }
        // Tiers that were never stored are not added.
        assert!(tier_exists(&dir, 512).is_none());
        assert_eq!(fs::read(dir.join("2000-fanart.webp")).unwrap(), b"external");
        assert_eq!(stored_probe_hash(&dir).as_deref(), Some("hash-new"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unchanged_image_without_a_stored_hash_rewrites_nothing() {
        let dir = fresh_tmpdir("revalidate-same");
        write_derived_webp_tiers(&dir, &cover(OLD), 800).unwrap();
        assert_eq!(stored_probe_hash(&dir), None);

        assert!(outdated_display_tiers(&dir, &cover(OLD))
            .unwrap()
            .is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_write_leaves_the_hash_open_for_the_next_check() {
        let dir = fresh_tmpdir("revalidate-fail");
        let missing = dir.join("gone").join("128.webp");

        assert!(write_updates(&dir, &[(missing, b"new".to_vec())], "hash-new").is_err());
        assert_eq!(stored_probe_hash(&dir), None);
        let _ = fs::remove_dir_all(&dir);
    }
}
