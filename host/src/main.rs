//! Homeroom Lite. A tray app with a resizable WebView2 window around the dashboard in Homeroom/.
//! Joins each Teams class on time, mic and camera off. It never writes in the meeting chat.
#![windows_subsystem = "windows"]

mod host;
mod links;
mod log;
mod paths;
mod policy;
mod prefs;
mod schedule;
mod selftest;
mod teams;
mod update;
mod window;

use host::{Host, Job, Notify};
use prefs::{Preferences, Store};
use serde::Deserialize;
use std::time::{Duration, Instant};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tray_icon::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

/// When the process started, for the startup timing in the log.
pub static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();

pub enum UserEvent {
    Reopen,
    Menu(MenuEvent),
    Tray(TrayIconEvent),
    Ipc(String),
    Job(Job),
}

#[derive(Clone)]
struct Proxy(EventLoopProxy<UserEvent>);

impl Notify for Proxy {
    fn job(&self, job: Job) {
        let _ = self.0.send_event(UserEvent::Job(job));
    }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Request {
    action: String,
    value: Option<String>,
    enabled: bool,
    subject: Option<String>,
    id: Option<String>,
}

struct TrayMenu {
    open: MenuItem,
    status: MenuItem,
    pause: MenuItem,
    startup: CheckMenuItem,
    subjects: Vec<(String, MenuItem)>,
    practice: MenuItem,
    teams: MenuItem,
    browser: MenuItem,
    exit: MenuItem,
}

impl TrayMenu {
    fn build(prefs: &Preferences) -> (Menu, TrayMenu) {
        let menu = Menu::new();
        let items = TrayMenu {
            open: MenuItem::new("Open Homeroom", true, None),
            status: MenuItem::new("No active meeting", false, None),
            pause: MenuItem::new("Pause auto-join", true, None),
            startup: CheckMenuItem::new("Start with Windows", true, paths::startup_enabled(), None),
            subjects: schedule::SUBJECTS
                .iter()
                .map(|s| (s.to_string(), MenuItem::new(*s, prefs.link_for(s).is_some(), None)))
                .collect(),
            practice: MenuItem::new("Test Teams link from clipboard", true, None),
            teams: MenuItem::new("Open Teams", false, None),
            browser: MenuItem::new("Open meeting in browser", false, None),
            exit: MenuItem::new("Exit Homeroom", true, None),
        };
        let join = Submenu::new("Join a class", true);
        for (_, item) in &items.subjects {
            let _ = join.append(item);
        }
        let _ = menu.append_items(&[
            &items.open,
            &items.status,
            &items.pause,
            &items.startup,
            &join,
            &items.practice,
            &items.teams,
            &items.browser,
            &PredefinedMenuItem::separator(),
            &items.exit,
        ]);
        (menu, items)
    }

    fn refresh<N: Notify>(&self, tray: &TrayIcon, host: &Host<N>) {
        let auto = host.prefs.auto_join;
        self.pause.set_text(if auto { "Pause auto-join" } else { "Resume auto-join" });
        self.status.set_text(host.status_text().unwrap_or_else(|| "No active meeting".into()));
        self.teams.set_enabled(host.has_meeting());
        self.browser.set_enabled(host.has_meeting());
        for (subject, item) in &self.subjects {
            item.set_enabled(host.prefs.link_for(subject).is_some());
        }
        let tip = format!("{} · {}", paths::APP_NAME, if auto { "Auto-join on" } else { "Auto-join paused" });
        let _ = tray.set_tooltip(Some(tip));
    }
}

fn main() {
    START.get_or_init(Instant::now);
    // Panics abort the process (Cargo.toml), which would leave no trace: write it down first.
    std::panic::set_hook(Box::new(|info| {
        let thread = std::thread::current();
        log::error(format!("Crashed on the {} thread", thread.name().unwrap_or("unnamed")), info);
    }));
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--self-test") {
        std::process::exit(selftest::run(args.get(1).map(String::as_str)));
    }
    let tray_start = args.iter().any(|a| a == "--tray");
    let verification = match args.as_slice() {
        [flag, file] if flag == "--verify-desktop" => Some(std::path::PathBuf::from(file)),
        _ => None,
    };

    let mut instance_name = paths::instance_name();
    if verification.is_some() {
        instance_name.push_str(".Verify");
    }
    let instance = match paths::Instance::claim(&instance_name, tray_start) {
        Ok(Some(instance)) => instance,
        Ok(None) => return,
        Err(error) => {
            log::error("Claim single instance", error);
            return;
        }
    };

    let store = Store::new(paths::data_dir().join("preferences.json"), true);
    let mut seed = paths::exe_dir().join("meeting-links.local.json");
    if !seed.exists() {
        seed = paths::exe_dir().join("..").join("meeting-links.local.json");
    }
    let prefs = store.load(&seed);
    log::info(format!("Preferences loaded (auto-join {}, catch-up {} minutes).", prefs.auto_join, prefs.catch_up_minutes));

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    // Another copy asks us to show the window by signalling the named event.
    {
        let proxy = proxy.clone();
        std::thread::spawn(move || {
            while instance.wait() {
                if proxy.send_event(UserEvent::Reopen).is_err() {
                    break;
                }
            }
        });
    }
    {
        let proxy = proxy.clone();
        MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |event: MenuEvent| {
            let _ = proxy.send_event(UserEvent::Menu(event));
        })));
    }
    {
        let proxy = proxy.clone();
        TrayIconEvent::set_event_handler(Some(move |event| {
            let _ = proxy.send_event(UserEvent::Tray(event));
        }));
    }

    let mut host = Host::new(Proxy(proxy.clone()), store, prefs, None);
    // The window and WebView start right away, hidden, so opening it later is instant.
    let mut window = match window::Dashboard::create(&event_loop, proxy.clone(), verification.clone()) {
        Ok(window) => window,
        Err(error) => {
            log::error("Create the dashboard window", &error);
            if let Some(file) = &verification {
                let _ = std::fs::write(file, format!("Failed: {error}"));
                std::process::exit(1);
            }
            return;
        }
    };
    if !tray_start {
        window.request_show();
    }

    let (menu, items) = TrayMenu::build(&host.prefs);
    let mut tray: Option<TrayIcon> = None;
    let mut last_tick = Instant::now() - Duration::from_secs(1);

    event_loop.run(move |event, _target, control_flow| {
        match event {
            Event::NewEvents(StartCause::Init) => {
                // The tray icon has to be created once the loop is running.
                let icon = tray_icon::Icon::from_resource(1, None).ok();
                let mut builder = TrayIconBuilder::new().with_menu(Box::new(menu.clone())).with_tooltip(paths::APP_NAME);
                if let Some(icon) = icon {
                    builder = builder.with_icon(icon);
                }
                match builder.with_menu_on_left_click(false).build() {
                    Ok(icon) => tray = Some(icon),
                    Err(error) => log::error("Create tray icon", error),
                }
            }
            Event::UserEvent(UserEvent::Reopen) => window.request_show(),
            Event::UserEvent(UserEvent::Tray(TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }))
            | Event::UserEvent(UserEvent::Tray(TrayIconEvent::DoubleClick { .. })) => window.request_show(),
            Event::UserEvent(UserEvent::Tray(_)) => {}
            Event::UserEvent(UserEvent::Menu(event)) => {
                let id = event.id();
                if id == items.open.id() {
                    window.request_show();
                } else if id == items.pause.id() {
                    let enabled = !host.prefs.auto_join;
                    host.set_auto_join(enabled);
                } else if id == items.startup.id() {
                    host.set_startup(items.startup.is_checked());
                    items.startup.set_checked(paths::startup_enabled());
                } else if id == items.practice.id() {
                    match paths::clipboard_text() {
                        Some(text) => host.practice(&text),
                        None => log::warn("Couldn't read the clipboard."),
                    }
                } else if id == items.teams.id() {
                    host.focus_meeting();
                } else if id == items.browser.id() {
                    host.open_browser();
                } else if id == items.exit.id() {
                    window.save_geometry();
                    host.shutdown();
                    tray = None;
                    *control_flow = ControlFlow::Exit;
                    return;
                } else if let Some((subject, _)) = items.subjects.iter().find(|(_, item)| id == item.id()) {
                    host.join_subject(subject);
                }
                window.push_state(&mut host);
            }
            Event::UserEvent(UserEvent::Ipc(body)) => {
                let Ok(request) = serde_json::from_str::<Request>(&body) else { return };
                let verifying = window.verifying();
                match request.action.as_str() {
                    "ready" => window.ready(),
                    "minimizeWindow" => window.minimize(),
                    "closeWindow" => window.hide(),
                    "verifyResult" => window.verify_result(request.value.as_deref().unwrap_or_default()),
                    _ if verifying => {}
                    "setAutoJoin" => host.set_auto_join(request.enabled),
                    "setStartup" => {
                        host.set_startup(request.enabled);
                        items.startup.set_checked(paths::startup_enabled());
                    }
                    "saveLink" => {
                        host.save_link(
                            request.subject.as_deref().unwrap_or_default(),
                            request.value.as_deref().unwrap_or_default(),
                            request.id.as_deref(),
                        );
                    }
                    "clearError" => host.clear_error(),
                    "joinClass" => host.join_subject(request.value.as_deref().unwrap_or_default()),
                    "practice" => host.practice(request.value.as_deref().unwrap_or_default()),
                    "installUpdate" => host.install_update(request.value.as_deref().unwrap_or_default()),
                    _ => {}
                }
                window.push_state(&mut host);
            }
            Event::UserEvent(UserEvent::Job(job)) => {
                host.job(job);
                if host.exit_for_update {
                    // The installer is running and will open Homeroom again when it is done.
                    window.save_geometry();
                    host.shutdown();
                    tray = None;
                    *control_flow = ControlFlow::Exit;
                    return;
                }
                window.push_state(&mut host);
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => window.hide(),
            Event::WindowEvent { event: WindowEvent::Moved(_) | WindowEvent::Resized(_), .. } => window.note_geometry(),
            _ => {}
        }

        if let Some(code) = window.verification_finished() {
            host.shutdown();
            std::process::exit(code);
        }

        if last_tick.elapsed() >= Duration::from_secs(1) {
            last_tick = Instant::now();
            if !window.verifying() {
                host.tick();
            }
            window.tick();
            if let Some(tray) = &tray {
                items.refresh(tray, &host);
            }
        }
        *control_flow = ControlFlow::WaitUntil(last_tick + Duration::from_secs(1));
    });
}
