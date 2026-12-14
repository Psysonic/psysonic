use super::*;
use std::sync::atomic::{AtomicU32, Ordering};

/// Fresh, empty directory under the system temp dir, removed on drop.
struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> Self {
        static SEQ: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "psysonic-path-guard-{label}-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn plain_directory_accepts_a_directory() {
    let tmp = TempDir::new("dir-ok");
    assert_eq!(require_plain_directory(tmp.path()), Ok(()));
}

#[test]
fn plain_directory_rejects_files_and_missing_paths() {
    let tmp = TempDir::new("dir-file");
    let file = tmp.path().join("setup.exe");
    std::fs::write(&file, b"x").unwrap();
    assert_eq!(
        require_plain_directory(&file),
        Err("PATH_NOT_A_DIRECTORY".to_string())
    );
    assert_eq!(
        require_plain_directory(&tmp.path().join("missing")),
        Err("PATH_NOT_A_DIRECTORY".to_string())
    );
}

#[test]
fn plain_directory_rejects_package_directories() {
    let tmp = TempDir::new("dir-pkg");
    for name in ["Tool.app", "Thing.BUNDLE", "Installer.pkg"] {
        let dir = tmp.path().join(name);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(
            require_plain_directory(&dir),
            Err("PATH_IS_PACKAGE_DIRECTORY".to_string()),
            "{name}"
        );
    }
    let normal = tmp.path().join("Music.2026");
    std::fs::create_dir_all(&normal).unwrap();
    assert_eq!(require_plain_directory(&normal), Ok(()));
}

#[test]
fn plain_file_name_keeps_only_the_last_component() {
    assert_eq!(
        plain_file_name("Psysonic_1.0.0_x64-setup.exe"),
        Ok("Psysonic_1.0.0_x64-setup.exe".to_string())
    );
    assert_eq!(
        plain_file_name("../../escape.exe"),
        Ok("escape.exe".to_string())
    );
    assert_eq!(
        plain_file_name("dir/sub/name.deb"),
        Ok("name.deb".to_string())
    );
    #[cfg(windows)]
    assert_eq!(
        plain_file_name(r"D:\Downloads\x.msi"),
        Ok("x.msi".to_string())
    );
    #[cfg(unix)]
    assert_eq!(
        plain_file_name("/home/user/x.AppImage"),
        Ok("x.AppImage".to_string())
    );
}

#[test]
fn plain_file_name_rejects_empty_and_dot_names() {
    for name in ["", "  ", ".", "..", "dir/.."] {
        assert_eq!(
            plain_file_name(name),
            Err("FILE_NAME_INVALID".to_string()),
            "{name:?}"
        );
    }
}

#[test]
fn writable_target_requires_absolute_path_and_allowed_extension() {
    let tmp = TempDir::new("write-ext");
    assert_eq!(
        require_writable_file_target(Path::new("relative.log"), &["log"]),
        Err("PATH_NOT_ABSOLUTE".to_string())
    );
    assert_eq!(
        require_writable_file_target(&tmp.path().join("run.bat"), &["log", "txt"]),
        Err("FILE_EXTENSION_NOT_ALLOWED".to_string())
    );
    assert_eq!(
        require_writable_file_target(&tmp.path().join("noext"), &["log"]),
        Err("FILE_EXTENSION_NOT_ALLOWED".to_string())
    );
    assert_eq!(
        require_writable_file_target(&tmp.path().join("a.LOG"), &["log"]),
        Ok(())
    );
}

#[test]
fn writable_target_requires_an_existing_parent_directory() {
    let tmp = TempDir::new("write-parent");
    assert_eq!(
        require_writable_file_target(&tmp.path().join("missing").join("a.log"), &["log"]),
        Err("PARENT_NOT_A_DIRECTORY".to_string())
    );
}

#[test]
fn writable_target_accepts_an_existing_regular_file_but_not_a_directory() {
    let tmp = TempDir::new("write-existing");
    let file = tmp.path().join("old.log");
    std::fs::write(&file, b"x").unwrap();
    assert_eq!(require_writable_file_target(&file, &["log"]), Ok(()));

    let dir = tmp.path().join("folder.log");
    std::fs::create_dir_all(&dir).unwrap();
    assert_eq!(
        require_writable_file_target(&dir, &["log"]),
        Err("TARGET_NOT_A_REGULAR_FILE".to_string())
    );
}

#[test]
fn fresh_target_keeps_a_free_name() {
    let tmp = TempDir::new("fresh-free");
    let target = tmp.path().join("Album.zip");
    assert_eq!(fresh_file_target(&target, &["zip"]), Ok(target));
}

#[test]
fn fresh_target_never_reuses_an_existing_file() {
    let tmp = TempDir::new("fresh-taken");
    let target = tmp.path().join("Album.zip");
    std::fs::write(&target, b"old").unwrap();
    std::fs::write(tmp.path().join("Album (2).zip"), b"old").unwrap();
    assert_eq!(
        fresh_file_target(&target, &["zip"]),
        Ok(tmp.path().join("Album (3).zip"))
    );
    assert_eq!(std::fs::read(&target).unwrap(), b"old");
}

#[test]
fn fresh_target_rejects_other_extensions() {
    let tmp = TempDir::new("fresh-ext");
    assert_eq!(
        fresh_file_target(&tmp.path().join("Album.exe"), &["zip"]),
        Err("FILE_EXTENSION_NOT_ALLOWED".to_string())
    );
}

#[test]
fn file_under_roots_accepts_a_file_inside_a_root() {
    let tmp = TempDir::new("roots-inside");
    let root = tmp.path().join("media").join("library");
    let file = root.join("srv").join("Band").join("01.flac");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, b"x").unwrap();

    let found = existing_file_under_roots(&file, &[tmp.path().join("missing-root"), root]).unwrap();
    assert_eq!(found, Some(file.canonicalize().unwrap()));
}

#[test]
fn file_under_roots_rejects_files_outside_and_dot_dot_escapes() {
    let tmp = TempDir::new("roots-outside");
    let root = tmp.path().join("media").join("cache");
    std::fs::create_dir_all(&root).unwrap();
    let outside = tmp.path().join("important.txt");
    std::fs::write(&outside, b"keep").unwrap();

    assert_eq!(
        existing_file_under_roots(&outside, std::slice::from_ref(&root)),
        Err("PATH_OUTSIDE_ALLOWED_ROOTS".to_string())
    );
    let escaped = root.join("..").join("..").join("important.txt");
    assert_eq!(
        existing_file_under_roots(&escaped, &[root]),
        Err("PATH_OUTSIDE_ALLOWED_ROOTS".to_string())
    );
    assert!(outside.is_file());
}

#[test]
fn file_under_roots_rejects_directories_and_reports_missing_files() {
    let tmp = TempDir::new("roots-dir");
    let root = tmp.path().join("favorites");
    let dir = root.join("srv");
    std::fs::create_dir_all(&dir).unwrap();

    assert_eq!(
        existing_file_under_roots(&dir, std::slice::from_ref(&root)),
        Err("TARGET_NOT_A_REGULAR_FILE".to_string())
    );
    assert_eq!(
        existing_file_under_roots(&dir.join("gone.flac"), &[root]),
        Ok(None)
    );
}

#[cfg(unix)]
#[test]
fn file_under_roots_rejects_a_symlink_pointing_outside() {
    let tmp = TempDir::new("roots-symlink");
    let root = tmp.path().join("library");
    std::fs::create_dir_all(&root).unwrap();
    let outside = tmp.path().join("secret.txt");
    std::fs::write(&outside, b"keep").unwrap();
    let link = root.join("link.flac");
    std::os::unix::fs::symlink(&outside, &link).unwrap();

    assert_eq!(
        existing_file_under_roots(&link, &[root]),
        Err("TARGET_NOT_A_REGULAR_FILE".to_string())
    );
}

#[test]
fn directory_within_roots_checks_canonical_containment() {
    let tmp = TempDir::new("dir-roots");
    let root = tmp.path().join("media").join("library");
    let inside = root.join("srv").join("Band");
    std::fs::create_dir_all(&inside).unwrap();
    let outside = tmp.path().join("elsewhere");
    std::fs::create_dir_all(&outside).unwrap();

    assert!(directory_is_within_roots(
        &inside,
        std::slice::from_ref(&root)
    ));
    assert!(directory_is_within_roots(
        &root,
        std::slice::from_ref(&root)
    ));
    assert!(!directory_is_within_roots(
        &outside,
        std::slice::from_ref(&root)
    ));
    assert!(!directory_is_within_roots(
        &root.join("..").join("..").join("elsewhere"),
        &[root]
    ));
}
