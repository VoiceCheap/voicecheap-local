use serde::Deserialize;
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const MAX_PLAN_BYTES: u64 = 64 * 1024;
const MAX_TARGETS: usize = 16;
const OWNER_EXIT_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CleanupPlan {
    paths: Vec<CleanupTarget>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CleanupTarget {
    path: PathBuf,
    kind: CleanupKind,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum CleanupKind {
    App,
    Models,
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let key = "USERPROFILE";
    #[cfg(not(target_os = "windows"))]
    let key = "HOME";
    std::env::var_os(key)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn has_signature(path: &Path) -> bool {
    path.join(".voicecheap-local-data-identity.json")
        .symlink_metadata()
        .is_ok_and(|info| info.is_file())
}

// Folders the OS (or the app's installer) puts per-app directories in. A bare app-named
// directory anywhere else, such as ~/Documents/VoiceCheap Local, is the user's own unless it
// carries the app's signature.
const APP_PARENTS: [&str; 10] = [
    "Application Support",
    "Caches",
    "Logs",
    "Roaming",
    "Local",
    "Programs",
    ".config",
    ".cache",
    "share",
    "state",
];

fn app_parent(path: &Path, home: Option<&Path>) -> bool {
    let Some(parent) = path.parent() else {
        return false;
    };
    if home == Some(parent) {
        return true;
    }
    let Some(name) = parent.file_name().and_then(|part| part.to_str()) else {
        return false;
    };
    let local = parent
        .parent()
        .and_then(Path::file_name)
        .and_then(|part| part.to_str());
    APP_PARENTS
        .iter()
        .any(|candidate| name.eq_ignore_ascii_case(candidate))
        && (!matches!(name.to_ascii_lowercase().as_str(), "share" | "state")
            || local.is_some_and(|local| local.eq_ignore_ascii_case(".local")))
}

fn exact_managed_layout(path: &Path, home: Option<&Path>) -> bool {
    const APP_NAMES: [&str; 4] = [
        "VoiceCheap Local",
        "VoiceCheap Local Dev",
        ".voicecheap-local",
        "voicecheap-local",
    ];
    const CHILDREN: [&str; 11] = [
        "data",
        "models",
        "hf_cache",
        "logs",
        "runtime",
        "shell",
        "project",
        ".uv-cache",
        ".python",
        ".tmp",
        "tmp",
    ];
    let parts: Vec<_> = path.components().map(|part| part.as_os_str()).collect();
    let Some(leaf) = parts.last().and_then(|part| part.to_str()) else {
        return false;
    };
    if APP_NAMES.iter().any(|name| leaf.eq_ignore_ascii_case(name)) {
        return app_parent(path, home);
    }
    let parent_is_app = parts
        .get(parts.len().saturating_sub(2))
        .and_then(|part| part.to_str())
        .is_some_and(|parent| {
            APP_NAMES
                .iter()
                .any(|name| parent.eq_ignore_ascii_case(name))
        });
    let runtime_grandparent_is_app = parts
        .get(parts.len().saturating_sub(3))
        .and_then(|part| part.to_str())
        .is_some_and(|parent| {
            APP_NAMES
                .iter()
                .any(|name| parent.eq_ignore_ascii_case(name))
        })
        && parts
            .get(parts.len().saturating_sub(2))
            .and_then(|part| part.to_str())
            .is_some_and(|parent| parent.eq_ignore_ascii_case("runtime"));
    // A known runtime child is specific enough on its own: setup can place the whole
    // app folder on any drive (#2971).
    (parent_is_app || runtime_grandparent_is_app)
        && CHILDREN.iter().any(|name| leaf.eq_ignore_ascii_case(name))
}

// Match Electron's reset-data.ts even for a plan that bypassed its checks.
fn protected_storage(path: &Path) -> bool {
    const OTHER_PRODUCTS: [&str; 10] = [
        "VoiceStudio",
        ".voicestudio",
        "VoiceStudio Dev",
        "sh.voicestudio.mac",
        "com.voicestudio.desktop.dev",
        "voicestudio-electron",
        "OmniVoice",
        ".omnivoice",
        "com.debpalash.omnivoice-studio",
        "com.voicestudio.desktop",
    ];
    path.ancestors().any(|dir| {
        let Some(name) = dir.file_name().and_then(|part| part.to_str()) else {
            return false;
        };
        OTHER_PRODUCTS
            .iter()
            .any(|other| name.eq_ignore_ascii_case(other))
            || (name.eq_ignore_ascii_case("huggingface")
                && dir
                    .parent()
                    .and_then(Path::file_name)
                    .and_then(|part| part.to_str())
                    .is_some_and(|parent| parent.eq_ignore_ascii_case(".cache")))
    })
}

fn recognizably_owned(path: &Path, home: Option<&Path>, kind: &CleanupKind) -> bool {
    if !path.is_absolute()
        || path.parent().is_none()
        || home == Some(path)
        || protected_storage(path)
        || path.join(".voicestudio-data-identity.json").exists()
    {
        return false;
    }
    exact_managed_layout(path, home)
        || has_signature(path)
        || (*kind == CleanupKind::Models
            && path.ancestors().skip(1).any(|dir| {
                has_signature(dir)
                    || (dir.file_name().is_some_and(|name| name == "data")
                        && exact_managed_layout(dir, home))
            }))
}

#[cfg(target_os = "windows")]
fn wait_for_owner(owner_pid: u32) -> bool {
    use windows::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
    use windows::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };
    let Ok(handle) = (unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, owner_pid) }) else {
        return true;
    };
    let deadline = Instant::now() + OWNER_EXIT_TIMEOUT;
    let mut exited = false;
    while Instant::now() < deadline {
        if unsafe { WaitForSingleObject(handle, 250) } != WAIT_TIMEOUT {
            exited = true;
            break;
        }
    }
    let _ = unsafe { CloseHandle(handle) };
    exited
}

#[cfg(not(target_os = "windows"))]
fn wait_for_owner(owner_pid: u32) -> bool {
    if owner_pid > i32::MAX as u32 {
        return true;
    }
    let deadline = Instant::now() + OWNER_EXIT_TIMEOUT;
    while Instant::now() < deadline {
        let result = unsafe { libc::kill(owner_pid as i32, 0) };
        if result != 0 && io::Error::last_os_error().raw_os_error() != Some(libc::EPERM) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    false
}

fn remove_target(path: &Path) -> io::Result<()> {
    let info = match fs::symlink_metadata(path) {
        Ok(info) => info,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if info.is_dir() && !info.file_type().is_symlink() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

pub fn run(owner_pid: u32, plan_path: &Path) -> io::Result<()> {
    let info = fs::metadata(plan_path)?;
    if info.len() > MAX_PLAN_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Cleanup plan is too large",
        ));
    }
    let plan: CleanupPlan = serde_json::from_slice(&fs::read(plan_path)?)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    fs::remove_file(plan_path)?;
    if plan.paths.is_empty() || plan.paths.len() > MAX_TARGETS {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid cleanup target count",
        ));
    }
    let home = home_dir().and_then(|path| fs::canonicalize(path).ok());
    let mut seen = HashSet::new();
    let mut paths = Vec::new();
    for target in plan.paths {
        let canonical = fs::canonicalize(&target.path)?;
        if protected_storage(&target.path)
            || !recognizably_owned(&canonical, home.as_deref(), &target.kind)
            || !seen.insert(canonical.clone())
        {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Unsafe cleanup target",
            ));
        }
        paths.push((canonical, target.kind));
    }
    if !wait_for_owner(owner_pid) {
        return Err(io::Error::new(
            io::ErrorKind::TimedOut,
            "Owner process did not exit",
        ));
    }
    let mut failures = Vec::new();
    for (path, kind) in paths {
        // The user can move the app or change a junction while its process exits.
        if !fs::canonicalize(&path).is_ok_and(|current| current == path)
            || !recognizably_owned(&path, home.as_deref(), &kind)
        {
            failures.push("Cleanup target changed after validation".to_owned());
            continue;
        }
        if let Err(error) = remove_target(&path) {
            failures.push(format!("{}: {error}", path.display()));
        }
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(io::Error::other(failures.join("; ")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ownership_guard_rejects_roots_and_accepts_app_signatures() {
        let root = std::env::temp_dir().join(format!("desktop-cleanup-{}", std::process::id()));
        let signed = root.join("custom-data");
        fs::create_dir_all(&signed).unwrap();
        fs::write(signed.join(".voicecheap-local-data-identity.json"), b"db").unwrap();
        assert!(recognizably_owned(
            &signed,
            home_dir().as_deref(),
            &CleanupKind::App
        ));
        assert!(!recognizably_owned(
            Path::new("."),
            home_dir().as_deref(),
            &CleanupKind::App
        ));
        if let Some(home) = home_dir() {
            assert!(!recognizably_owned(&home, Some(&home), &CleanupKind::App));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cleanup_reads_then_removes_only_the_authorized_tree() {
        let root = std::env::temp_dir().join(format!("native-cleanup-{}", std::process::id()));
        let target = root.join("custom-data");
        let plan = root.join("plan.json");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join(".voicecheap-local-data-identity.json"), b"db").unwrap();
        fs::write(
            &plan,
            serde_json::to_vec(&serde_json::json!({
                "paths": [{ "path": &target, "kind": "app" }]
            }))
            .unwrap(),
        )
        .unwrap();
        run(u32::MAX, &plan).unwrap();
        assert!(!target.exists());
        assert!(!plan.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_upstream_roots_and_shared_models_despite_matching_files() {
        let root = std::env::temp_dir().join(format!("native-other-{}", std::process::id()));
        for name in [
            "VoiceStudio",
            "OmniVoice",
            ".omnivoice",
            ".cache/huggingface/hub",
        ] {
            let other = root.join(name);
            fs::create_dir_all(other.join("models--other")).unwrap();
            fs::write(other.join("omnivoice.db"), b"db").unwrap();
            assert!(!recognizably_owned(&other, None, &CleanupKind::App));
            assert!(!recognizably_owned(&other, None, &CleanupKind::Models));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn validation_rejects_lookalike_ancestors_and_model_markers_for_app_targets() {
        let root = std::env::temp_dir().join(format!("native-validation-{}", std::process::id()));
        let lookalike = root
            .join("VoiceCheap Local")
            .join("personal")
            .join("documents");
        let cache = root.join("external-cache");
        fs::create_dir_all(&lookalike).unwrap();
        fs::create_dir_all(cache.join("models--owner--model")).unwrap();
        assert!(!recognizably_owned(&lookalike, None, &CleanupKind::App));
        assert!(!recognizably_owned(&cache, None, &CleanupKind::App));
        assert!(!recognizably_owned(&cache, None, &CleanupKind::Models));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn validation_does_not_authorize_a_marker_file_as_a_cleanup_root() {
        let root = std::env::temp_dir().join(format!("native-marker-{}", std::process::id()));
        let signed = root.join("custom-data");
        let marker = signed.join(".voicecheap-local-data-identity.json");
        fs::create_dir_all(&signed).unwrap();
        fs::write(&marker, b"db").unwrap();
        assert!(recognizably_owned(&signed, None, &CleanupKind::App));
        assert!(!recognizably_owned(&marker, None, &CleanupKind::App));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn bare_app_named_directory_needs_an_app_parent_or_a_signature() {
        let root = std::env::temp_dir().join(format!("native-app-parent-{}", std::process::id()));
        let personal = root.join("Documents").join("VoiceCheap Local");
        let installed = root.join(".config").join("VoiceCheap Local");
        let shared = root.join(".local").join("share").join("voicecheap-local");
        let stray_share = root.join("share").join("voicecheap-local");
        for dir in [&personal, &installed, &shared, &stray_share] {
            fs::create_dir_all(dir.join("data")).unwrap();
        }
        let app = CleanupKind::App;
        assert!(!recognizably_owned(&personal, None, &app));
        assert!(!recognizably_owned(&stray_share, None, &app));
        assert!(recognizably_owned(&installed, None, &app));
        assert!(recognizably_owned(&installed.join("data"), None, &app));
        assert!(recognizably_owned(&shared, None, &app));
        let home_app = root.join(".voicecheap-local");
        fs::create_dir_all(&home_app).unwrap();
        assert!(recognizably_owned(&home_app, Some(&root), &app));
        fs::write(personal.join(".voicecheap-local-data-identity.json"), b"db").unwrap();
        assert!(recognizably_owned(&personal, None, &app));
        fs::remove_dir_all(root).unwrap();
    }
}
