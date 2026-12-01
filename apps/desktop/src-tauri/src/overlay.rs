//! The overlay ("notch") window: pre-created hidden at startup, shown top-center without
//! taking focus from the app the user is typing in (Story 1.2 AC 3, front-end spec §4).

use crate::hotkey::state::ChordMachine;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};

pub const LABEL: &str = "overlay";
const TOP_MARGIN_PX: f64 = 12.0;

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

#[cfg(windows)]
fn raw_hwnd(w: &WebviewWindow) -> Option<windows::Win32::Foundation::HWND> {
    // Tauri may use a different `windows` crate version; go through the raw pointer.
    w.hwnd()
        .ok()
        .map(|h| windows::Win32::Foundation::HWND(h.0 as _))
}

/// Make the overlay a non-activating, always-on-top tool window (no taskbar entry, never
/// becomes the foreground window, so keystrokes keep going to the user's app).
pub fn configure(app: &AppHandle) {
    #[cfg(windows)]
    if let Some(hwnd) = window(app).as_ref().and_then(raw_hwnd) {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            WS_EX_TOPMOST,
        };
        // SAFETY: valid HWND owned by this process.
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let add = (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0 | WS_EX_TOPMOST.0) as isize;
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | add);
        }
    }
}

fn place_top_center(w: &WebviewWindow) {
    let monitor = w.primary_monitor().ok().flatten();
    let size = w.outer_size().ok();
    if let (Some(m), Some(s)) = (monitor, size) {
        let area = m.work_area();
        let x = area.position.x as f64 + (area.size.width as f64 - s.width as f64) / 2.0;
        let y = area.position.y as f64 + TOP_MARGIN_PX * m.scale_factor();
        let _ = w.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
    }
}

// ── Visibility ───────────────────────────────────────────────────────────
// The notch is on screen only while the user is recording, or while there is a message
// they must see (error, review, text that couldn't be pasted). Both the hotkey thread and
// the page report what they know to `Gate`; the main thread then makes the window match.

/// What the page last drew.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Drawn {
    /// Nothing to show (idle, or working in the background after release).
    #[default]
    Hidden,
    Listening,
    Message,
}

#[derive(Debug)]
struct Gate {
    /// Number of the latest press.
    press: u64,
    /// That press was held long enough to be a dictation, and is still held.
    held: bool,
    drawn: Drawn,
}

impl Gate {
    const fn new() -> Self {
        Self {
            press: 0,
            held: false,
            drawn: Drawn::Hidden,
        }
    }

    /// A new press: nothing shows until it proves to be a dictation and the page draws it.
    fn pressed(&mut self) -> u64 {
        self.press += 1;
        self.held = false;
        self.drawn = Drawn::Hidden;
        self.press
    }

    /// Press number `press` lasted the minimum hold.
    fn hold_passed(&mut self, press: u64) {
        if self.press == press {
            self.held = true;
        }
    }

    /// Released or cancelled: also stops a pending `hold_passed`.
    fn ended(&mut self) {
        self.press += 1;
        self.held = false;
    }

    fn visible(&self) -> bool {
        match self.drawn {
            Drawn::Hidden => false,
            Drawn::Listening => self.held,
            Drawn::Message => true,
        }
    }
}

static GATE: Mutex<Gate> = Mutex::new(Gate::new());

fn with_gate<T>(f: impl FnOnce(&mut Gate) -> T) -> T {
    f(&mut GATE.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Change the gate, then make the window match it. The window is only touched on the main
/// thread and always from the gate's current value, so late calls can't undo newer ones.
fn update<T>(app: &AppHandle, f: impl FnOnce(&mut Gate) -> T) -> T {
    let out = with_gate(f);
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = window(&a) {
            set_visible(&w, with_gate(|g| g.visible()));
        }
    });
    out
}

/// Show without activation, or hide. Both go straight to Windows: Tauri's `hide()` does
/// nothing for a window that wasn't shown through Tauri's `show()` (it compares its own
/// visible flag), and `show()` would take focus. Mixing the two left the notch on screen.
#[cfg(windows)]
fn set_visible(w: &WebviewWindow, visible: bool) {
    use windows::Win32::UI::WindowsAndMessaging::{
        IsWindowVisible, SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SW_HIDE, SW_SHOWNOACTIVATE,
    };
    let Some(hwnd) = raw_hwnd(w) else { return };
    // SAFETY: valid HWND owned by this process.
    unsafe {
        if IsWindowVisible(hwnd).as_bool() == visible {
            return;
        }
        if !visible {
            let _ = ShowWindow(hwnd, SW_HIDE);
            return;
        }
        place_top_center(w);
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

#[cfg(not(windows))]
fn set_visible(w: &WebviewWindow, visible: bool) {
    let _ = if visible { w.show() } else { w.hide() };
}

/// The chord went down. The notch waits for the minimum hold, so shortcuts such as
/// Ctrl+Shift+T never flash it. Call before the page hears of the press.
pub fn pressed(app: &AppHandle) {
    watch_press(app);
    let press = update(app, Gate::pressed);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(ChordMachine::DEFAULT_MIN_HOLD_MS));
        update(&app, |g| g.hold_passed(press));
    });
}

/// The chord was released or cancelled: recording is over, so the notch goes at once.
pub fn ended(app: &AppHandle) {
    update(app, Gate::ended);
}

/// Called by the overlay page every time it draws a state.
#[tauri::command]
pub fn overlay_drawn(app: AppHandle, drawn: Drawn) {
    LAST_RENDER_MS.store(now_ms(), Ordering::SeqCst);
    update(&app, |g| g.drawn = drawn);
}

// ── Watchdog ─────────────────────────────────────────────────────────────
// Only the overlay page draws the notch. If it isn't processing events (still loading, or
// its event channel stalled), a press gets no draw within WATCHDOG_MS: hide whatever is on
// screen and reload the page, which re-attaches a fresh event channel.

/// How long a press may wait for the page's first draw ("Listening" appears in ~50 ms).
pub const WATCHDOG_MS: u64 = 3_000;

static EPOCH: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
static LAST_RENDER_MS: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
    EPOCH.get_or_init(Instant::now).elapsed().as_millis() as u64 + 1
}

/// True if the page drew nothing since `pressed_at` (both in watchdog milliseconds).
pub fn stalled_since(pressed_at: u64, last_render: u64) -> bool {
    last_render < pressed_at
}

/// Start the watchdog for a press.
fn watch_press(app: &AppHandle) {
    let pressed_at = now_ms();
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(WATCHDOG_MS));
        if stalled_since(pressed_at, LAST_RENDER_MS.load(Ordering::SeqCst)) {
            update(&app, |g| g.drawn = Drawn::Hidden);
            if let Some(w) = window(&app) {
                // A stalled or never-loaded page: start it again (it re-attaches itself).
                let _ = w.eval("location.reload()");
            }
        }
    });
}

/// Grow/shrink the notch for streamed text (front-end spec §4: 64–240 px tall).
#[tauri::command]
pub fn overlay_resize(app: AppHandle, height: f64) {
    if let Some(w) = window(&app) {
        let h = height.clamp(64.0, 240.0);
        let _ = w.set_size(tauri::LogicalSize::new(420.0, h));
        place_top_center(&w);
    }
}

#[cfg(test)]
mod watchdog_tests {
    use super::stalled_since;

    #[test]
    fn a_press_without_a_draw_is_stalled() {
        // Page drew at 100 ms; press at 5 000 ms; nothing since: stalled.
        assert!(stalled_since(5_000, 100));
        // Page drew right after the press: alive.
        assert!(!stalled_since(5_000, 5_040));
        // Draw at the same millisecond counts as alive.
        assert!(!stalled_since(5_000, 5_000));
    }
}

#[cfg(test)]
mod gate_tests {
    use super::{Drawn, Gate};

    #[test]
    fn shows_only_while_a_dictation_is_held() {
        let mut g = Gate::new();
        let p = g.pressed();
        g.drawn = Drawn::Listening;
        assert!(!g.visible(), "a tap or a shortcut must not flash the notch");
        g.hold_passed(p);
        assert!(g.visible());
        g.ended();
        assert!(!g.visible(), "gone the moment the keys are released");
    }

    #[test]
    fn a_tap_never_shows_it_later() {
        let mut g = Gate::new();
        let p = g.pressed();
        g.drawn = Drawn::Listening;
        g.ended();
        g.hold_passed(p);
        assert!(!g.visible());
        // Nor does its timer show the next press early, or hide it once shown.
        let next = g.pressed();
        g.drawn = Drawn::Listening;
        g.hold_passed(p);
        assert!(!g.visible());
        g.hold_passed(next);
        g.hold_passed(p);
        assert!(g.visible());
    }

    #[test]
    fn a_page_that_drew_nothing_never_shows_an_empty_notch() {
        let mut g = Gate::new();
        g.drawn = Drawn::Message;
        let p = g.pressed();
        g.hold_passed(p);
        assert!(!g.visible());
    }

    #[test]
    fn messages_show_after_release_until_the_page_hides_them() {
        let mut g = Gate::new();
        let p = g.pressed();
        g.hold_passed(p);
        g.drawn = Drawn::Listening;
        g.ended();
        g.drawn = Drawn::Message;
        assert!(g.visible());
        g.drawn = Drawn::Hidden;
        assert!(!g.visible());
    }

    #[test]
    fn a_microphone_error_during_the_hold_survives_the_release() {
        let mut g = Gate::new();
        let p = g.pressed();
        g.hold_passed(p);
        g.drawn = Drawn::Message;
        g.ended();
        assert!(g.visible());
    }
}
