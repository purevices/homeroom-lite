//! Teams through UI Automation: open a meeting, press Join with mic and camera off, and read
//! whether we are in the lobby or the meeting. Every call here blocks; run it on a worker thread.

use crate::links::desktop_link;
use crate::log;
use crate::paths;
use crate::policy::{classify_status, Phase};
use std::collections::HashSet;
use std::mem::ManuallyDrop;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::core::{Error, Interface, Result, BOOL, BSTR, HRESULT};
use windows::Win32::Foundation::{E_ABORT, HWND, LPARAM};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Variant::{VariantClear, VARIANT, VT_BSTR};
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindowAsync, SW_RESTORE};

const CAMERA_NAMES: &[&str] = &["Camera", "Video", "Camera toggle"];
const CAMERA_OFF: &[&str] = &["Turn camera on", "Turn your camera on", "Turn video on", "Turn camera on (Ctrl+Shift+O)"];
const CAMERA_ON: &[&str] = &["Turn camera off", "Turn your camera off", "Turn video off", "Turn camera off (Ctrl+Shift+O)"];
const MIC_NAMES: &[&str] = &["Mic", "Microphone", "Microphone toggle"];
const MIC_OFF: &[&str] = &["Unmute microphone", "Unmute mic", "Turn microphone on", "Turn your mic on", "Unmute mic (Ctrl+Shift+M)"];
const MIC_ON: &[&str] = &["Mute microphone", "Mute mic", "Turn microphone off", "Turn your mic off", "Mute mic (Ctrl+Shift+M)"];
const LOBBY_MESSAGES: &[&str] = &[
    "Someone in the meeting should let you in soon", "Someone in the meeting should let you in soon.",
    "We've let people know you're waiting", "We've let people know you're waiting.", "We’ve let people know you’re waiting.",
    "When the meeting starts, we'll let people know you're waiting.", "When the meeting starts, we’ll let people know you’re waiting.",
    "Please wait for the organizer to let you in.",
];
const LOBBY_LABELS: &[&str] = &["Waiting in the lobby", "Waiting in lobby", "Waiting to be admitted"];
const JOIN_LABELS: &[&str] = &["Join now"];
const ATTENDEE_ACTIONS: &[&str] = &["People", "Show participants", "Hide participants", "Participants", "People (Ctrl+Shift+U)"];
const MEETING_ACTIONS: &[&str] = &["Raise", "Raise hand", "React", "Share", "Share content", "Show conversation", "Chat"];
const LEAVE_ACTIONS: &[&str] = &["Leave", "Leave meeting", "Hang up", "Leave (Ctrl+Shift+H)"];

/// A Teams meeting window, remembered by handle and owning process.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MeetingWindow {
    pub hwnd: isize,
    pid: u32,
}

impl MeetingWindow {
    fn new(hwnd: HWND) -> Self {
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        MeetingWindow { hwnd: hwnd.0 as isize, pid }
    }
    fn handle(&self) -> HWND {
        HWND(self.hwnd as *mut _)
    }
    pub fn exists(&self) -> bool {
        let mut current = 0;
        unsafe { GetWindowThreadProcessId(self.handle(), Some(&mut current)) != 0 && current == self.pid }
    }
    pub fn focus(&self) -> bool {
        if !self.exists() {
            return false;
        }
        unsafe {
            if IsIconic(self.handle()).as_bool() {
                let _ = ShowWindowAsync(self.handle(), SW_RESTORE);
            }
            let _ = SetForegroundWindow(self.handle());
        }
        true
    }
}

pub struct JoinResult {
    pub window: Option<MeetingWindow>,
    pub requested: bool,
}

pub type Cancel = Arc<AtomicBool>;

fn check(cancel: &Cancel) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        Err(Error::from(E_ABORT))
    } else {
        Ok(())
    }
}

pub fn is_cancelled(error: &Error) -> bool {
    error.code() == E_ABORT
}

// ---- COM and UI Automation helpers ----

/// One UI Automation client per worker thread (multithreaded apartment).
pub struct Uia {
    automation: ManuallyDrop<IUIAutomation>,
}

impl Uia {
    pub fn new() -> Result<Uia> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let automation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER);
            if automation.is_err() {
                CoUninitialize();
            }
            Ok(Uia { automation: ManuallyDrop::new(automation?) })
        }
    }

    fn window(&self, target: &MeetingWindow) -> Result<IUIAutomationElement> {
        unsafe { self.automation.ElementFromHandle(target.handle()) }
    }

    fn names(&self, names: &[&str]) -> Result<IUIAutomationCondition> {
        let mut condition: Option<IUIAutomationCondition> = None;
        for name in names {
            let value = OwnedVariant::bstr(name);
            let next = unsafe { self.automation.CreatePropertyConditionEx(UIA_NamePropertyId, &value.0, PropertyConditionFlags_IgnoreCase)? };
            condition = Some(match condition {
                None => next,
                Some(previous) => unsafe { self.automation.CreateOrCondition(&previous, &next)? },
            });
        }
        condition.ok_or_else(|| Error::from(HRESULT(-1)))
    }

    fn matches(&self, window: &IUIAutomationElement, names: &[&str]) -> Result<Vec<IUIAutomationElement>> {
        let condition = self.names(names)?;
        let found = unsafe { window.FindAll(TreeScope_Descendants, &condition)? };
        let count = unsafe { found.Length()? };
        Ok((0..count).filter_map(|i| unsafe { found.GetElement(i) }.ok()).collect())
    }

    /// Teams often exposes the same action twice (toolbar plus overflow). Prefer an enabled,
    /// on-screen match that supports `pattern`.
    fn find_control(&self, window: &IUIAutomationElement, names: &[&str], pattern: UIA_PATTERN_ID) -> Option<IUIAutomationElement> {
        let mut control: Option<IUIAutomationElement> = None;
        let mut enabled = false;
        for item in self.matches(window, names).ok()? {
            if offscreen(&item) || unsafe { item.GetCurrentPattern(pattern) }.is_err() {
                continue;
            }
            let item_enabled = is_enabled(&item);
            if control.is_none() || (!enabled && item_enabled) {
                control = Some(item);
                enabled = item_enabled;
            }
        }
        control
    }

    fn same(&self, a: &IUIAutomationElement, b: &IUIAutomationElement) -> bool {
        unsafe { self.automation.CompareElements(a, b) }.map(|v| v.as_bool()).unwrap_or(false)
    }
}

impl Drop for Uia {
    fn drop(&mut self) {
        // Release the automation object while COM is still initialized on this thread.
        unsafe {
            ManuallyDrop::drop(&mut self.automation);
            CoUninitialize();
        }
    }
}

struct OwnedVariant(VARIANT);

impl OwnedVariant {
    fn bstr(text: &str) -> Self {
        let mut value = VARIANT::default();
        unsafe {
            let inner = &mut *value.Anonymous.Anonymous;
            inner.vt = VT_BSTR;
            inner.Anonymous.bstrVal = ManuallyDrop::new(BSTR::from(text));
        }
        OwnedVariant(value)
    }
}

impl Drop for OwnedVariant {
    fn drop(&mut self) {
        let _ = unsafe { VariantClear(&mut self.0) };
    }
}

fn name(element: &IUIAutomationElement) -> String {
    unsafe { element.CurrentName() }.map(|n| n.to_string()).unwrap_or_default()
}
fn offscreen(element: &IUIAutomationElement) -> bool {
    unsafe { element.CurrentIsOffscreen() }.map(|v| v.as_bool()).unwrap_or(true)
}
fn is_enabled(element: &IUIAutomationElement) -> bool {
    unsafe { element.CurrentIsEnabled() }.map(|v| v.as_bool()).unwrap_or(false)
}
fn control_type(element: &IUIAutomationElement) -> UIA_CONTROLTYPE_ID {
    unsafe { element.CurrentControlType() }.unwrap_or_default()
}
fn pattern<T: Interface>(element: &IUIAutomationElement, id: UIA_PATTERN_ID) -> Option<T> {
    unsafe { element.GetCurrentPatternAs::<T>(id) }.ok()
}
fn contains(list: &[&str], label: &str) -> bool {
    list.iter().any(|item| item.eq_ignore_ascii_case(label))
}
fn overlaps(found: &HashSet<String>, list: &[&str]) -> bool {
    list.iter().any(|item| found.contains(&item.to_lowercase()))
}

// ---- Windows of the Teams app ----

fn teams_processes() -> HashSet<u32> {
    let mut found = HashSet::new();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return found };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more {
            let end = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
            let exe = String::from_utf16_lossy(&entry.szExeFile[..end]);
            if exe.eq_ignore_ascii_case("ms-teams.exe") || exe.eq_ignore_ascii_case("Teams.exe") {
                found.insert(entry.th32ProcessID);
            }
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = windows::Win32::Foundation::CloseHandle(snapshot);
    }
    found
}

unsafe extern "system" fn collect(hwnd: HWND, state: LPARAM) -> BOOL {
    let list = &mut *(state.0 as *mut Vec<HWND>);
    list.push(hwnd);
    BOOL(1)
}

fn teams_windows() -> Vec<HWND> {
    let processes = teams_processes();
    if processes.is_empty() {
        return Vec::new();
    }
    let mut all: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut all as *mut Vec<HWND> as isize));
    }
    all.into_iter()
        .filter(|&hwnd| {
            let mut pid = 0;
            unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
            processes.contains(&pid) && unsafe { IsWindowVisible(hwnd) }.as_bool()
        })
        .collect()
}

struct PreJoin {
    hwnd: HWND,
    window: IUIAutomationElement,
    join: IUIAutomationElement,
}

fn find_pre_join(uia: &Uia) -> Vec<PreJoin> {
    teams_windows()
        .into_iter()
        .filter_map(|hwnd| {
            let window = unsafe { uia.automation.ElementFromHandle(hwnd) }.ok()?;
            let join = uia.find_control(&window, JOIN_LABELS, UIA_InvokePatternId)?;
            Some(PreJoin { hwnd, window, join })
        })
        .collect()
}

// ---- Joining ----

/// Opens the meeting in the Teams app and presses Join with mic and camera off.
/// `observe` hears about the meeting window as soon as it appears, before Join is pressed.
pub fn open_and_join(url: &str, cancel: &Cancel, observe: &Mutex<Option<MeetingWindow>>) -> Result<JoinResult> {
    let uia = Uia::new()?;
    let baseline: Vec<IUIAutomationElement> = find_pre_join(&uia).into_iter().map(|screen| screen.join).collect();
    check(cancel)?;
    let link = desktop_link(url).ok_or_else(|| Error::from(HRESULT(-1)))?;
    if let Err(error) = paths::open(&link) {
        log::warn(format!("The Teams app protocol did not open: {error}"));
        if let Err(fallback) = paths::open(url) {
            log::error("Open meeting in browser", fallback);
        }
        return Ok(JoinResult { window: None, requested: false });
    }

    // A slow first scan must not skip the join: keep watching for the new pre-join window.
    let started = Instant::now();
    let mut tracked: Option<HWND> = None;
    while started.elapsed() < Duration::from_secs(60) {
        check(cancel)?;
        let screens = find_pre_join(&uia);
        let fresh = screens.into_iter().find(|screen| {
            !baseline.iter().any(|old| uia.same(old, &screen.join)) && tracked.map_or(true, |t| t == screen.hwnd)
        });
        if let Some(screen) = fresh {
            if tracked.is_none() {
                tracked = Some(screen.hwnd);
                *observe.lock().unwrap() = Some(MeetingWindow::new(screen.hwnd));
            }
            match try_join_pre_join(&uia, &screen.window, &screen.join, cancel) {
                Ok(true) => return Ok(JoinResult { window: *observe.lock().unwrap(), requested: true }),
                Err(error) if is_cancelled(&error) => return Err(error),
                _ => {}
            }
        }
        sleep(Duration::from_millis(500));
    }
    log::warn(format!("Teams did not present a joinable pre-join screen for {}.", log::redact(url)));
    Ok(JoinResult { window: *observe.lock().unwrap(), requested: false })
}

fn try_join_pre_join(uia: &Uia, window: &IUIAutomationElement, join: &IUIAutomationElement, cancel: &Cancel) -> Result<bool> {
    check(cancel)?;
    // Re-read changed controls on a later pass before pressing Join.
    if !device_matches(uia, window, CAMERA_NAMES, CAMERA_OFF, CAMERA_ON) {
        return Ok(false);
    }
    if !no_audio(uia, window) && !device_matches(uia, window, MIC_NAMES, MIC_OFF, MIC_ON) {
        return Ok(false);
    }
    check(cancel)?;
    if !is_enabled(join) {
        return Ok(false);
    }
    let Some(invoke) = pattern::<IUIAutomationInvokePattern>(join, UIA_InvokePatternId) else { return Ok(false) };
    unsafe { invoke.Invoke()? };
    Ok(true)
}

/// True when the device is already off. Otherwise switches it off and returns false so the
/// next pass re-reads the screen.
fn device_matches(uia: &Uia, window: &IUIAutomationElement, names: &[&str], off: &[&str], on: &[&str]) -> bool {
    let actions: Vec<&str> = off.iter().chain(on.iter()).copied().collect();
    let action = uia
        .find_control(window, &actions, UIA_TogglePatternId)
        .or_else(|| uia.find_control(window, &actions, UIA_InvokePatternId));
    if let Some(action) = action {
        let label = name(&action);
        if contains(off, &label) {
            return true;
        }
        if !contains(on, &label) {
            return false;
        }
        if is_enabled(&action) {
            if let Some(toggle) = pattern::<IUIAutomationTogglePattern>(&action, UIA_TogglePatternId) {
                let _ = unsafe { toggle.Toggle() };
            } else if let Some(invoke) = pattern::<IUIAutomationInvokePattern>(&action, UIA_InvokePatternId) {
                let _ = unsafe { invoke.Invoke() };
            }
        }
        return false;
    }
    if let Some(button) = uia.find_control(window, names, UIA_TogglePatternId) {
        if let Some(toggle) = pattern::<IUIAutomationTogglePattern>(&button, UIA_TogglePatternId) {
            let state = unsafe { toggle.CurrentToggleState() }.unwrap_or(ToggleState_Indeterminate);
            if state == ToggleState_Off {
                return true;
            }
            if state != ToggleState_Indeterminate && is_enabled(&button) {
                let _ = unsafe { toggle.Toggle() };
            }
        }
    }
    false
}

fn no_audio(uia: &Uia, window: &IUIAutomationElement) -> bool {
    uia.find_control(window, &["Audio off", "Don't use audio"], UIA_SelectionItemPatternId)
        .and_then(|option| pattern::<IUIAutomationSelectionItemPattern>(&option, UIA_SelectionItemPatternId))
        .and_then(|selection| unsafe { selection.CurrentIsSelected() }.ok())
        .is_some_and(|selected| selected.as_bool())
}

// ---- Status ----

pub fn read_status(target: &MeetingWindow) -> Option<Phase> {
    let uia = Uia::new().ok()?;
    read_status_with(&uia, target)
}

fn read_status_with(uia: &Uia, target: &MeetingWindow) -> Option<Phase> {
    if !target.exists() {
        return Some(Phase::Ended);
    }
    let window = uia.window(target).ok()?;
    let all: Vec<&str> = [LOBBY_MESSAGES, LOBBY_LABELS, JOIN_LABELS, ATTENDEE_ACTIONS, MEETING_ACTIONS, LEAVE_ACTIONS].concat();
    let mut labels = HashSet::new();
    let mut actions = HashSet::new();
    for item in uia.matches(&window, &all).ok()? {
        if offscreen(&item) {
            continue;
        }
        let label = name(&item).to_lowercase();
        if is_enabled(&item) && control_type(&item) == UIA_ButtonControlTypeId {
            actions.insert(label.clone());
        }
        labels.insert(label);
    }
    classify_status(
        overlaps(&labels, LOBBY_MESSAGES),
        overlaps(&labels, LOBBY_LABELS),
        overlaps(&actions, JOIN_LABELS),
        overlaps(&actions, ATTENDEE_ACTIONS),
        overlaps(&actions, MEETING_ACTIONS),
        overlaps(&actions, LEAVE_ACTIONS),
    )
}
