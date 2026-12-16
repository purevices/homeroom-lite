//! The log: %LOCALAPPDATA%\Homeroom Lite Data\logs\homeroom.log, rotated at 1 MB.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

static SILENT: AtomicBool = AtomicBool::new(false);
static GATE: Mutex<()> = Mutex::new(());
const LIMIT: u64 = 1024 * 1024;

pub fn set_silent(silent: bool) {
    SILENT.store(silent, Ordering::Relaxed);
}

fn folder() -> PathBuf {
    crate::paths::data_dir().join("logs")
}

pub fn info(message: impl AsRef<str>) {
    write("INFO", message.as_ref());
}

pub fn warn(message: impl AsRef<str>) {
    write("WARN", message.as_ref());
}

pub fn error(context: impl AsRef<str>, error: impl std::fmt::Display) {
    write("ERROR", &format!("{} | {}", context.as_ref(), error));
}

fn write(level: &str, message: &str) {
    if SILENT.load(Ordering::Relaxed) {
        return;
    }
    let _guard = GATE.lock().unwrap_or_else(|e| e.into_inner());
    let folder = folder();
    if fs::create_dir_all(&folder).is_err() {
        return;
    }
    let file = folder.join("homeroom.log");
    if fs::metadata(&file).map(|m| m.len() >= LIMIT).unwrap_or(false) {
        let previous = folder.join("homeroom.previous.log");
        let _ = fs::remove_file(&previous);
        let _ = fs::rename(&file, &previous);
    }
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f %:z");
    if let Ok(mut out) = OpenOptions::new().create(true).append(true).open(&file) {
        let _ = writeln!(out, "{stamp} {level} {message}");
    }
}

/// Drops the query string, which holds the meeting passcode.
pub fn redact(url: &str) -> String {
    match url.find('?') {
        Some(index) => format!("{}?...", &url[..index]),
        None => url.to_string(),
    }
}
