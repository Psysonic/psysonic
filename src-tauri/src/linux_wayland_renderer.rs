//! Restart-only, explicitly confirmed NVIDIA/Wayland renderer trial.
//! The standalone file is readable before GTK; no general settings are rewritten.

#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NvidiaWaylandRendererStatus {
    pub available: bool,
    pub enabled: bool,
    pub active: bool,
    pub confirmation_required: bool,
    pub recovered: bool,
    /// Remaining visible confirmation time; null until confirmation begins.
    pub trial_remaining_ms: Option<u32>,
}

#[cfg(target_os = "linux")]
mod linux {
    use super::NvidiaWaylandRendererStatus;
    use std::ffi::OsString;
    use std::fs::{self, File, OpenOptions};
    use std::io::{self, Write};
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::{Condvar, Mutex, OnceLock};
    use std::time::{Duration, Instant};

    const FILE: &str = "nvidia_wayland_renderer";
    const STARTUP_TIMEOUT: Duration = Duration::from_secs(45);
    const TRIAL_TIMEOUT: Duration = Duration::from_secs(15);

    struct RendererEnvironment([(&'static str, Option<OsString>); 3]);

    impl RendererEnvironment {
        fn capture(mut get: impl FnMut(&str) -> Option<OsString>) -> Self {
            Self(
                [
                    "WEBKIT_DISABLE_DMABUF_RENDERER",
                    "__NV_DISABLE_EXPLICIT_SYNC",
                    "GDK_BACKEND",
                ]
                .map(|key| (key, get(key))),
            )
        }

        fn restore(&self, command: &mut Command) {
            for (key, value) in &self.0 {
                if let Some(value) = value {
                    command.env(key, value);
                } else {
                    command.env_remove(key);
                }
            }
        }

        fn command(&self, binary: &Path, args: &[OsString]) -> Result<Command, String> {
            if !binary.is_absolute() {
                return Err("Cannot restart without an absolute current binary path".into());
            }
            let mut command = Command::new(binary);
            command.args(args.iter().skip(1));
            self.restore(&mut command);
            Ok(command)
        }
    }

    static INITIAL_ENVIRONMENT: OnceLock<RendererEnvironment> = OnceLock::new();

    /// Call from main before any startup quirk changes the environment.
    pub fn capture_startup_environment() {
        INITIAL_ENVIRONMENT
            .get_or_init(|| RendererEnvironment::capture(|key| std::env::var_os(key)));
    }

    #[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
    enum Preference {
        #[default]
        Disabled,
        Trial,
        Pending,
        Confirmed,
        Recovered,
    }

    impl Preference {
        fn enabled(self) -> bool {
            matches!(self, Self::Trial | Self::Pending | Self::Confirmed)
        }

        fn text(self) -> &'static str {
            match self {
                Self::Disabled => "disabled-v1\n",
                Self::Trial => "trial-v1\n",
                Self::Pending => "pending-v1\n",
                Self::Confirmed => "confirmed-v1\n",
                Self::Recovered => "recovered-v1\n",
            }
        }
    }

    fn read(dir: &Path) -> io::Result<Preference> {
        match fs::read(dir.join(FILE)) {
            Ok(bytes) => Ok(match bytes.as_slice() {
                b"disabled-v1\n" => Preference::Disabled,
                b"trial-v1\n" => Preference::Trial,
                b"pending-v1\n" => Preference::Pending,
                b"confirmed-v1\n" => Preference::Confirmed,
                // Truncated, unknown or future formats must never opt in.
                _ => Preference::Recovered,
            }),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Preference::Disabled),
            Err(e) => Err(e),
        }
    }

    fn write(dir: &Path, preference: Preference) -> io::Result<()> {
        let tmp = dir.join(format!("{FILE}.tmp"));
        let result = (|| {
            let mut file = File::create(&tmp)?;
            file.write_all(preference.text().as_bytes())?;
            file.sync_all()?;
            fs::rename(&tmp, dir.join(FILE))?;
            File::open(dir)?.sync_all()
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
        }
        result
    }

    fn directory() -> Result<PathBuf, String> {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| {
                std::env::var_os("HOME")
                    .map(PathBuf::from)
                    .filter(|p| p.is_absolute())
                    .map(|p| p.join(".config"))
            })
            .ok_or("Cannot locate the application config directory")?;
        let config: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tauri.conf.json"
        )))
        .map_err(|e| e.to_string())?;
        let id = config["identifier"]
            .as_str()
            .ok_or("Missing app identifier")?;
        Ok(base.join(id))
    }

    // Kept open for the entire process, including the gap before Tauri claims
    // its D-Bus name. A secondary launch must not recover a live primary's trial.
    fn lock(dir: &Path) -> Result<File, String> {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(dir.join(format!("{FILE}.lock")))
            .map_err(|e| e.to_string())?;
        file.try_lock()
            .map_err(|e| format!("Renderer preference is in use: {e}"))?;
        Ok(file)
    }

    #[derive(Default)]
    pub(super) struct Runtime {
        dir: Option<PathBuf>,
        _lock: Option<File>,
        available: bool,
        active: bool,
        trial: bool,
        trial_deadline: Option<Instant>,
        confirmation_started: bool,
        pending_restart: Option<Command>,
    }

    impl Runtime {
        fn status(&self) -> Result<NvidiaWaylandRendererStatus, String> {
            self.status_at(Instant::now())
        }

        fn status_at(&self, now: Instant) -> Result<NvidiaWaylandRendererStatus, String> {
            let pref = self
                .dir
                .as_deref()
                .map(read)
                .transpose()
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
            Ok(NvidiaWaylandRendererStatus {
                available: self.available,
                enabled: pref.enabled(),
                active: self.active,
                confirmation_required: self.trial,
                recovered: pref == Preference::Recovered,
                trial_remaining_ms: self
                    .trial_deadline
                    .filter(|_| self.confirmation_started)
                    .map(|deadline| deadline.saturating_duration_since(now).as_millis() as u32),
            })
        }

        fn set(&self, enabled: bool) -> Result<NvidiaWaylandRendererStatus, String> {
            if self.pending_restart.is_some() {
                return Err("Renderer restart is already pending".into());
            }
            let dir = self
                .dir
                .as_deref()
                .ok_or("Renderer preference is unavailable")?;
            if self._lock.is_none() {
                return Err("Renderer preference is in use by another process".into());
            }
            let pref = read(dir).map_err(|e| e.to_string())?;
            // Disabling does not make the running trial renderer safe. Keep its
            // deadline, and do not let re-enabling schedule a fresh trial loop.
            if self.trial && enabled && pref != Preference::Pending {
                return Err("Restart in compatibility mode before enabling another trial".into());
            }
            if enabled && !self.available {
                return Err("Requires native GDK Wayland, a primary NVIDIA GPU using the nvidia driver, and no renderer environment overrides".into());
            }
            if !enabled || !pref.enabled() {
                write(
                    dir,
                    if enabled {
                        Preference::Trial
                    } else {
                        Preference::Disabled
                    },
                )
                .map_err(|e| e.to_string())?;
            }
            self.status()
        }

        fn confirm(&mut self) -> Result<NvidiaWaylandRendererStatus, String> {
            self.confirm_at(Instant::now())
        }

        fn confirm_at(&mut self, now: Instant) -> Result<NvidiaWaylandRendererStatus, String> {
            if self.pending_restart.is_some() {
                return Err("Renderer restart is already pending".into());
            }
            let dir = self
                .dir
                .as_deref()
                .ok_or("Renderer preference is unavailable")?;
            if !self.active
                || !self.trial
                || !self.confirmation_started
                || self._lock.is_none()
                || self.trial_deadline.is_some_and(|deadline| now >= deadline)
                || read(dir).map_err(|e| e.to_string())? != Preference::Pending
            {
                return Err(
                    "No active renderer trial to confirm; restart after enabling it".into(),
                );
            }
            write(dir, Preference::Confirmed).map_err(|e| e.to_string())?;
            self.trial = false;
            self.trial_deadline = None;
            self.confirmation_started = false;
            self.status()
        }

        fn arm_trial(&mut self, now: Instant) -> Result<Option<Instant>, String> {
            if !self.active
                || !self.trial
                || self.trial_deadline.is_some()
                || self.pending_restart.is_some()
                || self._lock.is_none()
            {
                return Ok(None);
            }
            let dir = self
                .dir
                .as_deref()
                .ok_or("Renderer preference is unavailable")?;
            if read(dir).map_err(|e| e.to_string())? != Preference::Pending {
                return Ok(None);
            }
            let deadline = now + STARTUP_TIMEOUT;
            self.trial_deadline = Some(deadline);
            Ok(Some(deadline))
        }

        fn start_watchdog(
            &mut self,
            now: Instant,
            spawn: impl FnOnce() -> Result<(), String>,
        ) -> Result<(), String> {
            if self.arm_trial(now)?.is_none() {
                return Ok(());
            }
            if let Err(error) = spawn() {
                // setup propagates this error and aborts startup. Persist the
                // safe next launch even when the native worker could not start.
                let dir = self
                    .dir
                    .as_deref()
                    .ok_or("Renderer preference is unavailable")?;
                write(dir, Preference::Recovered)
                    .map_err(|e| format!("{error}; renderer recovery failed: {e}"))?;
                self.trial = false;
                self.trial_deadline = None;
                return Err(error);
            }
            Ok(())
        }

        fn begin_confirmation_at(
            &mut self,
            now: Instant,
        ) -> Result<NvidiaWaylandRendererStatus, String> {
            if self.pending_restart.is_some() {
                return Err("Renderer restart is already pending".into());
            }
            if !self.trial {
                return self.status_at(now);
            }
            // A delayed IPC cannot revive an expired startup/confirmation
            // deadline, even if the worker has not acquired the mutex yet.
            if !self.active
                || self._lock.is_none()
                || self.trial_deadline.is_none_or(|deadline| now >= deadline)
            {
                return Err("No active renderer trial to begin confirmation".into());
            }
            if !self.confirmation_started {
                let dir = self
                    .dir
                    .as_deref()
                    .ok_or("Renderer preference is unavailable")?;
                if read(dir).map_err(|e| e.to_string())? != Preference::Pending {
                    return Err("No pending renderer trial to begin confirmation".into());
                }
                // Replace, rather than cap at, the startup watchdog. A slow
                // frontend still receives one full visible 15-second window.
                self.trial_deadline = Some(now + TRIAL_TIMEOUT);
                self.confirmation_started = true;
            }
            self.status_at(now)
        }

        fn reject_trial(&mut self, command: Command) -> Result<(), String> {
            if !self.active || !self.trial || self.pending_restart.is_some() || self._lock.is_none()
            {
                return Err("No active renderer trial to reject".into());
            }
            let dir = self
                .dir
                .as_deref()
                .ok_or("Renderer preference is unavailable")?;
            // Commit the safe next launch before requesting exit, including if
            // Settings disabled the preference while the trial was running.
            write(dir, Preference::Recovered).map_err(|e| e.to_string())?;
            self.pending_restart = Some(command);
            self.trial = false;
            self.trial_deadline = None;
            self.confirmation_started = false;
            Ok(())
        }

        fn expire_trial(&mut self, now: Instant, command: Command) -> Result<bool, String> {
            if !self.trial_deadline.is_some_and(|deadline| now >= deadline) {
                return Ok(false);
            }
            self.reject_trial(command)?;
            Ok(true)
        }

        fn queue_restart(&mut self, command: Command) -> Result<(), String> {
            let status = self.status()?;
            if self._lock.is_none() || !status.available || status.enabled == status.active {
                return Err("No available renderer change to restart for".into());
            }
            if self.pending_restart.is_some() {
                return Err("Renderer restart is already pending".into());
            }
            self.pending_restart = Some(command);
            self.trial = false;
            self.trial_deadline = None;
            self.confirmation_started = false;
            Ok(())
        }

        fn take_restart(&mut self) -> Option<Command> {
            let command = self.pending_restart.take();
            if command.is_some() {
                // OpenOptions uses CLOEXEC, but explicitly drop our only lock
                // handle too: no cloned app state should retain it across exec.
                self._lock.take();
            }
            command
        }
    }

    pub(super) fn runtime() -> &'static Mutex<Runtime> {
        static RUNTIME: OnceLock<Mutex<Runtime>> = OnceLock::new();
        RUNTIME.get_or_init(|| Mutex::new(Runtime::default()))
    }

    fn trial_wakeup() -> &'static Condvar {
        static WAKEUP: Condvar = Condvar::new();
        &WAKEUP
    }

    fn renderer_override(present: impl Fn(&str) -> bool, egl: Option<&std::ffi::OsStr>) -> bool {
        // An explicit native Wayland EGL platform agrees with the trial. An
        // X11, offscreen, or otherwise different backend still takes precedence.
        if egl.is_some_and(|platform| platform != "wayland") {
            return true;
        }
        [
            "PSYSONIC_WEBKIT_GPU_ACCEL",
            "WEBKIT_DISABLE_DMABUF_RENDERER",
            "__NV_DISABLE_EXPLICIT_SYNC",
            "WEBKIT_DISABLE_COMPOSITING_MODE",
            "LIBGL_ALWAYS_SOFTWARE",
        ]
        .iter()
        .any(|key| present(key))
    }

    fn has_renderer_override() -> bool {
        renderer_override(
            |key| std::env::var_os(key).is_some(),
            std::env::var_os("EGL_PLATFORM").as_deref(),
        )
    }

    fn native_wayland(gdk: Option<&str>, session: Option<&str>, socket: bool) -> bool {
        socket
            && match gdk {
                // Reject fallback lists: GDK could otherwise select X11 instead.
                Some(backend) => backend.trim() == "wayland",
                None => session != Some("x11"),
            }
    }

    fn available() -> bool {
        use std::os::unix::fs::FileTypeExt;
        let gdk = std::env::var_os("GDK_BACKEND");
        if gdk.as_ref().is_some_and(|v| v.to_str().is_none()) {
            return false;
        }
        let socket = std::env::var_os("WAYLAND_DISPLAY")
            .and_then(|display| {
                let path = PathBuf::from(display);
                if path.is_absolute() {
                    Some(path)
                } else {
                    std::env::var_os("XDG_RUNTIME_DIR").map(|dir| PathBuf::from(dir).join(path))
                }
            })
            .is_some_and(|p| fs::metadata(p).is_ok_and(|m| m.file_type().is_socket()));
        native_wayland(
            gdk.as_ref().and_then(|v| v.to_str()),
            std::env::var("XDG_SESSION_TYPE").ok().as_deref(),
            socket,
        ) && !has_renderer_override()
            // Reuse the quirk's proprietary-primary GPU detection; leave alone
            // EGL/Wayland paths that it already considers healthy.
            && !matches!(
                webkit2gtk_nvidia_quirk::needs_workaround(),
                webkit2gtk_nvidia_quirk::WorkaroundKind::None
            )
    }

    fn start(dir: PathBuf, available: bool, normal_gui: bool) -> Result<Runtime, String> {
        let guard = lock(&dir)?;
        let pref = read(&dir).map_err(|e| e.to_string())?;
        let next = match pref {
            Preference::Pending if normal_gui => Preference::Recovered,
            Preference::Trial if normal_gui && available => Preference::Pending,
            _ => pref,
        };
        // The durable pending marker MUST precede any unsafe renderer startup.
        if next != pref {
            write(&dir, next).map_err(|e| e.to_string())?;
        }
        let trial = normal_gui && available && pref == Preference::Trial;
        Ok(Runtime {
            dir: Some(dir),
            _lock: Some(guard),
            available,
            active: trial || (available && pref == Preference::Confirmed),
            trial,
            trial_deadline: None,
            confirmation_started: false,
            pending_restart: None,
        })
    }

    /// Called only from main, before GTK/WebKit and before app worker threads.
    pub fn prepare_startup(normal_gui: bool) -> bool {
        let result = (|| {
            let dir = directory()?;
            // Also covers older binaries that do not yet hold our file lock.
            if crate::cli::linux_is_primary_instance_running()? {
                return Err("A primary instance is already running".into());
            }
            start(dir, available(), normal_gui)
        })();
        match result {
            Ok(state) => {
                let active = state.active;
                *runtime().lock().unwrap_or_else(|e| e.into_inner()) = state;
                if active {
                    // Pin only an opted-in startup: never let it fall back to X11.
                    if std::env::var_os("GDK_BACKEND").is_none() {
                        std::env::set_var("GDK_BACKEND", "wayland");
                    }
                    std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
                }
                active
            }
            Err(error) => {
                eprintln!("[psysonic] NVIDIA Wayland trial not applied: {error}");
                false
            }
        }
    }

    pub fn reset() -> Result<(), String> {
        reset_at(&directory()?)
    }

    fn reset_at(dir: &Path) -> Result<(), String> {
        let _lock = lock(dir)?;
        write(dir, Preference::Disabled).map_err(|e| e.to_string())
    }

    pub(super) fn get() -> Result<NvidiaWaylandRendererStatus, String> {
        runtime().lock().map_err(|e| e.to_string())?.status()
    }
    pub(super) fn set(enabled: bool) -> Result<NvidiaWaylandRendererStatus, String> {
        runtime().lock().map_err(|e| e.to_string())?.set(enabled)
    }
    pub(super) fn confirm() -> Result<NvidiaWaylandRendererStatus, String> {
        let status = runtime().lock().map_err(|e| e.to_string())?.confirm()?;
        trial_wakeup().notify_one();
        Ok(status)
    }
    pub(super) fn begin_confirmation() -> Result<NvidiaWaylandRendererStatus, String> {
        let status = runtime()
            .lock()
            .map_err(|e| e.to_string())?
            .begin_confirmation_at(Instant::now())?;
        trial_wakeup().notify_one();
        Ok(status)
    }

    fn restart_command(app: &tauri::AppHandle) -> Result<Command, String> {
        use tauri::Manager;
        let initial = INITIAL_ENVIRONMENT
            .get()
            .ok_or("Initial renderer environment was not captured")?;
        let env = app.env();
        // The trusted Tauri Env handles AppImage identity; no IPC path or argv.
        let binary = tauri::process::current_binary(&env).map_err(|e| e.to_string())?;
        initial.command(&binary, &env.args_os)
    }

    fn wait_for_trial_timeout(
        runtime: &Mutex<Runtime>,
        wakeup: &Condvar,
        command: Command,
    ) -> Result<bool, String> {
        let mut state = runtime.lock().map_err(|e| e.to_string())?;
        loop {
            let Some(deadline) = state.trial_deadline else {
                return Ok(false);
            };
            let now = Instant::now();
            if now >= deadline {
                return state.expire_trial(now, command);
            }
            // Recheck the effective deadline after notifications, old deadline
            // expiry and spurious wakes. Begin can shorten OR extend it once.
            state = wakeup
                .wait_timeout(state, deadline.saturating_duration_since(now))
                .map_err(|e| e.to_string())?
                .0;
        }
    }

    /// Startup watchdog, armed once in setup even if JavaScript never loads.
    pub fn arm_trial_timeout(app: tauri::AppHandle) -> Result<(), String> {
        // Keep the lock through spawning: setup cannot create two workers and a
        // confirmation cannot begin before its recovery worker exists.
        runtime()
            .lock()
            .map_err(|e| e.to_string())?
            .start_watchdog(Instant::now(), || {
                let command = restart_command(&app)?;
                std::thread::Builder::new()
                    .name("renderer-trial-timeout".into())
                    .spawn(move || {
                        match wait_for_trial_timeout(runtime(), trial_wakeup(), command) {
                            Ok(true) => app.exit(0),
                            Ok(false) => {}
                            Err(error) => {
                                eprintln!("[psysonic] Renderer trial recovery failed: {error}");
                                // Never exec without a durable safe marker. Pending
                                // still provides emergency fallback on next start.
                                app.exit(1);
                            }
                        }
                    })
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })
    }

    pub(super) fn reject(app: tauri::AppHandle) -> Result<(), String> {
        let command = restart_command(&app)?;
        runtime()
            .lock()
            .map_err(|e| e.to_string())?
            .reject_trial(command)?;
        trial_wakeup().notify_one();
        app.exit(0);
        Ok(())
    }

    pub(super) fn restart(app: tauri::AppHandle) -> Result<(), String> {
        let command = restart_command(&app)?;
        runtime()
            .lock()
            .map_err(|e| e.to_string())?
            .queue_restart(command)?;
        trial_wakeup().notify_one();
        app.exit(0);
        Ok(())
    }

    /// Only called after run_return has delivered Exit and completed cleanup.
    pub fn exec_pending_restart(exit_code: i32) -> ! {
        use std::os::unix::process::CommandExt;
        if exit_code != 0 {
            std::process::exit(exit_code);
        }
        let command = {
            match runtime().lock() {
                Ok(mut state) => state.take_restart(),
                Err(error) => {
                    eprintln!("[psysonic] Renderer restart state unavailable: {error}");
                    std::process::exit(1);
                }
            }
        };
        if let Some(mut command) = command {
            // Only child-command overrides: never mutate multithreaded env.
            let error = command.exec();
            eprintln!("[psysonic] Renderer restart failed: {error}");
            std::process::exit(1);
        }
        std::process::exit(exit_code);
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::sync::atomic::{AtomicU64, Ordering};

        struct TestDir(PathBuf);
        impl TestDir {
            fn new() -> Self {
                static ID: AtomicU64 = AtomicU64::new(0);
                let dir = std::env::temp_dir().join(format!(
                    "psy-renderer-{}-{}",
                    std::process::id(),
                    ID.fetch_add(1, Ordering::Relaxed)
                ));
                fs::create_dir_all(&dir).unwrap();
                Self(dir)
            }
        }
        impl Drop for TestDir {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }

        #[test]
        fn restart_removes_app_overrides_without_changing_other_environment() {
            let initial = RendererEnvironment::capture(|_| None);
            let mut command = Command::new("/test/psysonic");
            command
                .env("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
                .env("__NV_DISABLE_EXPLICIT_SYNC", "1")
                .env("GDK_BACKEND", "wayland")
                .env("PSYSONIC_WEBKIT_GPU_ACCEL", "external");
            initial.restore(&mut command);
            let env: std::collections::BTreeMap<_, _> = command.get_envs().collect();
            for key in [
                "WEBKIT_DISABLE_DMABUF_RENDERER",
                "__NV_DISABLE_EXPLICIT_SYNC",
                "GDK_BACKEND",
            ] {
                assert_eq!(env[std::ffi::OsStr::new(key)], None);
            }
            assert_eq!(
                env[std::ffi::OsStr::new("PSYSONIC_WEBKIT_GPU_ACCEL")],
                Some(std::ffi::OsStr::new("external"))
            );
        }

        #[test]
        fn restart_preserves_external_values_binary_identity_and_flags_verbatim() {
            use std::os::unix::ffi::OsStringExt;
            let value = OsString::from_vec(b"external-\xff".to_vec());
            let initial = RendererEnvironment::capture(|_| Some(value.clone()));
            let binary = Path::new("/test/My Player.AppImage");
            let args = [
                "old-argv0",
                "--minimized",
                "argument with spaces",
                "--literal=$HOME",
            ]
            .map(OsString::from);
            let command = initial.command(binary, &args).unwrap();
            assert_eq!(command.get_program(), binary.as_os_str());
            assert_eq!(
                command.get_args().collect::<Vec<_>>(),
                args[1..].iter().map(|s| s.as_os_str()).collect::<Vec<_>>()
            );
            for (_, restored) in command.get_envs() {
                assert_eq!(restored, Some(value.as_os_str()));
            }
            assert!(initial.command(Path::new("psysonic"), &args).is_err());
        }

        #[test]
        fn restart_is_explicit_single_pending_and_releases_renderer_lock() {
            let dir = TestDir::new();
            let mut state = start(dir.0.clone(), true, true).unwrap();
            assert!(state.pending_restart.is_none());
            assert!(state.queue_restart(Command::new("/test/psysonic")).is_err());
            state.set(true).unwrap();
            state.queue_restart(Command::new("/test/psysonic")).unwrap();
            assert!(state.queue_restart(Command::new("/test/psysonic")).is_err());
            assert!(state.set(false).is_err());
            assert!(state.confirm().is_err());
            assert!(lock(&dir.0).is_err());
            assert!(state.take_restart().is_some());
            assert!(state.take_restart().is_none());
            // Even while the old Runtime still exists, exec can acquire the lock.
            let next = start(dir.0.clone(), true, true).unwrap();
            assert!(next.active);
            assert!(next.pending_restart.is_none());
        }

        #[test]
        fn restart_disable_works_but_unavailable_and_unlocked_states_fail_closed() {
            let dir = TestDir::new();
            write(&dir.0, Preference::Confirmed).unwrap();
            let mut state = start(dir.0.clone(), true, true).unwrap();
            assert!(state.queue_restart(Command::new("/test/psysonic")).is_err());
            state.set(false).unwrap();
            state.available = false;
            assert!(state.queue_restart(Command::new("/test/psysonic")).is_err());
            state.available = true;
            state.queue_restart(Command::new("/test/psysonic")).unwrap();
            state.take_restart().unwrap();
            assert!(state.queue_restart(Command::new("/test/psysonic")).is_err());
        }

        fn trial(dir: &TestDir) -> Runtime {
            write(&dir.0, Preference::Trial).unwrap();
            start(dir.0.clone(), true, true).unwrap()
        }

        fn restart_command_for_test() -> Command {
            Command::new("/test/psysonic")
        }

        fn begin_trial(state: &mut Runtime, now: Instant) -> Instant {
            state.arm_trial(now).unwrap();
            state.begin_confirmation_at(now).unwrap();
            state.trial_deadline.unwrap()
        }

        #[test]
        fn startup_watchdog_allows_45_seconds_without_frontend() {
            let dir = TestDir::new();
            let mut state = trial(&dir);
            let now = Instant::now();
            let deadline = state.arm_trial(now).unwrap().unwrap();
            assert_eq!(deadline, now + Duration::from_secs(45));
            // A settings getter must neither expose a visible countdown nor
            // consume the startup grace period.
            assert_eq!(state.status_at(now).unwrap().trial_remaining_ms, None);
            assert_eq!(state.status_at(deadline).unwrap().trial_remaining_ms, None);
            assert_eq!(state.trial_deadline, Some(deadline));
            assert!(!state
                .expire_trial(
                    deadline - Duration::from_nanos(1),
                    restart_command_for_test()
                )
                .unwrap());
            assert!(state
                .expire_trial(deadline, restart_command_for_test())
                .unwrap());
            assert_eq!(read(&dir.0).unwrap(), Preference::Recovered);
            assert!(!state
                .expire_trial(deadline, restart_command_for_test())
                .unwrap());
            assert!(state.take_restart().is_some());
            assert!(state.take_restart().is_none());
        }

        #[test]
        fn begin_shortens_or_extends_startup_once_without_spawning_another_worker() {
            for frontend_delay in [5, 40] {
                let dir = TestDir::new();
                let mut state = trial(&dir);
                let now = Instant::now();
                let mut spawns = 0;
                state
                    .start_watchdog(now, || {
                        spawns += 1;
                        Ok(())
                    })
                    .unwrap();
                let startup = state.trial_deadline.unwrap();
                assert!(state.confirm_at(now).is_err());
                let visible = now + Duration::from_secs(frontend_delay);
                let status = state.begin_confirmation_at(visible).unwrap();
                let deadline = visible + Duration::from_secs(15);
                assert_eq!(status.trial_remaining_ms, Some(15_000));
                assert_eq!(state.trial_deadline, Some(deadline));
                let repeated = visible + Duration::from_secs(2);
                assert_eq!(
                    state
                        .begin_confirmation_at(repeated)
                        .unwrap()
                        .trial_remaining_ms,
                    Some(13_000)
                );
                assert_eq!(
                    state.status_at(repeated).unwrap().trial_remaining_ms,
                    Some(13_000)
                );
                state
                    .start_watchdog(repeated, || {
                        spawns += 1;
                        Ok(())
                    })
                    .unwrap();
                assert_eq!(spawns, 1);
                assert_eq!(state.trial_deadline, Some(deadline));
                if startup < deadline {
                    // The worker's original wakeup must not expire an extension.
                    assert!(!state
                        .expire_trial(startup, restart_command_for_test())
                        .unwrap());
                }
                assert!(state
                    .expire_trial(deadline, restart_command_for_test())
                    .unwrap());
                assert!(state.begin_confirmation_at(deadline).is_err());
                assert!(state.confirm_at(deadline).is_err());
                assert!(state.reject_trial(restart_command_for_test()).is_err());
                assert!(!state
                    .expire_trial(deadline, restart_command_for_test())
                    .unwrap());
                assert!(state.take_restart().is_some());
                assert!(state.take_restart().is_none());
            }
        }

        #[test]
        fn begin_cannot_revive_expired_deadlines_even_before_worker_runs() {
            let dir = TestDir::new();
            let mut state = trial(&dir);
            let now = Instant::now();
            let startup = state.arm_trial(now).unwrap().unwrap();
            assert!(state.begin_confirmation_at(startup).is_err());
            assert_eq!(state.trial_deadline, Some(startup));
            assert_eq!(state.status_at(startup).unwrap().trial_remaining_ms, None);
            let deadline = begin_trial(&mut state, startup - Duration::from_secs(1));
            assert!(state.begin_confirmation_at(deadline).is_err());
            assert_eq!(state.trial_deadline, Some(deadline));
            assert!(state
                .expire_trial(deadline, restart_command_for_test())
                .unwrap());
        }

        #[test]
        fn begin_and_startup_expiry_cannot_queue_two_restarts_in_either_lock_order() {
            for begin_first in [true, false] {
                let dir = TestDir::new();
                let mut state = trial(&dir);
                let now = Instant::now();
                let startup = state.arm_trial(now).unwrap().unwrap();
                let visible = startup - Duration::from_secs(5);
                if begin_first {
                    state.begin_confirmation_at(visible).unwrap();
                    assert!(!state
                        .expire_trial(startup, restart_command_for_test())
                        .unwrap());
                    assert!(state
                        .expire_trial(visible + TRIAL_TIMEOUT, restart_command_for_test())
                        .unwrap());
                } else {
                    assert!(state
                        .expire_trial(startup, restart_command_for_test())
                        .unwrap());
                    assert!(state.begin_confirmation_at(visible).is_err());
                }
                assert_eq!(read(&dir.0).unwrap(), Preference::Recovered);
                assert!(state.take_restart().is_some());
                assert!(state.take_restart().is_none());
            }
        }

        #[test]
        fn worker_start_failure_aborts_setup_with_safe_recovery_or_pending_fallback() {
            for recovery_write_fails in [false, true] {
                let dir = TestDir::new();
                let mut state = trial(&dir);
                if recovery_write_fails {
                    fs::create_dir(dir.0.join(format!("{FILE}.tmp"))).unwrap();
                }
                let now = Instant::now();
                let error = state
                    .start_watchdog(now, || Err("simulated spawn failure".into()))
                    .unwrap_err();
                assert!(error.contains("simulated spawn failure"));
                assert!(state.pending_restart.is_none());
                assert!(state.confirm_at(now).is_err());
                assert_eq!(
                    read(&dir.0).unwrap(),
                    if recovery_write_fails {
                        Preference::Pending
                    } else {
                        Preference::Recovered
                    }
                );
                // setup must stop on either error; a later launch stays safe.
                drop(state);
                if recovery_write_fails {
                    fs::remove_dir(dir.0.join(format!("{FILE}.tmp"))).unwrap();
                }
                assert!(!start(dir.0.clone(), true, true).unwrap().active);
            }
        }

        #[test]
        fn native_worker_wakes_on_changed_deadline_or_resolution() {
            use std::sync::{mpsc, Arc};
            for resolution in ["timeout", "save", "cancel", "restart"] {
                let dir = TestDir::new();
                let mut state = trial(&dir);
                let now = Instant::now();
                // A slow frontend extends the original startup deadline.
                state.arm_trial(now - Duration::from_secs(40)).unwrap();
                state.begin_confirmation_at(now).unwrap();
                let shared = Arc::new((Mutex::new(state), Condvar::new()));
                let worker_state = shared.clone();
                let (sender, receiver) = mpsc::channel();
                let worker = std::thread::spawn(move || {
                    sender
                        .send(wait_for_trial_timeout(
                            &worker_state.0,
                            &worker_state.1,
                            restart_command_for_test(),
                        ))
                        .unwrap();
                });
                {
                    let mut state = shared.0.lock().unwrap();
                    match resolution {
                        "timeout" => state.trial_deadline = Some(Instant::now()),
                        "save" => {
                            state.confirm_at(now).unwrap();
                        }
                        "cancel" => state.reject_trial(restart_command_for_test()).unwrap(),
                        "restart" => {
                            state.set(false).unwrap();
                            state.queue_restart(restart_command_for_test()).unwrap();
                        }
                        _ => unreachable!(),
                    }
                    shared.1.notify_one();
                }
                let expired = receiver
                    .recv_timeout(Duration::from_secs(2))
                    .unwrap()
                    .unwrap();
                worker.join().unwrap();
                assert_eq!(expired, resolution == "timeout");
                let mut state = shared.0.lock().unwrap();
                assert_eq!(state.pending_restart.is_some(), resolution != "save");
                assert!(!state
                    .expire_trial(now + Duration::from_secs(60), restart_command_for_test())
                    .unwrap());
                assert_eq!(state.take_restart().is_some(), resolution != "save");
                assert!(state.take_restart().is_none());
            }
        }

        #[test]
        fn trial_deadline_is_monotonic_armed_once_and_recovers_without_a_loop() {
            let dir = TestDir::new();
            let mut state = trial(&dir);
            let now = Instant::now();
            assert_eq!(state.status_at(now).unwrap().trial_remaining_ms, None);
            let deadline = begin_trial(&mut state, now);
            assert_eq!(deadline, now + Duration::from_secs(15));
            assert!(state
                .arm_trial(now + Duration::from_secs(5))
                .unwrap()
                .is_none());
            assert_eq!(
                state.status_at(now).unwrap().trial_remaining_ms,
                Some(15_000)
            );
            assert_eq!(
                state
                    .status_at(now + Duration::from_millis(6_750))
                    .unwrap()
                    .trial_remaining_ms,
                Some(8_250)
            );
            assert!(!state
                .expire_trial(
                    deadline - Duration::from_nanos(1),
                    restart_command_for_test()
                )
                .unwrap());
            assert_eq!(
                state.status_at(deadline).unwrap().trial_remaining_ms,
                Some(0)
            );
            assert!(state
                .expire_trial(deadline, restart_command_for_test())
                .unwrap());
            assert_eq!(read(&dir.0).unwrap(), Preference::Recovered);
            assert!(!state.status().unwrap().confirmation_required);
            assert_eq!(state.status().unwrap().trial_remaining_ms, None);
            assert!(state.confirm_at(deadline).is_err());
            assert!(state.reject_trial(restart_command_for_test()).is_err());
            state.take_restart().unwrap();
            let mut next = start(dir.0.clone(), true, true).unwrap();
            assert!(!next.active);
            assert!(next.status().unwrap().recovered);
            assert!(next.arm_trial(deadline).unwrap().is_none());
            assert!(next.pending_restart.is_none());
        }

        #[test]
        fn confirmation_before_deadline_cancels_timeout_but_expired_confirmation_cannot_win() {
            for confirm_first in [true, false] {
                let dir = TestDir::new();
                let mut state = trial(&dir);
                let deadline = begin_trial(&mut state, Instant::now());
                if confirm_first {
                    state
                        .confirm_at(deadline - Duration::from_nanos(1))
                        .unwrap();
                    assert!(!state
                        .expire_trial(deadline, restart_command_for_test())
                        .unwrap());
                    assert!(state.reject_trial(restart_command_for_test()).is_err());
                    assert_eq!(read(&dir.0).unwrap(), Preference::Confirmed);
                    assert!(state.arm_trial(deadline).unwrap().is_none());
                    assert!(state.pending_restart.is_none());
                } else {
                    // Even a delayed worker cannot let a late Save win.
                    assert!(state.confirm_at(deadline).is_err());
                    assert_eq!(read(&dir.0).unwrap(), Preference::Pending);
                    assert!(state
                        .expire_trial(deadline, restart_command_for_test())
                        .unwrap());
                    assert!(state.confirm_at(deadline).is_err());
                }
            }
        }

        #[test]
        fn confirmation_and_expiry_are_serialized_by_the_runtime_mutex() {
            use std::sync::{Arc, Barrier};
            let dir = TestDir::new();
            let mut state = trial(&dir);
            let deadline = begin_trial(&mut state, Instant::now());
            let shared = Arc::new(Mutex::new(state));
            let barrier = Arc::new(Barrier::new(3));
            let save = {
                let shared = shared.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    shared
                        .lock()
                        .unwrap()
                        .confirm_at(deadline - Duration::from_nanos(1))
                        .is_ok()
                })
            };
            let expire = {
                let shared = shared.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    shared
                        .lock()
                        .unwrap()
                        .expire_trial(deadline, restart_command_for_test())
                        .unwrap()
                })
            };
            barrier.wait();
            let saved = save.join().unwrap();
            let expired = expire.join().unwrap();
            assert_ne!(saved, expired);
            assert_eq!(
                read(&dir.0).unwrap(),
                if saved {
                    Preference::Confirmed
                } else {
                    Preference::Recovered
                }
            );
            assert_eq!(shared.lock().unwrap().pending_restart.is_some(), expired);
        }

        #[test]
        fn disabling_pending_trial_cannot_cancel_timeout_or_create_another_trial() {
            for manual_restart in [false, true] {
                let dir = TestDir::new();
                let mut state = trial(&dir);
                let deadline = begin_trial(&mut state, Instant::now());
                let disabled = state.set(false).unwrap();
                assert!(disabled.active && disabled.confirmation_required);
                assert!(state.set(true).is_err());
                assert!(state.confirm_at(deadline - Duration::from_secs(1)).is_err());
                if manual_restart {
                    state.queue_restart(restart_command_for_test()).unwrap();
                    assert!(!state
                        .expire_trial(deadline, restart_command_for_test())
                        .unwrap());
                    assert_eq!(read(&dir.0).unwrap(), Preference::Disabled);
                } else {
                    assert!(state
                        .expire_trial(deadline, restart_command_for_test())
                        .unwrap());
                    assert_eq!(read(&dir.0).unwrap(), Preference::Recovered);
                }
                state.take_restart().unwrap();
                assert!(!start(dir.0.clone(), true, true).unwrap().active);
            }
        }

        #[test]
        fn explicit_reject_is_immediate_and_recovery_write_must_succeed_before_restart() {
            let dir = TestDir::new();
            let mut state = trial(&dir);
            let deadline = begin_trial(&mut state, Instant::now());
            fs::create_dir(dir.0.join(format!("{FILE}.tmp"))).unwrap();
            assert!(state.reject_trial(restart_command_for_test()).is_err());
            assert!(state.confirm_at(deadline - Duration::from_secs(1)).is_err());
            assert!(state
                .expire_trial(deadline, restart_command_for_test())
                .is_err());
            assert_eq!(read(&dir.0).unwrap(), Preference::Pending);
            assert!(state.trial && state.pending_restart.is_none());
            fs::remove_dir(dir.0.join(format!("{FILE}.tmp"))).unwrap();
            state.reject_trial(restart_command_for_test()).unwrap();
            assert_eq!(read(&dir.0).unwrap(), Preference::Recovered);
            assert!(!state
                .expire_trial(deadline, restart_command_for_test())
                .unwrap());
            state.take_restart().unwrap();
            assert!(!start(dir.0.clone(), true, true).unwrap().active);
        }

        #[test]
        fn only_a_genuine_active_unconfirmed_trial_can_arm_or_reject() {
            let dir = TestDir::new();
            for pref in [
                Preference::Disabled,
                Preference::Trial,
                Preference::Pending,
                Preference::Confirmed,
                Preference::Recovered,
            ] {
                for (available, normal) in [(true, true), (true, false), (false, true)] {
                    write(&dir.0, pref).unwrap();
                    let mut state = start(dir.0.clone(), available, normal).unwrap();
                    let genuine = pref == Preference::Trial && available && normal;
                    let now = Instant::now();
                    assert_eq!(state.arm_trial(now).unwrap().is_some(), genuine);
                    assert_eq!(
                        state
                            .begin_confirmation_at(now)
                            .unwrap()
                            .confirmation_required,
                        genuine
                    );
                    assert_eq!(
                        state.reject_trial(restart_command_for_test()).is_ok(),
                        genuine
                    );
                }
            }
        }

        #[test]
        fn unset_and_corrupt_are_safe() {
            let dir = TestDir::new();
            let state = start(dir.0.clone(), true, true).unwrap();
            assert!(!state.status().unwrap().enabled);
            drop(state);
            fs::write(dir.0.join(FILE), b"confirmed").unwrap();
            let state = start(dir.0.clone(), true, true).unwrap();
            assert!(!state.active);
            assert!(state.status().unwrap().recovered);
        }

        #[test]
        fn unconfirmed_trial_recovers_and_can_be_cleared() {
            let dir = TestDir::new();
            fs::write(dir.0.join("settings.json"), b"unrelated").unwrap();
            let mut state = start(dir.0.clone(), true, true).unwrap();
            assert!(state.set(true).unwrap().enabled);
            assert!(!state.active);
            assert!(state.confirm().is_err());
            drop(state);
            let state = start(dir.0.clone(), true, true).unwrap();
            assert_eq!(read(&dir.0).unwrap(), Preference::Pending);
            assert!(state.active && state.status().unwrap().confirmation_required);
            drop(state);
            let state = start(dir.0.clone(), true, true).unwrap();
            assert!(!state.active);
            assert_eq!(read(&dir.0).unwrap(), Preference::Recovered);
            assert!(state.status().unwrap().recovered);
            assert!(!state.set(false).unwrap().recovered);
            assert_eq!(read(&dir.0).unwrap(), Preference::Disabled);
            assert_eq!(fs::read(dir.0.join("settings.json")).unwrap(), b"unrelated");
        }

        #[test]
        fn confirmation_persists_but_disable_requires_restart() {
            let dir = TestDir::new();
            write(&dir.0, Preference::Trial).unwrap();
            let mut state = start(dir.0.clone(), true, true).unwrap();
            begin_trial(&mut state, Instant::now());
            assert!(!state.confirm().unwrap().confirmation_required);
            drop(state);
            let mut state = start(dir.0.clone(), true, true).unwrap();
            assert!(state.active);
            let disabled = state.set(false).unwrap();
            assert!(disabled.active && !disabled.enabled);
            assert!(state.confirm().is_err());
            drop(state);
            assert!(!start(dir.0.clone(), true, true).unwrap().active);
        }

        #[test]
        fn unsupported_and_cli_do_not_consume_trials() {
            let dir = TestDir::new();
            write(&dir.0, Preference::Trial).unwrap();
            for (available, normal) in [(false, true), (true, false)] {
                let state = start(dir.0.clone(), available, normal).unwrap();
                assert!(!state.active);
                assert_eq!(read(&dir.0).unwrap(), Preference::Trial);
            }
            write(&dir.0, Preference::Pending).unwrap();
            let state = start(dir.0.clone(), true, false).unwrap();
            assert_eq!(read(&dir.0).unwrap(), Preference::Pending);
            assert!(!state.status().unwrap().confirmation_required);
            drop(state);
            let state = start(dir.0.clone(), false, true).unwrap();
            assert!(state.status().unwrap().recovered);
            assert!(state.set(true).is_err());
        }

        #[test]
        fn duplicate_cannot_consume_or_recover_live_trial() {
            let dir = TestDir::new();
            write(&dir.0, Preference::Trial).unwrap();
            let state = start(dir.0.clone(), true, true).unwrap();
            assert!(start(dir.0.clone(), true, true).is_err());
            assert!(lock(&dir.0).is_err());
            assert!(reset_at(&dir.0).is_err());
            assert_eq!(read(&dir.0).unwrap(), Preference::Pending);
            drop(state);
            assert!(
                start(dir.0.clone(), true, true)
                    .unwrap()
                    .status()
                    .unwrap()
                    .recovered
            );
        }

        #[test]
        fn io_failure_never_activates_or_confirms() {
            let dir = TestDir::new();
            write(&dir.0, Preference::Trial).unwrap();
            fs::create_dir(dir.0.join(format!("{FILE}.tmp"))).unwrap();
            assert!(start(dir.0.clone(), true, true).is_err());
            assert_eq!(read(&dir.0).unwrap(), Preference::Trial);
            fs::remove_dir(dir.0.join(format!("{FILE}.tmp"))).unwrap();
            let mut state = start(dir.0.clone(), true, true).unwrap();
            begin_trial(&mut state, Instant::now());
            fs::create_dir(dir.0.join(format!("{FILE}.tmp"))).unwrap();
            assert!(state.confirm().is_err());
            assert_eq!(read(&dir.0).unwrap(), Preference::Pending);
        }

        #[test]
        fn wayland_must_not_be_inferred_from_session_alone() {
            assert!(!native_wayland(Some("x11"), Some("wayland"), true));
            assert!(!native_wayland(Some("wayland,x11"), Some("wayland"), true));
            assert!(!native_wayland(None, Some("wayland"), false));
            assert!(!native_wayland(None, Some("x11"), true));
            assert!(native_wayland(Some("wayland"), Some("wayland"), true));
            assert!(native_wayland(None, None, true));
        }

        #[test]
        fn emergency_reset_clears_all_states_without_touching_other_settings() {
            let dir = TestDir::new();
            fs::write(dir.0.join("settings.json"), b"unrelated").unwrap();
            for pref in [
                Preference::Trial,
                Preference::Pending,
                Preference::Confirmed,
                Preference::Recovered,
                Preference::Disabled,
            ] {
                write(&dir.0, pref).unwrap();
                reset_at(&dir.0).unwrap();
                assert_eq!(read(&dir.0).unwrap(), Preference::Disabled);
                assert!(!start(dir.0.clone(), true, true).unwrap().active);
            }
            fs::write(dir.0.join(FILE), b"\xffcorrupt").unwrap();
            reset_at(&dir.0).unwrap();
            assert_eq!(read(&dir.0).unwrap(), Preference::Disabled);
            assert_eq!(fs::read(dir.0.join("settings.json")).unwrap(), b"unrelated");
        }

        #[test]
        fn renderer_overrides_are_never_claimed_by_the_preference() {
            assert!(!renderer_override(|_| false, None));
            assert!(!renderer_override(
                |_| false,
                Some(std::ffi::OsStr::new("wayland"))
            ));
            assert!(renderer_override(
                |_| false,
                Some(std::ffi::OsStr::new("x11"))
            ));
            for key in [
                "PSYSONIC_WEBKIT_GPU_ACCEL",
                "WEBKIT_DISABLE_DMABUF_RENDERER",
                "__NV_DISABLE_EXPLICIT_SYNC",
                "WEBKIT_DISABLE_COMPOSITING_MODE",
                "LIBGL_ALWAYS_SOFTWARE",
            ] {
                assert!(renderer_override(|candidate| candidate == key, None));
            }
        }
    }
}

#[cfg(target_os = "linux")]
pub use linux::{
    arm_trial_timeout, capture_startup_environment, exec_pending_restart, prepare_startup, reset,
};

#[tauri::command]
#[specta::specta]
pub fn get_nvidia_wayland_renderer() -> Result<NvidiaWaylandRendererStatus, String> {
    #[cfg(target_os = "linux")]
    {
        linux::get()
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(NvidiaWaylandRendererStatus::default())
    }
}

/// Begin the full 15-second visible confirmation window once the main UI loads.
/// Repeated calls return the existing countdown without resetting its deadline.
#[tauri::command]
#[specta::specta]
pub fn begin_nvidia_wayland_renderer_confirmation() -> Result<NvidiaWaylandRendererStatus, String> {
    #[cfg(target_os = "linux")]
    {
        linux::begin_confirmation()
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(NvidiaWaylandRendererStatus::default())
    }
}

#[tauri::command]
#[specta::specta]
pub fn set_nvidia_wayland_renderer(enabled: bool) -> Result<NvidiaWaylandRendererStatus, String> {
    #[cfg(target_os = "linux")]
    {
        linux::set(enabled)
    }
    #[cfg(not(target_os = "linux"))]
    {
        if enabled {
            Err("NVIDIA Wayland renderer is only available on Linux".into())
        } else {
            Ok(NvidiaWaylandRendererStatus::default())
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn confirm_nvidia_wayland_renderer() -> Result<NvidiaWaylandRendererStatus, String> {
    #[cfg(target_os = "linux")]
    {
        linux::confirm()
    }
    #[cfg(not(target_os = "linux"))]
    {
        Err("No active renderer trial to confirm".into())
    }
}

/// Restart only after an explicit UI action for a pending renderer change.
#[tauri::command]
#[specta::specta]
pub fn restart_nvidia_wayland_renderer(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        linux::restart(app)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Err("NVIDIA Wayland renderer is only available on Linux".into())
    }
}

/// Immediately reject the active trial and restart in compatibility mode.
#[tauri::command]
#[specta::specta]
pub fn reject_nvidia_wayland_renderer_trial(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        linux::reject(app)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Err("No active renderer trial to reject".into())
    }
}
