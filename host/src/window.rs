//! The dashboard window: a normal, resizable Windows window with a dark title bar, holding a
//! WebView2 that serves the built dashboard from inside the exe. It stays hidden until the page
//! says it has painted, so there is never a blank white frame.

use crate::host::{Host, Notify};
use crate::{log, paths, UserEvent};
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tao::dpi::{LogicalSize, PhysicalPosition, PhysicalSize};
use tao::event_loop::{EventLoop, EventLoopProxy};
use tao::platform::windows::{IconExtWindows, WindowExtWindows};
use tao::window::{Icon, Theme, Window, WindowBuilder};
use wry::http::{header::CONTENT_TYPE, Request, Response, StatusCode};
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows};

#[derive(Embed)]
#[folder = "../Homeroom/dist/desktop"]
struct Assets;

const ORIGIN: &str = "http://homeroom.localhost/";
const PAGE: &str = "http://homeroom.localhost/desktop.html";

/// The page talks to `window.chrome.webview` as any WebView2 page would: objects go out with
/// postMessage and state comes back as message events. wry only passes strings, so this turns
/// outgoing objects into JSON and gives the host a way to hand state to the page's listeners.
const BRIDGE: &str = r#"(() => {
  const view = window.chrome && window.chrome.webview;
  if (!view) return;
  const post = view.postMessage.bind(view);
  const add = view.addEventListener.bind(view);
  const remove = view.removeEventListener.bind(view);
  const listeners = new Set();
  view.postMessage = (message) => post(typeof message === "string" ? message : JSON.stringify(message));
  view.addEventListener = (type, listener, ...rest) => type === "message" ? listeners.add(listener) : add(type, listener, ...rest);
  view.removeEventListener = (type, listener, ...rest) => type === "message" ? listeners.delete(listener) : remove(type, listener, ...rest);
  Object.defineProperty(window, "__homeroom", {
    value: (data) => listeners.forEach((listener) => { try { listener({ data }); } catch (error) { console.error(error); } }),
  });
})();"#;

#[derive(Serialize, Deserialize, Default, Clone, Copy)]
struct Geometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

fn geometry_file() -> PathBuf {
    paths::data_dir().join("homeroom-window.json")
}

fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "json" => "application/json",
        _ => "text/plain; charset=utf-8",
    }
}

fn serve(request: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let path = request.uri().path().trim_start_matches('/');
    let path = if path.is_empty() { "desktop.html" } else { path };
    match Assets::get(path) {
        Some(file) => Response::builder()
            .header(CONTENT_TYPE, mime(path))
            .header("Cache-Control", "no-store")
            .body(file.data)
            .unwrap(),
        None => Response::builder().status(StatusCode::NOT_FOUND).body(Cow::Borrowed(&b""[..])).unwrap(),
    }
}

enum Verify {
    Waiting,
    Wide { since: Instant },
    Narrowing { since: Instant },
    Narrow,
    Done(i32),
}

pub struct Dashboard {
    window: Window,
    webview: WebView,
    _context: WebContext,
    is_ready: bool,
    show_at: Option<Instant>,
    normal: Option<Geometry>,
    verification: Option<(PathBuf, Verify)>,
    created: Instant,
    /** Whether the page is told it is on screen. Hidden in the tray or minimized it is not, so its
     *  animations stop instead of running all day out of sight. */
    page_visible: bool,
}

impl Dashboard {
    pub fn create(event_loop: &EventLoop<UserEvent>, proxy: EventLoopProxy<UserEvent>, verification: Option<PathBuf>) -> Result<Dashboard, String> {
        // Paint black from the first frame, before the page loads.
        std::env::set_var("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF000000");

        let saved: Option<Geometry> = if verification.is_some() {
            None
        } else {
            std::fs::read_to_string(geometry_file()).ok().and_then(|text| serde_json::from_str(&text).ok())
        };
        let on_screen = |g: &Geometry| {
            event_loop.available_monitors().any(|m| {
                let (p, s) = (m.position(), m.size());
                g.x + 80 > p.x && g.y >= p.y - 8 && g.x < p.x + s.width as i32 - 80 && g.y < p.y + s.height as i32 - 80
            })
        };

        let mut builder = WindowBuilder::new()
            .with_title("Homeroom")
            .with_visible(false)
            .with_theme(Some(Theme::Dark))
            .with_background_color((0, 0, 0, 255))
            .with_min_inner_size(LogicalSize::new(720.0, 480.0))
            .with_window_icon(Icon::from_resource(1, None).ok());
        match saved.filter(|g| on_screen(g) && g.width >= 600 && g.height >= 400) {
            Some(g) => {
                builder = builder
                    .with_position(PhysicalPosition::new(g.x, g.y))
                    .with_inner_size(PhysicalSize::new(g.width, g.height))
                    .with_maximized(g.maximized);
            }
            None => {
                // 1240 × 940 when it fits, else most of the screen.
                let (mut width, mut height) = (1240.0, 940.0);
                if let Some(monitor) = event_loop.primary_monitor() {
                    let size = monitor.size().to_logical::<f64>(monitor.scale_factor());
                    width = f64::min(width, size.width - 48.0);
                    height = f64::min(height, size.height - 72.0);
                }
                builder = builder.with_inner_size(LogicalSize::new(width.max(720.0), height.max(480.0)));
            }
        }
        let window = builder.build(event_loop).map_err(|e| e.to_string())?;
        dark_frame(&window);

        let mut context = WebContext::new(Some(paths::data_dir().join(if verification.is_some() {
            "WebViewTest"
        } else {
            "WebView"
        })));
        let ipc = proxy.clone();
        let webview = WebViewBuilder::new_with_web_context(&mut context)
            .with_url(PAGE)
            .with_background_color((0, 0, 0, 255))
            .with_initialization_script(BRIDGE)
            .with_custom_protocol("homeroom".into(), |_, request| serve(request))
            .with_ipc_handler(move |request| {
                let _ = ipc.send_event(UserEvent::Ipc(request.into_body()));
            })
            .with_navigation_handler(|url| url.starts_with(ORIGIN))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_devtools(false)
            .with_default_context_menus(false)
            .with_browser_accelerator_keys(false)
            .build(&window)
            .map_err(|e| e.to_string())?;

        let normal = saved;
        Ok(Dashboard {
            window,
            webview,
            _context: context,
            is_ready: false,
            show_at: None,
            normal,
            verification: verification.map(|file| (file, Verify::Waiting)),
            created: *crate::START.get_or_init(Instant::now),
            page_visible: true,
        })
    }

    pub fn verifying(&self) -> bool {
        self.verification.is_some()
    }

    /// Show the window as soon as the page has painted (or after 3 s, whichever comes first).
    pub fn request_show(&mut self) {
        if self.is_ready {
            self.show();
        } else {
            self.show_at = Some(Instant::now() + Duration::from_secs(3));
        }
    }

    pub fn ready(&mut self) {
        if !self.is_ready {
            log::info(format!("Dashboard painted {} ms after the process started.", self.created.elapsed().as_millis()));
        }
        self.is_ready = true;
        if self.show_at.take().is_some() || self.verifying() {
            self.show();
        }
        if let Some((_, state @ Verify::Waiting)) = &mut self.verification {
            *state = Verify::Wide { since: Instant::now() };
        }
    }

    fn set_page_visible(&mut self, visible: bool) {
        if visible != self.page_visible {
            let _ = self.webview.set_visible(visible);
            self.page_visible = visible;
        }
    }

    fn show(&mut self) {
        self.show_at = None;
        self.set_page_visible(true);
        self.window.set_visible(true);
        self.window.set_minimized(false);
        self.window.set_focus();
    }

    pub fn hide(&mut self) {
        self.save_geometry();
        self.window.set_visible(false);
        self.set_page_visible(false);
    }

    pub fn minimize(&mut self) {
        self.window.set_minimized(true);
        self.set_page_visible(false);
    }

    pub fn note_geometry(&mut self) {
        // Minimized or restored from the taskbar: tell the page (only once it has painted, so the
        // first paint still happens while the window starts hidden).
        if self.is_ready && !self.verifying() {
            let shown = self.window.is_visible() && !self.window.is_minimized();
            self.set_page_visible(shown);
        }
        if self.window.is_visible() && !self.window.is_maximized() && !self.window.is_minimized() {
            if let (Ok(position), size) = (self.window.outer_position(), self.window.inner_size()) {
                self.normal = Some(Geometry { x: position.x, y: position.y, width: size.width, height: size.height, maximized: false });
            }
        }
    }

    pub fn save_geometry(&mut self) {
        if self.verifying() {
            return;
        }
        self.note_geometry();
        if let Some(mut geometry) = self.normal {
            geometry.maximized = self.window.is_maximized();
            if let Ok(text) = serde_json::to_string(&geometry) {
                let _ = std::fs::create_dir_all(paths::data_dir());
                let _ = std::fs::write(geometry_file(), text);
            }
        }
    }

    pub fn push_state<N: Notify>(&self, host: &mut Host<N>) {
        let state = host.dashboard_state();
        let _ = self.webview.evaluate_script(&format!("window.__homeroom && window.__homeroom({state})"));
    }

    pub fn tick(&mut self) {
        if self.show_at.is_some_and(|at| Instant::now() >= at) {
            log::warn("The dashboard did not report ready in time; showing it anyway.");
            self.show();
        }
        self.verify_step();
    }

    // ---- --verify-desktop ----

    fn verify_step(&mut self) {
        let Some((file, state)) = &mut self.verification else { return };
        let fail = |file: &PathBuf, message: &str| {
            let _ = std::fs::write(file, format!("Failed: {message}"));
            Verify::Done(1)
        };
        match state {
            Verify::Waiting if self.created.elapsed() > Duration::from_secs(30) => *state = fail(file, "the page never reported ready"),
            Verify::Wide { since } if since.elapsed() > Duration::from_millis(1500) => {
                let _ = self.webview.evaluate_script(VERIFY_WIDE);
                *state = Verify::Wide { since: Instant::now() + Duration::from_secs(3600) };
            }
            Verify::Narrowing { since } if since.elapsed() > Duration::from_millis(1200) => {
                let _ = self.webview.evaluate_script(VERIFY_NARROW);
                *state = Verify::Narrow;
            }
            _ => {}
        }
    }

    /// Results posted by the verification scripts.
    pub fn verify_result(&mut self, value: &str) {
        let Some((file, state)) = &mut self.verification else { return };
        let next = match (&*state, value) {
            (Verify::Wide { .. }, "ok") => {
                let _ = self.window.set_inner_size(LogicalSize::new(760.0, 520.0));
                Verify::Narrowing { since: Instant::now() }
            }
            (Verify::Narrow, "ok") => {
                let _ = std::fs::write(
                    file,
                    "Verified the dashboard, every page and weekday, the docked panels at full size, and the floating panels at 760 × 520.",
                );
                Verify::Done(0)
            }
            (_, problem) => {
                let _ = std::fs::write(file, format!("Failed: {problem}"));
                Verify::Done(1)
            }
        };
        *state = next;
    }

    pub fn verification_finished(&self) -> Option<i32> {
        match &self.verification {
            Some((_, Verify::Done(code))) => Some(*code),
            _ => None,
        }
    }
}

/// Black caption and a quiet border, so the native frame matches the dashboard's top bar.
fn dark_frame(window: &Window) {
    use windows::Win32::Foundation::{COLORREF, HWND};
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR};
    let hwnd = HWND(window.hwnd() as *mut _);
    let caption = COLORREF(0x0000_0000);
    let border = COLORREF(0x002a_2a2a);
    unsafe {
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, &caption as *const _ as _, 4);
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &border as *const _ as _, 4);
    }
}

/// Runs in the page: checks the shell, steps through every weekday and page, then reports.
const VERIFY_WIDE: &str = r#"(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (test, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await wait(50); } return test(); };
  const report = (value) => window.chrome.webview.postMessage({ action: "verifyResult", value });
  try {
    const need = (ok, what) => { if (!ok) throw new Error(what); };
    need(document.title === "Homeroom", "title");
    need(!!document.querySelector("[data-linked-subjects]"), "host state never arrived");
    need(!!document.querySelector("main > header"), "main header");
    need(!document.querySelector('[aria-label="Window controls"]'), "page window buttons shown under a native frame");
    need(document.querySelectorAll('nav[aria-label="Pages"] button').length >= 3, "page rail");
    need([...document.fonts].some((f) => f.family === "Inter" && f.status === "loaded"), "Inter font");
    need(document.documentElement.scrollWidth <= innerWidth + 1, "sideways scroll");
    if (innerWidth >= 1180) need(!!document.getElementById("class-list") && !!document.getElementById("status-panel"), "docked panels");
    for (let day = 0; day < 5; day++) {
      document.querySelector('main [aria-label="Next day"]').click();
      const label = document.querySelector("main h1")?.textContent;
      need(await until(() => document.querySelector("main ul")?.getAttribute("aria-label") !== label + " classes" ? false : document.querySelectorAll('main ul[aria-label$=" classes"] > li').length >= 5), "day " + (day + 1) + " tiles (" + label + ")");
      await wait(300);
      if (innerHeight >= 900) {
        const page = document.querySelector("main > div");
        need(page.scrollHeight <= page.clientHeight + 1, "day " + (day + 1) + " does not fit");
      }
    }
    const open = (label) => [...document.querySelectorAll('nav[aria-label="Pages"] button')].find((b) => b.getAttribute("aria-label") === label).click();
    open("Teams"); await wait(600);
    need(document.querySelector("main h1")?.textContent === "Teams", "Teams page");
    need([...document.querySelectorAll("main li")].filter((li) => li.querySelector("button")).length === 10, "Teams page lists every class");
    need(![...document.querySelectorAll('nav[aria-label="Pages"] button')].some((b) => b.getAttribute("aria-label") === "Messages"), "no Messages page in Lite");
    open("Settings"); await wait(600);
    need(document.querySelectorAll('main [role=radiogroup][aria-label="Theme"] [role=radio]').length === 10, "themes");
    open("Home"); await wait(400);
    report("ok");
  } catch (error) {
    report(String(error && error.message || error));
  }
})();"#;

/// After the host shrinks the window: no sideways scroll, panels float instead of docking.
const VERIFY_NARROW: &str = r#"(() => {
  const report = (value) => window.chrome.webview.postMessage({ action: "verifyResult", value });
  if (innerWidth > 900) return report("window did not shrink (" + innerWidth + " px)");
  if (document.documentElement.scrollWidth > innerWidth + 1) return report("sideways scroll at " + innerWidth + " px");
  if (document.getElementById("class-list") || document.getElementById("status-panel")) return report("panels still docked at " + innerWidth + " px");
  document.querySelector('[aria-controls="class-list"]').click();
  setTimeout(() => {
    const list = document.getElementById("class-list");
    report(list && getComputedStyle(list).position === "absolute" ? "ok" : "class list did not float");
  }, 400);
})();"#;
