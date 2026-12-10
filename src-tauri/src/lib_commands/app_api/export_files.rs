//! Writes image exports into a folder the user configured earlier (the
//! download folder), without giving the WebView file-system scope there.

use std::path::{Path, PathBuf};

use psysonic_core::path_guard::{fresh_file_target, plain_file_name, require_plain_directory};

const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

/// Saves a PNG as a new file in `folder` and returns its path. The name is
/// reduced to a plain `.png` file name, an existing file is never replaced
/// (a ` (n)` suffix is added instead), and the bytes must be a PNG.
#[tauri::command]
#[specta::specta]
pub(crate) async fn write_export_png(
    folder: String,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_png_into_folder(Path::new(&folder), &file_name, &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
    .map(|path| path.to_string_lossy().into_owned())
}

fn write_png_into_folder(folder: &Path, file_name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    if !bytes.starts_with(PNG_SIGNATURE) {
        return Err("EXPORT_NOT_A_PNG".to_string());
    }
    require_plain_directory(folder)?;
    let target = fresh_file_target(&folder.join(plain_file_name(file_name)?), &["png"])?;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut file, bytes).map_err(|e| e.to_string())?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_bytes() -> Vec<u8> {
        let mut bytes = PNG_SIGNATURE.to_vec();
        bytes.extend_from_slice(b"rest-of-image");
        bytes
    }

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "psysonic-export-png-{label}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_a_new_png_into_the_folder() {
        let dir = temp_dir("new");
        let path = write_png_into_folder(&dir, "psysonic-new-albums-2026-01-01.png", &png_bytes())
            .unwrap();
        assert_eq!(path, dir.join("psysonic-new-albums-2026-01-01.png"));
        assert_eq!(std::fs::read(&path).unwrap(), png_bytes());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn never_replaces_an_existing_file() {
        let dir = temp_dir("existing");
        std::fs::write(dir.join("export.png"), b"old").unwrap();
        let path = write_png_into_folder(&dir, "export.png", &png_bytes()).unwrap();
        assert_eq!(path, dir.join("export (2).png"));
        assert_eq!(std::fs::read(dir.join("export.png")).unwrap(), b"old");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn keeps_the_file_inside_the_folder() {
        let dir = temp_dir("escape");
        let inner = dir.join("inner");
        std::fs::create_dir_all(&inner).unwrap();
        let path = write_png_into_folder(&inner, "../../escaped.png", &png_bytes()).unwrap();
        assert_eq!(path, inner.join("escaped.png"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_other_file_types_and_non_png_bytes() {
        let dir = temp_dir("refuse");
        assert_eq!(
            write_png_into_folder(&dir, "run.bat", &png_bytes()),
            Err("FILE_EXTENSION_NOT_ALLOWED".to_string())
        );
        assert_eq!(
            write_png_into_folder(&dir, "image.png", b"@echo off"),
            Err("EXPORT_NOT_A_PNG".to_string())
        );
        assert_eq!(
            write_png_into_folder(&dir.join("missing"), "image.png", &png_bytes()),
            Err("PATH_NOT_A_DIRECTORY".to_string())
        );
        assert!(std::fs::read_dir(&dir).unwrap().next().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
