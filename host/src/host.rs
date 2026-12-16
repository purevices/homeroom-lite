//! The background brain. Lives on the UI thread; anything that
//! talks to Teams runs on a worker thread and reports back as a `Job` event.

use crate::links::{hint, valid};
use crate::paths::{self, APP_NAME};
use crate::policy::{self, JoinScheduler, MeetingTracker, Phase};
use crate::prefs::{Preferences, Store};
use crate::schedule::{self, Period, SUBJECTS};
use crate::teams::{self, JoinResult, MeetingWindow};
use crate::log;
use chrono::{DateTime, Duration, NaiveDateTime, Utc};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Results coming back from worker threads.
pub enum Job {
    Joined { id: u64, result: Result<JoinResult, String>, cancelled: bool },
    Scanned { generation: u64, phase: Option<Phase> },
    /// An update installer finished downloading (its path), or failed.
    Updated { result: Result<std::path::PathBuf, String> },
}

/// Anything that can carry a finished job back to the UI thread.
pub trait Notify: Clone + Send + 'static {
    fn job(&self, job: Job);
}

struct Joining {
    id: u64,
    cancel: teams::Cancel,
}

pub struct Host<N: Notify> {
    notify: N,
    store: Store,
    pub prefs: Preferences,
    settings_available: bool,
    scheduler: JoinScheduler,
    tracker: MeetingTracker,
    browser_url: Option<String>,
    missing_link_key: Option<String>,
    meeting_period: Option<Period>,
    phase: Option<Phase>,
    meeting_window: Option<MeetingWindow>,
    scan_started: Option<DateTime<Utc>>,
    scan_after: DateTime<Utc>,
    scan_generation: u64,
    scan_timed_out: bool,
    phase_changed: DateTime<Utc>,
    joining: Option<Joining>,
    /// Whether the latest join came from the timetable. Only those are cancelled at class end or on pause.
    join_scheduled: bool,
    /// The last settings failure and the dashboard page it belongs to ("general" or "links").
    settings_error: Option<(&'static str, String)>,
    /// The id of the latest link save from the dashboard and whether it was stored.
    link_result: Option<(String, bool)>,
    next_id: u64,
    /// Short notices for the tray tooltip; the dashboard shows `status`.
    pub notice: Option<String>,
    /// An update is downloading.
    updating: bool,
    /// The update installer is running: Homeroom must exit so it can be replaced.
    pub exit_for_update: bool,
}

fn clock() -> NaiveDateTime {
    schedule::qatar_now()
}

impl<N: Notify> Host<N> {
    pub fn new(notify: N, store: Store, prefs: Preferences, startup_message: Option<String>) -> Self {
        let settings_available = startup_message.is_none();
        log::info(format!("Starting {APP_NAME} (Rust host, auto-join {}).", prefs.auto_join));
        Host {
            notify,
            store,
            prefs,
            settings_available,
            scheduler: JoinScheduler::default(),
            tracker: MeetingTracker::default(),
            browser_url: None,
            missing_link_key: None,
            meeting_period: None,
            phase: None,
            meeting_window: None,
            scan_started: None,
            scan_after: DateTime::<Utc>::MIN_UTC,
            scan_generation: 0,
            scan_timed_out: false,
            phase_changed: Utc::now(),
            joining: None,
            join_scheduled: false,
            settings_error: None,
            link_result: None,
            next_id: 0,
            notice: startup_message,
            updating: false,
            exit_for_update: false,
        }
    }

    fn id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    fn status(&mut self, message: impl Into<String>) {
        let message = message.into();
        log::info(format!("Notice: {message}"));
        self.notice = Some(message);
    }

    // ---- Every second ----

    pub fn tick(&mut self) {
        let now = clock();
        self.poll_meeting();
        let due = schedule::due(now, self.prefs.catch_up_minutes, &self.prefs.no_class_dates, &self.prefs.early_dismissal);
        if let Some(due) = due.filter(|_| self.prefs.auto_join && self.joining.is_none()) {
            let subject = due.label().to_string();
            match self.prefs.link_for(&subject).map(str::to_string) {
                None => {
                    if self.missing_link_key.as_deref() != Some(&due.key()) {
                        self.missing_link_key = Some(due.key());
                        log::warn(format!("{subject} has no meeting link."));
                        self.status(format!("{subject} has no meeting link."));
                    }
                }
                Some(url) => {
                    if self.scheduler.should_attempt(&due, Utc::now(), self.prefs.opened.contains(&due.key())) {
                        self.join(Some(due), url, true);
                    }
                }
            }
        }
        if let Some(joining) = &self.joining {
            if policy::should_cancel_join_at_end(now, self.meeting_period.as_ref(), self.join_scheduled) {
                joining.cancel.store(true, Ordering::Relaxed);
            }
        }
        let practice_over = self.meeting_period.is_none()
            && policy::should_clear_practice(
                self.phase,
                self.meeting_window.is_none() && self.joining.is_none(),
                self.phase_changed,
                Utc::now(),
            );
        if practice_over
            || policy::should_clear_meeting(now, self.meeting_period.as_ref(), self.phase, self.phase_changed, Utc::now())
        {
            self.clear_meeting();
        }
    }

    // ---- Joining ----

    fn join(&mut self, period: Option<Period>, url: String, scheduled: bool) {
        if self.joining.is_some() {
            return;
        }
        let now = clock();
        self.clear_meeting();
        let counts = period.as_ref().is_some_and(|p| p.start > NaiveDateTime::MIN && now < p.end);
        let attempt = match (&period, counts) {
            (Some(p), true) => self.scheduler.record_attempt(p, Utc::now()),
            _ => 0,
        };
        let label = period.as_ref().map_or("practice".to_string(), |p| p.label().to_string());
        self.meeting_period = period;
        self.browser_url = Some(url.clone());
        self.set_phase(Phase::Opening);
        log::info(format!(
            "Joining {label} ({}, attempt {attempt}) {}",
            if scheduled { "scheduled" } else { "manual" },
            log::redact(&url)
        ));
        let id = self.id();
        let cancel: teams::Cancel = Arc::new(AtomicBool::new(false));
        self.joining = Some(Joining { id, cancel: cancel.clone() });
        self.join_scheduled = scheduled;
        let notify = self.notify.clone();
        std::thread::spawn(move || {
            let observed = Mutex::new(None);
            let result = teams::open_and_join(&url, &cancel, &observed);
            let cancelled = cancel.load(Ordering::Relaxed) || result.as_ref().is_err_and(teams::is_cancelled);
            notify.job(Job::Joined { id, result: result.map_err(|e| e.message().to_string()), cancelled });
        });
    }

    fn joined(&mut self, id: u64, result: Result<JoinResult, String>, cancelled: bool) {
        if self.joining.take_if(|j| j.id == id).is_none() {
            return;
        }
        let label = self.meeting_period.as_ref().map_or("practice".to_string(), |p| p.label().to_string());
        if cancelled {
            self.clear_meeting();
            return;
        }
        match result {
            Err(error) => {
                log::error(format!("Join {label}"), error);
                self.set_phase(Phase::NeedsAttention);
            }
            Ok(result) => {
                self.meeting_window = result.window;
                self.tracker.begin(Utc::now());
                if result.requested {
                    if result.window.is_none() {
                        log::warn(format!("Teams accepted the join but no meeting window was tracked for {label}."));
                        self.set_phase(Phase::NeedsAttention);
                    } else {
                        self.set_phase(Phase::Connecting);
                    }
                    let now = clock();
                    if let Some(period) = self.meeting_period.clone().filter(|p| p.start > NaiveDateTime::MIN && now < p.end) {
                        if let Err(error) = self.store.record(&mut self.prefs, &period) {
                            log::error("Save launch history", error);
                            self.status("Couldn't save the class launch history.");
                        }
                    }
                    log::info(format!("Teams join requested for {label}."));
                } else {
                    self.set_phase(Phase::NeedsAttention);
                    log::warn(format!("Teams join was not requested for {label}."));
                }
            }
        }
    }

    fn clear_meeting(&mut self) {
        self.phase = None;
        self.meeting_period = None;
        self.meeting_window = None;
        self.scan_started = None;
        self.scan_generation += 1;
        self.scan_timed_out = false;
        self.tracker.reset();
        self.browser_url = None;
        self.scan_after = DateTime::<Utc>::MIN_UTC;
    }

    // ---- Watching the meeting ----

    fn poll_meeting(&mut self) {
        let Some(target) = self.meeting_window else { return };
        let now = Utc::now();
        match self.scan_started {
            None => {
                if now < self.scan_after {
                    return;
                }
                self.scan_started = Some(now);
                self.scan_timed_out = false;
                self.scan_generation += 1;
                let generation = self.scan_generation;
                let notify = self.notify.clone();
                std::thread::spawn(move || {
                    let phase = teams::read_status(&target);
                    notify.job(Job::Scanned { generation, phase });
                });
            }
            Some(started) => {
                if !self.scan_timed_out && policy::scan_timed_out(now, started) {
                    self.scan_timed_out = true;
                    log::warn("Teams status scan timed out.");
                    self.set_phase(Phase::NeedsAttention);
                }
                if policy::scan_abandoned(now, started) {
                    self.scan_generation += 1;
                    self.scan_started = None;
                    self.scan_timed_out = false;
                    self.scan_after = now + Duration::seconds(5);
                    log::warn("Abandoned a stuck Teams status scan.");
                }
            }
        }
    }

    fn scanned(&mut self, generation: u64, seen: Option<Phase>) {
        if generation != self.scan_generation || self.scan_started.is_none() {
            return;
        }
        let now = Utc::now();
        self.scan_started = None;
        self.scan_timed_out = false;
        self.scan_after = now + Duration::seconds(1);
        let next = self.tracker.observe(seen, now);
        if seen == Some(Phase::Ended) {
            self.meeting_window = None;
        }
        if let Some(next) = next {
            self.set_phase(next);
        }
    }

    fn set_phase(&mut self, state: Phase) {
        if self.phase == Some(state) {
            return;
        }
        self.phase = Some(state);
        self.phase_changed = Utc::now();
        let subject = self.meeting_period.as_ref().map_or("Practice", |p| p.label()).to_string();
        log::info(format!("Phase {state:?} for {subject}."));
        if state != Phase::Opening {
            if let Some(text) = self.status_text() {
                self.status(text);
            }
        }
    }

    pub fn status_text(&self) -> Option<String> {
        let subject = self.meeting_period.as_ref().map_or("Practice", |p| p.label());
        Some(match self.phase? {
            Phase::Opening => format!("{subject} · Opening Teams"),
            Phase::Connecting => format!("{subject} · Join requested"),
            Phase::Lobby => format!("{subject} · Waiting in the lobby"),
            Phase::InMeeting => format!("{subject} · In meeting"),
            Phase::NeedsAttention => format!("{subject} · Check Teams"),
            Phase::Ended => format!("{subject} · Meeting ended"),
        })
    }

    pub fn job(&mut self, job: Job) {
        match job {
            Job::Joined { id, result, cancelled } => self.joined(id, result, cancelled),
            Job::Scanned { generation, phase } => self.scanned(generation, phase),
            Job::Updated { result } => self.updated(result),
        }
    }

    // ---- Updates ----

    /// Downloads the release installer at `url` (checked: this project's releases only), then runs it.
    pub fn install_update(&mut self, url: &str) {
        if self.updating || self.exit_for_update {
            return;
        }
        if !crate::update::trusted(url) {
            self.settings_error = Some(("general", "That update link isn't from Homeroom's releases.".into()));
            return;
        }
        log::info(format!("Downloading update {url}"));
        self.updating = true;
        self.settings_error = None;
        let notify = self.notify.clone();
        let url = url.to_string();
        std::thread::spawn(move || {
            notify.job(Job::Updated { result: crate::update::download(&url) });
        });
    }

    fn updated(&mut self, result: Result<std::path::PathBuf, String>) {
        self.updating = false;
        let installed = result.and_then(|msi| crate::update::install(&msi).map_err(|e| e.to_string()));
        match installed {
            Ok(()) => {
                log::info("Update installer started; exiting so it can replace Homeroom.");
                self.exit_for_update = true;
            }
            Err(error) => {
                log::error("Update", &error);
                self.settings_error = Some(("general", "Couldn't download the update. Check your internet and try again.".into()));
            }
        }
    }

    // ---- Settings from the dashboard and tray ----

    fn try_save(&self) -> bool {
        match self.store.save(&self.prefs) {
            Ok(()) => true,
            Err(error) => {
                log::error("Save preferences", error);
                false
            }
        }
    }

    pub fn set_auto_join(&mut self, enabled: bool) {
        if !self.settings_available || self.prefs.auto_join == enabled {
            return;
        }
        self.prefs.auto_join = enabled;
        if !self.try_save() {
            self.prefs.auto_join = !enabled;
            self.status("Couldn't save the auto-join setting.");
            return;
        }
        if !enabled {
            if let Some(joining) = self.joining.as_ref().filter(|_| self.join_scheduled) {
                joining.cancel.store(true, Ordering::Relaxed);
            }
        }
        log::info(format!("Auto-join {}.", if enabled { "resumed" } else { "paused" }));
        self.status(if enabled { "Auto-join resumed." } else { "Auto-join paused." });
        if enabled {
            self.tick();
        }
    }

    pub fn set_startup(&mut self, enabled: bool) {
        match paths::set_startup(enabled) {
            Ok(()) => {
                self.settings_error = None;
                log::info(format!("Startup setting changed to {enabled}."));
                self.status(if enabled { format!("{APP_NAME} will start with Windows.") } else { "Start with Windows is off.".into() });
            }
            Err(error) => {
                log::error("Change startup setting", error);
                self.settings_error = Some(("general", "Couldn't change the Windows startup setting.".into()));
            }
        }
    }

    pub fn clear_error(&mut self) {
        self.settings_error = None;
    }

    /// `id` comes back in the dashboard state with the outcome, so the page knows when to close its form.
    pub fn save_link(&mut self, subject: &str, url: &str, id: Option<&str>) {
        let saved = self.store_link(subject, url);
        if let Some(id) = id {
            self.link_result = Some((id.to_string(), saved));
        }
    }

    fn store_link(&mut self, subject: &str, url: &str) -> bool {
        if !self.settings_available || !schedule::is_subject(subject) {
            return false;
        }
        let url = url.trim();
        if !valid(url) {
            self.settings_error = Some(("links", "That isn't a Teams meeting link.".into()));
            return false;
        }
        let previous = self.prefs.links.insert(subject.to_string(), url.to_string());
        if !self.try_save() {
            match previous {
                Some(old) => self.prefs.links.insert(subject.to_string(), old),
                None => self.prefs.links.remove(subject),
            };
            self.settings_error = Some(("links", format!("Couldn't save the {subject} link.")));
            return false;
        }
        self.settings_error = None;
        log::info(format!("Saved the {subject} meeting link."));
        true
    }

    pub fn join_subject(&mut self, subject: &str) {
        if !schedule::is_subject(subject) {
            return;
        }
        let Some(url) = self.prefs.link_for(subject).map(str::to_string) else { return };
        let now = clock();
        let period = schedule::on(now.date())
            .into_iter()
            .find(|p| p.subject.as_deref() == Some(subject) && now >= p.start - Duration::minutes(5) && now < p.end)
            .unwrap_or_else(|| Period::new(Some(subject), NaiveDateTime::MIN, NaiveDateTime::MIN));
        self.join(Some(period), url, false);
    }

    pub fn practice(&mut self, url: &str) {
        let url = url.trim();
        if self.joining.is_some() {
            return;
        }
        if !valid(url) {
            self.status("Copy a valid Microsoft Teams meeting link first.");
            return;
        }
        self.join(None, url.to_string(), false);
    }

    pub fn focus_meeting(&mut self) {
        if self.meeting_window.is_some_and(|w| w.focus()) {
            return;
        }
        let Some(url) = self.browser_url.clone() else { return };
        let opened = crate::links::desktop_link(&url).map(|link| paths::open(&link));
        if !matches!(opened, Some(Ok(()))) {
            self.open_browser();
        }
    }

    pub fn open_browser(&mut self) {
        let Some(url) = self.browser_url.clone() else { return };
        if let Err(error) = paths::open(&url) {
            log::error("Open browser", error);
            self.status("Windows couldn't open the browser link.");
        }
    }

    pub fn has_meeting(&self) -> bool {
        self.browser_url.is_some()
    }

    pub fn dashboard_state(&mut self) -> Value {
        let linked: Vec<&str> = SUBJECTS.iter().copied().filter(|s| self.prefs.link_for(s).is_some()).collect();
        let hints: serde_json::Map<String, Value> = linked
            .iter()
            .filter_map(|s| Some((s.to_string(), Value::String(hint(self.prefs.link_for(s)?)?))))
            .collect();
        json!({
            "platform": "windows",
            "nativeFrame": true,
            "autoJoin": self.prefs.auto_join,
            "startup": paths::startup_enabled(),
            "linkHints": hints,
            "subjects": SUBJECTS,
            "settingsError": self.settings_error.as_ref().map(|(_, message)| message),
            "settingsErrorScope": self.settings_error.as_ref().map(|(scope, _)| scope),
            "linkResult": self.link_result.as_ref().map(|(id, ok)| json!({ "id": id, "ok": ok })),
            "catchUpMinutes": self.prefs.catch_up_minutes,
            "settingsAvailable": self.settings_available,
            "status": self.status_text(),
            "linkedSubjects": linked,
            "updating": self.updating || self.exit_for_update,
        })
    }

    pub fn shutdown(&mut self) {
        if let Some(joining) = &self.joining {
            joining.cancel.store(true, Ordering::Relaxed);
        }
        log::info(format!("Stopped {APP_NAME}."));
    }
}
