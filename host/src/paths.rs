//! Windows plumbing: folders, atomic file replace, the Run key, the reopen event, the clipboard,
//! and opening links.

use std::ffi::OsStr;
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, HWND, WAIT_OBJECT_0};
use windows::Win32::Storage::FileSystem::{ReplaceFileW, REPLACE_FILE_FLAGS};
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
};
use windows::Win32::System::Threading::{CreateEventW, SetEvent, WaitForSingleObject, INFINITE};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

// Its own name and folder, so it installs and runs apart from the full Homeroom.
pub const APP_NAME: &str = "Homeroom Lite";
pub const DATA_FOLDER: &str = "Homeroom Lite Data";
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

pub fn wide(text: impl AsRef<OsStr>) -> Vec<u16> {
    text.as_ref().encode_wide().chain(std::iter::once(0)).collect()
}

pub fn local_app_data() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir)
}

pub fn data_dir() -> PathBuf {
    local_app_data().join(DATA_FOLDER)
}

pub fn exe_path() -> PathBuf {
    std::env::current_exe().unwrap_or_else(|_| PathBuf::from("Homeroom.exe"))
}

pub fn exe_dir() -> PathBuf {
    exe_path().parent().map(Path::to_path_buf).unwrap_or_default()
}

/// Swaps `replacement` into `target`, keeping the old file as `backup`, in one step.
pub fn replace_file(target: &Path, replacement: &Path, backup: &Path) -> io::Result<()> {
    let (t, r, b) = (HSTRING::from(target.as_os_str()), HSTRING::from(replacement.as_os_str()), HSTRING::from(backup.as_os_str()));
    unsafe { ReplaceFileW(&t, &r, &b, REPLACE_FILE_FLAGS(0), None, None) }.map_err(|e| io::Error::other(e.message()))
}

/// Opens a URL or protocol link with its registered app.
pub fn open(target: &str) -> io::Result<()> {
    let result = unsafe { ShellExecuteW(Some(HWND::default()), &HSTRING::from("open"), &HSTRING::from(target), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    if result.0 as isize > 32 {
        Ok(())
    } else {
        Err(io::Error::other(format!("ShellExecute failed ({})", result.0 as isize)))
    }
}

// ---- Single instance ----

/// A named event. The first instance owns it; later ones signal it.
pub struct Instance(HANDLE);
unsafe impl Send for Instance {}
unsafe impl Sync for Instance {}

impl Instance {
    /// Some(instance) when this is the first copy running. Otherwise, unless `quiet`
    /// (a --tray start), asks the running copy to show its window.
    pub fn claim(name: &str, quiet: bool) -> io::Result<Option<Instance>> {
        let handle = unsafe { CreateEventW(None, false, false, &HSTRING::from(name)) }.map_err(|e| io::Error::other(e.message()))?;
        if unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
            return Ok(Some(Instance(handle)));
        }
        unsafe {
            if !quiet {
                let _ = SetEvent(handle);
            }
            let _ = CloseHandle(handle);
        }
        Ok(None)
    }

    /// Blocks until another copy asks this one to show its window.
    pub fn wait(&self) -> bool {
        unsafe { WaitForSingleObject(self.0, INFINITE) == WAIT_OBJECT_0 }
    }
}

pub fn instance_name() -> String {
    format!(r"Local\{APP_NAME}.Reopen.v1")
}

// ---- Start with Windows ----

fn startup_command() -> String {
    format!("\"{}\" --tray", exe_path().display())
}

fn open_run_key(write: bool) -> Option<HKEY> {
    let mut key = HKEY::default();
    let path = HSTRING::from(RUN_KEY);
    let status = unsafe {
        if write {
            RegCreateKeyExW(HKEY_CURRENT_USER, &path, None, PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_READ | KEY_WRITE, None, &mut key, None)
        } else {
            RegOpenKeyExW(HKEY_CURRENT_USER, &path, None, KEY_READ, &mut key)
        }
    };
    status.is_ok().then_some(key)
}

fn read_value(key: HKEY, name: &str) -> Option<String> {
    let name = HSTRING::from(name);
    let mut size = 0u32;
    unsafe { RegQueryValueExW(key, &name, None, None, None, Some(&mut size)) }.ok().ok()?;
    let mut buffer = vec![0u16; (size as usize).div_ceil(2) + 1];
    let mut bytes = (buffer.len() * 2) as u32;
    unsafe { RegQueryValueExW(key, &name, None, None, Some(buffer.as_mut_ptr().cast()), Some(&mut bytes)) }.ok().ok()?;
    let end = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    Some(String::from_utf16_lossy(&buffer[..end]))
}

pub fn startup_enabled() -> bool {
    let Some(key) = open_run_key(false) else { return false };
    let command = startup_command();
    let enabled = read_value(key, APP_NAME).is_some_and(|value| value.eq_ignore_ascii_case(&command));
    let _ = unsafe { RegCloseKey(key) };
    enabled
}

pub fn set_startup(enabled: bool) -> io::Result<()> {
    let key = open_run_key(true).ok_or_else(|| io::Error::other("The Windows startup key is unavailable."))?;
    let command = startup_command();
    let result = if enabled {
        let data: Vec<u8> = wide(&command).iter().flat_map(|c| c.to_le_bytes()).collect();
        unsafe { RegSetValueExW(key, &HSTRING::from(APP_NAME), None, REG_SZ, Some(&data)) }.ok()
    } else {
        let _ = unsafe { RegDeleteValueW(key, &HSTRING::from(APP_NAME)) };
        Ok(())
    };
    let _ = unsafe { RegCloseKey(key) };
    result.map_err(|e| io::Error::other(e.message()))
}

// ---- Clipboard ----

pub fn clipboard_text() -> Option<String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
    use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        OpenClipboard(None).ok()?;
        let text = (|| {
            let handle = GetClipboardData(CF_UNICODETEXT).ok()?;
            let global = HGLOBAL(handle.0);
            let pointer = GlobalLock(global) as *const u16;
            if pointer.is_null() {
                return None;
            }
            let mut length = 0;
            while *pointer.add(length) != 0 {
                length += 1;
            }
            let text = String::from_utf16_lossy(std::slice::from_raw_parts(pointer, length));
            let _ = GlobalUnlock(global);
            Some(text)
        })();
        let _ = CloseClipboard();
        text
    }
}
