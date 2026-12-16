//! Keeps the team engine (UltraClaude) up to date from its GitHub, from the
//! Team page's update button. A new version goes into its own folder in
//! AgentMainy's data folder (`engines/<version>/`), so a team that runs on the
//! old one keeps running; the next team start uses the newest engine we have,
//! downloaded or bundled with the app.
//!
//! The source is fixed (UltraClaude's GitHub, the same one the bundled copy
//! came from); nothing from the page goes into a URL, a path or a command.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;

const REMOTE: &str = "https://raw.githubusercontent.com/ZH-NICO/ultraclaude/main/package.json";
const ARCHIVE: &str = "https://github.com/ZH-NICO/ultraclaude/archive/refs/heads/main.tar.gz";
static UPDATING: AtomicBool = AtomicBool::new(false);

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// "0.3.2" from `<dir>/package.json`.
pub fn version_of(dir: &Path) -> Option<String> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("package.json")).ok()?).ok()?;
    Some(v.get("version")?.as_str()?.to_string())
}

/// Is version `a` newer than `b` ("0.10.0" > "0.9.3")?
pub fn newer(a: &str, b: &str) -> bool {
    let parts = |s: &str| -> Vec<u64> { s.split('.').map(|p| p.trim().parse().unwrap_or(0)).collect() };
    let (x, y) = (parts(a), parts(b));
    for i in 0..3 {
        let (p, q) = (x.get(i).copied().unwrap_or(0), y.get(i).copied().unwrap_or(0));
        if p != q {
            return p > q;
        }
    }
    false
}

fn engines_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("engines"))
}

/// Every engine folder we have: downloaded ones, then the bundled one, then the repo's (dev).
fn candidates(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let mut out = vec![];
    if let Some(dir) = engines_dir(app) {
        if let Ok(rd) = std::fs::read_dir(dir) {
            out.extend(rd.flatten().map(|e| e.path()).filter(|p| !p.file_name().map_or(true, |n| n.to_string_lossy().starts_with('.'))));
        }
    }
    if let Ok(d) = app.path().resource_dir() {
        out.push(d.join("engine").join("ultraclaude"));
    }
    out.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("engine").join("ultraclaude"));
    out
}

/// The newest working engine folder (one with its CLI and its dependencies).
pub fn best_engine(app: &tauri::AppHandle) -> Option<PathBuf> {
    candidates(app)
        .into_iter()
        .filter(|d| d.join("bin").join("ultraclaude.js").exists() && d.join("node_modules").exists())
        .filter_map(|d| version_of(&d).map(|v| (v, d)))
        .reduce(|best, cur| if newer(&cur.0, &best.0) { cur } else { best })
        .map(|(_, d)| d)
}

fn latest_version() -> Result<String, String> {
    let out = hidden(Command::new("curl").args(["-sfL", "-m", "15", REMOTE]).stderr(Stdio::null()))
        .output()
        .map_err(|e| format!("curl is missing: {e}"))?;
    if !out.status.success() {
        return Err("No answer from GitHub. Are you online?".into());
    }
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|_| "GitHub sent something unexpected")?;
    v.get("version").and_then(Value::as_str).map(str::to_string).ok_or_else(|| "No version on GitHub".into())
}

/// The version the next team start uses, and the newest one on GitHub.
#[tauri::command]
pub async fn engine_check(app: tauri::AppHandle) -> Value {
    let current = best_engine(&app).and_then(|d| version_of(&d));
    let latest = tauri::async_runtime::spawn_blocking(latest_version).await.unwrap_or_else(|e| Err(e.to_string()));
    let available = matches!((&latest, &current), (Ok(l), Some(c)) if newer(l, c));
    json!({ "current": current, "latest": latest.as_ref().ok(), "available": available, "error": latest.err() })
}

fn run(cmd: &mut Command, what: &str) -> Result<(), String> {
    let out = hidden(cmd.stdin(Stdio::null())).output().map_err(|e| format!("{what}: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    let last = err.lines().filter(|l| !l.trim().is_empty()).last().unwrap_or("").trim().to_string();
    Err(format!("{what} failed{}", if last.is_empty() { String::new() } else { format!(": {last}") }))
}

fn install(app: &tauri::AppHandle) -> Result<String, String> {
    let latest = latest_version()?;
    if let Some(cur) = best_engine(app).and_then(|d| version_of(&d)) {
        if !newer(&latest, &cur) {
            return Err(format!("Already up to date ({cur})"));
        }
    }
    let root = engines_dir(app).ok_or("No data folder")?;
    let staging = root.join(format!(".download-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    let result = (|| {
        let archive = staging.join("main.tar.gz");
        run(Command::new("curl").args(["-sSfL", "-m", "300", "-o"]).arg(&archive).arg(ARCHIVE), "Download")?;
        run(Command::new("tar").arg("-xzf").arg(&archive).arg("-C").arg(&staging), "Unpack")?;
        let src = staging.join("ultraclaude-main");
        let got = version_of(&src).ok_or("The download has no package.json")?;
        // its packages, incl. the terminal driver (prebuilt, no compiler needed)
        #[cfg(windows)]
        run(Command::new("cmd").args(["/d", "/c", "npm.cmd install --omit=dev --no-audit --no-fund"]).current_dir(&src), "npm install")?;
        #[cfg(not(windows))]
        run(Command::new("npm").args(["install", "--omit=dev", "--no-audit", "--no-fund"]).current_dir(&src), "npm install")?;
        // it must start: "status" in an empty folder answers "not running"
        run(Command::new("node").arg(src.join("bin").join("ultraclaude.js")).arg("status").current_dir(&staging), "The new engine")?;
        let dest = root.join(&got);
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::rename(&src, &dest).map_err(|e| format!("Couldn't put it in place: {e}"))?;
        Ok(got)
    })();
    let _ = std::fs::remove_dir_all(&staging);
    result
}

/// Download, install and check the newest engine. Takes a minute or two; a
/// running team is not touched (it uses the new version from its next start).
#[tauri::command]
pub async fn engine_update(app: tauri::AppHandle) -> Result<String, String> {
    if UPDATING.swap(true, Ordering::SeqCst) {
        return Err("An update is already running".into());
    }
    let res = tauri::async_runtime::spawn_blocking(move || install(&app)).await.map_err(|e| e.to_string());
    UPDATING.store(false, Ordering::SeqCst);
    res?
}

#[cfg(test)]
mod tests {
    use super::newer;

    #[test]
    fn versions_compare_by_number_not_text() {
        assert!(newer("0.3.2", "0.1.0"));
        assert!(newer("0.10.0", "0.9.9"));
        assert!(newer("1.0", "0.9.9"));
        assert!(!newer("0.3.2", "0.3.2"));
        assert!(!newer("0.2.9", "0.3.0"));
    }
}
