//! Checks for file-system paths that arrive from the WebView.
//!
//! Commands that open, write or delete files take paths the frontend computed.
//! These helpers narrow each command to the kind of target it legitimately
//! needs (a directory, a fresh file with a known extension, a file under a
//! known root) so a compromised WebView cannot turn them into "open / write /
//! delete anything". Error strings are stable codes for logs and tests.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

/// Directory extensions that macOS treats as packages: `open` launches them
/// instead of showing their contents. Rejected everywhere so the behaviour of
/// `open_folder` does not depend on the platform.
const PACKAGE_DIR_EXTENSIONS: &[&str] = &[
    "app",
    "appex",
    "bundle",
    "framework",
    "kext",
    "plugin",
    "prefpane",
    "pkg",
    "mpkg",
    "xpc",
    "saver",
    "workflow",
    "action",
    "scptd",
    "qlgenerator",
    "mdimporter",
];

fn has_extension(path: &Path, allowed: &[&str]) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| allowed.iter().any(|a| a.eq_ignore_ascii_case(ext)))
}

/// `path` must be an existing directory that a file manager shows rather than
/// launches. Symlinks to directories are accepted (they are followed).
pub fn require_plain_directory(path: &Path) -> Result<(), String> {
    let meta = std::fs::metadata(path).map_err(|_| "PATH_NOT_A_DIRECTORY".to_string())?;
    if !meta.is_dir() {
        return Err("PATH_NOT_A_DIRECTORY".to_string());
    }
    if has_extension(path, PACKAGE_DIR_EXTENSIONS) {
        return Err("PATH_IS_PACKAGE_DIRECTORY".to_string());
    }
    Ok(())
}

/// Reduces `name` to its last path component, so a name carrying directory
/// separators or `..` cannot escape the directory it is joined onto.
pub fn plain_file_name(name: &str) -> Result<String, String> {
    let file_name = Path::new(name.trim())
        .file_name()
        .and_then(|n| n.to_str())
        .map(str::to_string)
        .ok_or_else(|| "FILE_NAME_INVALID".to_string())?;
    if file_name.is_empty() || file_name == "." || file_name == ".." {
        return Err("FILE_NAME_INVALID".to_string());
    }
    Ok(file_name)
}

/// `path` must be absolute, end in one of `extensions` (case-insensitive), and
/// sit in an existing directory. An existing entry at `path` is accepted only
/// when it is a regular file (never a directory or a symlink).
pub fn require_writable_file_target(path: &Path, extensions: &[&str]) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("PATH_NOT_ABSOLUTE".to_string());
    }
    if !has_extension(path, extensions) {
        return Err("FILE_EXTENSION_NOT_ALLOWED".to_string());
    }
    let parent_is_dir = path
        .parent()
        .and_then(|p| std::fs::metadata(p).ok())
        .is_some_and(|m| m.is_dir());
    if !parent_is_dir {
        return Err("PARENT_NOT_A_DIRECTORY".to_string());
    }
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_file() => Ok(()),
        Ok(_) => Err("TARGET_NOT_A_REGULAR_FILE".to_string()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Like [`require_writable_file_target`], but never reuses an existing entry:
/// when `path` is taken, the first free `stem (n).ext` next to it is returned.
pub fn fresh_file_target(path: &Path, extensions: &[&str]) -> Result<PathBuf, String> {
    require_writable_file_target(path, extensions)?;
    if !entry_exists(path) {
        return Ok(path.to_path_buf());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "PARENT_NOT_A_DIRECTORY".to_string())?;
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "FILE_NAME_INVALID".to_string())?;
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "FILE_EXTENSION_NOT_ALLOWED".to_string())?;
    (2..=999)
        .map(|n| parent.join(format!("{stem} ({n}).{ext}")))
        .find(|candidate| !entry_exists(candidate))
        .ok_or_else(|| "NO_FREE_FILE_NAME".to_string())
}

fn entry_exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

/// `path` must be a regular file (not a symlink) whose canonical location lies
/// strictly inside one of `roots`. Roots that do not exist are skipped.
/// Returns `Ok(None)` when nothing exists at `path`.
pub fn existing_file_under_roots(
    path: &Path,
    roots: &[PathBuf],
) -> Result<Option<PathBuf>, String> {
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if !meta.file_type().is_file() {
        return Err("TARGET_NOT_A_REGULAR_FILE".to_string());
    }
    let canonical = path.canonicalize().map_err(|e| e.to_string())?;
    if canonical_is_inside_any(&canonical, roots) {
        Ok(Some(canonical))
    } else {
        Err("PATH_OUTSIDE_ALLOWED_ROOTS".to_string())
    }
}

/// True when the existing directory `dir` lies inside (or is) one of `roots`.
pub fn directory_is_within_roots(dir: &Path, roots: &[PathBuf]) -> bool {
    let Ok(canonical) = dir.canonicalize() else {
        return false;
    };
    roots
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .any(|root| canonical.starts_with(root))
}

fn canonical_is_inside_any(canonical: &Path, roots: &[PathBuf]) -> bool {
    roots
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .any(|root| canonical != root && canonical.starts_with(&root))
}

#[cfg(test)]
#[path = "path_guard_tests.rs"]
mod tests;
