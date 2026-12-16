//! Updating from GitHub. The dashboard finds a newer release (it asks GitHub's API itself) and
//! hands over the installer's address; this downloads it with Windows' own curl.exe, runs it, and
//! reopens Homeroom once it has installed. The MSI upgrades in place and keeps every setting.

use crate::paths;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Only installers from this project's own releases are run.
const RELEASES: &str = "https://github.com/purevices/homeroom-lite/releases/download/";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Whether `url` is one of this project's release installers (and nothing that could break out of
/// the command line it goes on).
pub fn trusted(url: &str) -> bool {
    url.starts_with(RELEASES)
        && url.to_ascii_lowercase().ends_with(".msi")
        && url.len() < 300
        && url[RELEASES.len()..].chars().all(|c| c.is_ascii_alphanumeric() || "-._/".contains(c))
        && !url.contains("..")
}

fn system32(exe: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32").join(exe)
}

/// Downloads the installer into the temp folder. Blocking: run it off the UI thread.
pub fn download(url: &str) -> Result<PathBuf, String> {
    if !trusted(url) {
        return Err("That isn't a Homeroom installer.".into());
    }
    let file = std::env::temp_dir().join("Homeroom-Lite-update.msi");
    let _ = std::fs::remove_file(&file);
    let output = Command::new(system32("curl.exe"))
        .args(["--location", "--fail", "--silent", "--show-error", "--max-time", "300", "--output"])
        .arg(&file)
        .arg(url)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("curl.exe: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    match std::fs::metadata(&file) {
        Ok(meta) if meta.len() > 100_000 => Ok(file),
        _ => Err("The download was empty.".into()),
    }
}

/// Runs the installer (a progress bar only) and opens Homeroom again when it is done. The caller
/// exits straight after, so the installer can replace Homeroom.exe.
pub fn install(msi: &Path) -> std::io::Result<()> {
    let exe = paths::exe_path();
    let script = format!(
        "start \"\" /wait \"{}\" /i \"{}\" /passive & start \"\" \"{}\"",
        system32("msiexec.exe").display(),
        msi.display(),
        exe.display()
    );
    Command::new(system32("cmd.exe"))
        .arg("/c")
        .raw_arg(script)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::trusted;

    #[test]
    fn only_project_installers() {
        assert!(trusted("https://github.com/purevices/homeroom-lite/releases/download/v1.0.0/Homeroom-Lite-1.0.0-windows-x64.msi"));
        assert!(!trusted("https://github.com/purevices/homeroom/releases/download/v2.2.0/Homeroom-Orosa-Setup.msi"));
        assert!(!trusted("https://github.com/someone/else/releases/download/v1/x.msi"));
        assert!(!trusted("https://github.com/purevices/homeroom-lite/releases/download/v2/x.exe"));
        assert!(!trusted("https://github.com/purevices/homeroom-lite/releases/download/v2/a\" & calc & \".msi"));
    }
}
