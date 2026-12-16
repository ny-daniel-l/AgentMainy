//! The team engine: UltraClaude (vendored in `engine/ultraclaude`), a Node.js
//! server that runs a team of Claude Code agents for one project folder, with
//! roles, shared Obsidian memory, a task board and real terminals.
//!
//! We only drive its own CLI in the chosen folder (`ultraclaude --no-open`,
//! `stop`, `status`) and hand the dashboard the private URL it prints
//! (`http://127.0.0.1:<port>/?t=<token>`); the Team page shows that in a frame.

use std::path::PathBuf;
use std::process::Command;
use tauri::Manager;

/// The newest engine we have: one the update button downloaded, the one bundled with the app, or the repo's in dev.
fn engine_script(app: &tauri::AppHandle) -> Option<PathBuf> {
    crate::engine_update::best_engine(app).map(|d| plain_path(d.join("bin").join("ultraclaude.js")))
}

/// Node cannot run a script from a verbatim Windows path (`\\?\C:\...`, which
/// resource_dir returns): it fails with "EISDIR: illegal operation on a directory, lstat 'C:'".
fn plain_path(p: PathBuf) -> PathBuf {
    match p.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => p,
    }
}

/// Runs `node ultraclaude.js <args>` in `folder` and returns its stdout.
async fn run_cli(app: tauri::AppHandle, folder: String, args: Vec<&'static str>) -> Result<String, String> {
    let dir = PathBuf::from(&folder);
    if !dir.is_dir() {
        return Err(format!("Folder not found: {folder}"));
    }
    let script = engine_script(&app)
        .ok_or("Team engine missing: run `npm install` in engine/ultraclaude.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = Command::new("node");
        cmd.arg(script).args(args).current_dir(dir);
        // UltraClaude's own "Update now" would install a separate global copy that AgentMainy doesn't use:
        // point its check at nothing (no banner); the Team page's update button updates the engine we run
        cmd.env("ULTRACLAUDE_UPDATE_URL", "http://127.0.0.1:9/");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flash
        }
        let out = cmd
            .output()
            .map_err(|e| format!("Could not start Node.js ({e}). Install Node 20+ from nodejs.org."))?;
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        if out.status.success() {
            Ok(text)
        } else {
            Err(format!("{}{}", text.trim(), String::from_utf8_lossy(&out.stderr).trim()))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn find_url(text: &str) -> Option<String> {
    text.split_whitespace()
        .find(|w| w.starts_with("http://127.0.0.1:"))
        .map(str::to_string)
}

/// Starts (or reuses) the team server for `folder`; returns its private URL.
#[tauri::command]
pub async fn team_open(app: tauri::AppHandle, folder: String) -> Result<String, String> {
    let out = run_cli(app, folder, vec!["--no-open"]).await?;
    find_url(&out).ok_or_else(|| format!("The team engine did not start: {}", out.trim()))
}

/// The running team server's URL for `folder`, or None.
#[tauri::command]
pub async fn team_status(app: tauri::AppHandle, folder: String) -> Result<Option<String>, String> {
    Ok(find_url(&run_cli(app, folder, vec!["status"]).await?))
}

/// Stops the team server and all its agents for `folder`, and closes its window.
#[tauri::command]
pub async fn team_stop(app: tauri::AppHandle, folder: String) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("team") { let _ = w.close(); }
    if let Some(v) = app.get_webview("team-view") { let _ = v.close(); }
    run_cli(app, folder, vec!["stop"]).await.map(|_| ())
}

/// Only the engine's own private address may be opened in the team window.
fn team_url(url: &str) -> Option<tauri::Url> {
    let u: tauri::Url = url.parse().ok()?;
    (u.scheme() == "http" && u.host_str() == Some("127.0.0.1") && u.port().is_some()).then_some(u)
}

/// The team inside the dashboard: a second webview laid over the Team page's area (`x, y, w, h`
/// in CSS pixels of the dashboard). Not an iframe: UltraClaude refuses frames and its sign-in
/// cookie needs it to be the top page, which a webview of its own is. No AgentMainy commands.
#[tauri::command]
pub async fn team_view(app: tauri::AppHandle, url: String, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let url = team_url(&url).ok_or("Not a team address")?;
    let (pos, size) = (tauri::LogicalPosition::new(x, y), tauri::LogicalSize::new(w.max(1.0), h.max(1.0)));
    if let Some(v) = app.get_webview("team-view") {
        if v.url().map(|u| u != url).unwrap_or(true) { let _ = v.navigate(url); }
        let _ = v.set_position(pos);
        let _ = v.set_size(size);
        return v.show().map_err(|e| e.to_string());
    }
    let win = app.get_window("dashboard").ok_or("The dashboard is not open")?;
    // add_child waits for the main thread: run it off this one
    tauri::async_runtime::spawn_blocking(move || {
        win.add_child(tauri::webview::WebviewBuilder::new("team-view", tauri::WebviewUrl::External(url)), pos, size)
            .map(|_| ())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Leaving the Team page: hide the team view (it keeps its state).
#[tauri::command]
pub async fn team_view_hide(app: tauri::AppHandle) {
    if let Some(v) = app.get_webview("team-view") { let _ = v.hide(); }
}

/// The team in its own window. UltraClaude refuses to be shown inside another page (clickjacking
/// protection) and keeps its sign-in in a SameSite=Strict cookie, so it has to be a top-level page.
/// The window gets no access to AgentMainy's commands (a remote page has no capability).
#[tauri::command]
pub async fn team_window(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = team_url(&url).ok_or("Not a team address")?;
    // windows are made off the command thread (see open_settings)
    std::thread::spawn(move || {
        if let Some(w) = app.get_webview_window("team") {
            if w.url().map(|u| u != url).unwrap_or(true) { let _ = w.navigate(url); }
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
            return;
        }
        let _ = tauri::WebviewWindowBuilder::new(&app, "team", tauri::WebviewUrl::External(url))
            .title("AgentMainy · Team")
            .inner_size(1280.0, 820.0)
            .min_inner_size(900.0, 600.0)
            .build();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{find_url, plain_path};
    use super::team_url;

    #[test]
    fn only_the_engines_local_address_opens_a_window() {
        assert!(team_url("http://127.0.0.1:50390/?t=abc").is_some());
        assert!(team_url("https://127.0.0.1:50390/").is_none());
        assert!(team_url("http://evil.example/?t=abc").is_none());
        assert!(team_url("http://127.0.0.1/").is_none());
        assert!(team_url("file:///C:/x").is_none());
    }
    use std::path::PathBuf;

    #[test]
    fn drops_the_verbatim_prefix_node_cannot_handle() {
        let plain = |s: &str| plain_path(PathBuf::from(s)).to_string_lossy().into_owned();
        assert_eq!(plain(r"\\?\C:\Users\x\engine\ultraclaude\bin\ultraclaude.js"), r"C:\Users\x\engine\ultraclaude\bin\ultraclaude.js");
        assert_eq!(plain(r"C:\Users\x\a.js"), r"C:\Users\x\a.js");
        assert_eq!(plain(r"\\?\UNC\server\share\a.js"), r"\\?\UNC\server\share\a.js"); // not a drive path: unchanged
    }

    #[test]
    fn finds_the_private_url_in_cli_output() {
        let out = "UltraClaude is running for C:\\p\nhttp://127.0.0.1:51234/?t=abc123\n";
        assert_eq!(find_url(out).as_deref(), Some("http://127.0.0.1:51234/?t=abc123"));
        assert_eq!(find_url("Running: http://127.0.0.1:9/?t=x").as_deref(), Some("http://127.0.0.1:9/?t=x"));
        assert_eq!(find_url("UltraClaude is not running for this folder."), None);
    }
}
