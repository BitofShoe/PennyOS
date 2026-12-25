//! Penny beside the clock: the tray icon, her small always-ready window, Windows
//! notifications, and keeping her server alive while the app is running.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    thread,
    time::Duration,
};

use tauri::{
    path::BaseDirectory,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

pub const APP_ID: &str = "com.bitofshoe.pennyos";
const TRAY_ID: &str = "penny";
const STICKERS: &str = "penny-runtime/public/sprites/stickers/toast";
const MINI_WIDTH: f64 = 380.0;
const MINI_HEIGHT: f64 = 640.0;
const MINI_MARGIN: f64 = 12.0;
/// Her voice has to play in answer to a message sent from the small window, where the
/// main window was never clicked, and a hidden window must keep up with her replies.
/// The first switch repeats what the web view uses when nothing is set.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling";

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ShellSettings {
    /// Closing the main window leaves Penny in the tray instead of quitting.
    pub keep_in_tray: bool,
    /// Show the small window when the app starts.
    pub mini_on_start: bool,
    /// Keep the small window above other windows.
    pub mini_on_top: bool,
    /// Tell the user when a reply is ready and nobody is looking.
    pub notify: bool,
    /// Where the user last dragged the small window.
    pub mini_at: Option<(i32, i32)>,
}

impl Default for ShellSettings {
    fn default() -> Self {
        Self {
            keep_in_tray: false,
            mini_on_start: false,
            mini_on_top: true,
            notify: true,
            mini_at: None,
        }
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellPatch {
    keep_in_tray: Option<bool>,
    mini_on_start: Option<bool>,
    mini_on_top: Option<bool>,
    notify: Option<bool>,
}

pub struct Shell {
    file: PathBuf,
    port: u16,
    settings: Mutex<ShellSettings>,
}

impl Shell {
    pub fn load(file: PathBuf, port: u16) -> Self {
        let settings = fs::read_to_string(&file)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        Self {
            file,
            port,
            settings: Mutex::new(settings),
        }
    }

    pub fn settings(&self) -> ShellSettings {
        self.settings
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    fn change(&self, edit: impl FnOnce(&mut ShellSettings)) -> ShellSettings {
        let Ok(mut guard) = self.settings.lock() else {
            return ShellSettings::default();
        };
        let before = guard.clone();
        edit(&mut guard);
        if *guard != before {
            if let Some(parent) = self.file.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Ok(text) = serde_json::to_string_pretty(&*guard) {
                let _ = fs::write(&self.file, text);
            }
        }
        guard.clone()
    }
}

// ---- windows ----

/// A hidden window's page does not reliably know it is hidden, and Penny in 3D should
/// not use the graphics card where nobody sees her.
fn announce(window: &WebviewWindow, visible: bool) {
    let _ = window.eval(format!(
        "window.dispatchEvent(new CustomEvent('penny:window', {{ detail: {{ visible: {visible} }} }}))"
    ));
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        announce(&window, true);
    }
}

/// The bottom right corner of the screen, just above the clock.
fn corner(window: &WebviewWindow) -> Option<PhysicalPosition<i32>> {
    let monitor = window.primary_monitor().ok()??;
    let area = monitor.work_area();
    let size = window.outer_size().ok()?;
    let margin = (MINI_MARGIN * monitor.scale_factor()) as i32;
    Some(PhysicalPosition::new(
        area.position.x + area.size.width as i32 - size.width as i32 - margin,
        area.position.y + area.size.height as i32 - size.height as i32 - margin,
    ))
}

/// A remembered spot is only good while a screen still covers it.
fn on_a_screen(window: &WebviewWindow, at: (i32, i32)) -> bool {
    window
        .available_monitors()
        .map(|monitors| {
            monitors.iter().any(|monitor| {
                let (from, size) = (monitor.position(), monitor.size());
                at.0 + 120 > from.x
                    && at.1 >= from.y - 10
                    && at.0 < from.x + size.width as i32 - 80
                    && at.1 < from.y + size.height as i32 - 80
            })
        })
        .unwrap_or(false)
}

fn mini_window(app: &AppHandle) -> Option<WebviewWindow> {
    if let Some(window) = app.get_webview_window("mini") {
        return Some(window);
    }
    let shell = app.state::<Shell>();
    let settings = shell.settings();
    let url = tauri::Url::parse(&format!("http://127.0.0.1:{}/mini.html", shell.port)).ok()?;
    let window = WebviewWindowBuilder::new(app, "mini", WebviewUrl::External(url))
        .title("Penny")
        .inner_size(MINI_WIDTH, MINI_HEIGHT)
        .min_inner_size(300.0, 420.0)
        .decorations(false)
        .resizable(true)
        .skip_taskbar(true)
        .always_on_top(settings.mini_on_top)
        .visible(false)
        .shadow(true)
        .additional_browser_args(BROWSER_ARGS)
        .background_color(tauri::window::Color(13, 20, 27, 255))
        .build()
        .ok()?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            hide_mini(&handle);
        }
    });
    Some(window)
}

pub fn show_mini(app: &AppHandle, focus: bool) {
    let Some(window) = mini_window(app) else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        let remembered = app
            .state::<Shell>()
            .settings()
            .mini_at
            .filter(|at| on_a_screen(&window, *at));
        let spot = remembered
            .map(|(x, y)| PhysicalPosition::new(x, y))
            .or_else(|| corner(&window));
        if let Some(spot) = spot {
            let _ = window.set_position(spot);
        }
        let _ = window.show();
        announce(&window, true);
    }
    if focus {
        let _ = window.set_focus();
    }
}

pub fn hide_mini(app: &AppHandle) {
    let Some(window) = app.get_webview_window("mini") else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        if let Ok(at) = window.outer_position() {
            // Left in the corner, it stays "in the corner" even if the screen changes.
            let home = corner(&window).is_some_and(|spot| {
                (spot.x - at.x).abs() < 6 && (spot.y - at.y).abs() < 6
            });
            app.state::<Shell>()
                .change(|settings| settings.mini_at = (!home).then_some((at.x, at.y)));
        }
    }
    let _ = window.hide();
    announce(&window, false);
}

fn toggle_mini(app: &AppHandle) {
    let visible = app
        .get_webview_window("mini")
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false);
    if visible {
        hide_mini(app);
    } else {
        show_mini(app, true);
    }
}

// ---- tray ----

pub fn add_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "mini", "Mini Penny", true, None::<&str>)?,
            &MenuItem::with_id(app, "open", "Open PennyOS", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
        ],
    )?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Penny")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "mini" => show_mini(app, true),
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_mini(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Closing the main window either leaves her in the tray or ends the app.
pub fn watch_main(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if app.state::<Shell>().settings().keep_in_tray {
                api.prevent_close();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                    announce(&window, false);
                }
            } else {
                // The small window must not keep a closed app running unseen.
                app.exit(0);
            }
        }
    });
}

/// Her server rests when nobody has called for a while. The app is somebody, so it
/// calls; and if the server is gone anyway, it is brought back.
pub fn keep_awake(
    app: AppHandle,
    port: u16,
    alive: fn(u16) -> bool,
    revive: impl Fn(&AppHandle) -> bool + Send + 'static,
) {
    thread::spawn(move || {
        let mut missed = 0;
        loop {
            thread::sleep(Duration::from_secs(20));
            if alive(port) {
                missed = 0;
                continue;
            }
            missed += 1;
            if missed < 3 {
                continue;
            }
            missed = 0;
            if revive(&app) {
                for label in ["main", "mini"] {
                    if let Some(window) = app.get_webview_window(label) {
                        let _ = window.eval("location.reload()");
                    }
                }
            }
        }
    });
}

// ---- what her pages may ask for ----

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    version: &'static str,
    settings: ShellSettings,
    main_visible: bool,
    mini_visible: bool,
}

fn visible(app: &AppHandle, label: &str) -> bool {
    app.get_webview_window(label)
        .map(|window| {
            window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
        })
        .unwrap_or(false)
}

#[tauri::command]
pub fn shell_info(app: AppHandle) -> ShellInfo {
    ShellInfo {
        version: env!("CARGO_PKG_VERSION"),
        settings: app.state::<Shell>().settings(),
        main_visible: visible(&app, "main"),
        mini_visible: visible(&app, "mini"),
    }
}

#[tauri::command]
pub fn shell_set(app: AppHandle, patch: ShellPatch) -> ShellSettings {
    let next = app.state::<Shell>().change(|settings| {
        if let Some(value) = patch.keep_in_tray {
            settings.keep_in_tray = value;
        }
        if let Some(value) = patch.mini_on_start {
            settings.mini_on_start = value;
        }
        if let Some(value) = patch.mini_on_top {
            settings.mini_on_top = value;
        }
        if let Some(value) = patch.notify {
            settings.notify = value;
        }
    });
    if let Some(window) = app.get_webview_window("mini") {
        let _ = window.set_always_on_top(next.mini_on_top);
    }
    next
}

/// Says so in Windows when a reply is ready, unless one of her windows has the focus.
#[tauri::command]
pub fn shell_notify(app: AppHandle, title: String, body: String, sticker: Option<String>) -> bool {
    if !app.state::<Shell>().settings().notify {
        return false;
    }
    let watching = ["main", "mini"].iter().any(|label| {
        app.get_webview_window(label)
            .and_then(|window| window.is_focused().ok())
            .unwrap_or(false)
    });
    if watching {
        return false;
    }
    let clip = |text: String, most: usize| text.chars().take(most).collect::<String>();
    let picture = app
        .path()
        .resolve(STICKERS, BaseDirectory::Resource)
        .ok()
        .and_then(|folder| sticker_url(&folder, &sticker?));
    toast::show(&app, &clip(title, 80), &clip(body, 220), picture.as_deref())
}

/// The address of one of her own pictures; anything that is not one gives none.
fn sticker_url(folder: &Path, name: &str) -> Option<String> {
    if name.is_empty() || !name.bytes().all(|byte| byte.is_ascii_lowercase()) {
        return None;
    }
    let file = folder.join(format!("{name}.png"));
    if !file.is_file() {
        return None;
    }
    tauri::Url::from_file_path(file).ok().map(String::from)
}

#[tauri::command]
pub fn shell_busy(app: AppHandle, label: String) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let label: String = label.chars().take(60).collect();
        let _ = tray.set_tooltip(Some(if label.is_empty() {
            "Penny".to_string()
        } else {
            format!("Penny: {label}")
        }));
    }
}

#[tauri::command]
pub async fn mini_show(app: AppHandle) {
    show_mini(&app, true);
}

#[tauri::command]
pub fn mini_hide(app: AppHandle) {
    hide_mini(&app);
}

#[tauri::command]
pub fn mini_drag(app: AppHandle) {
    if let Some(window) = app.get_webview_window("mini") {
        let _ = window.start_dragging();
    }
}

#[tauri::command]
pub fn main_show(app: AppHandle) {
    show_main(&app);
}

// ---- Windows notifications and "already running" ----

#[cfg(windows)]
pub mod toast {
    use super::{show_main, show_mini, AppHandle, Manager, Shell, APP_ID};
    use windows::{
        core::{IInspectable, HSTRING},
        Data::Xml::Dom::XmlDocument,
        Foundation::TypedEventHandler,
        Win32::System::Registry::{
            RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ,
        },
        UI::Notifications::{ToastNotification, ToastNotificationManager},
    };

    fn escape(text: &str) -> String {
        text.chars()
            .filter(|c| !c.is_control() || *c == '\n')
            .collect::<String>()
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    }

    /// Penny herself, beside the words.
    fn image(picture: Option<&str>) -> String {
        picture.map_or_else(String::new, |url| {
            format!("<image placement=\"appLogoOverride\" alt=\"\" src=\"{}\"/>", escape(url))
        })
    }

    /// Windows only shows notifications from an app it knows by name.
    pub fn register() {
        let key = HSTRING::from(format!("Software\\Classes\\AppUserModelId\\{APP_ID}"));
        let name: Vec<u16> = "Penny\0".encode_utf16().collect();
        unsafe {
            let _ = RegSetKeyValueW(
                HKEY_CURRENT_USER,
                &key,
                &HSTRING::from("DisplayName"),
                REG_SZ.0,
                Some(name.as_ptr().cast()),
                (name.len() * 2) as u32,
            );
        }
    }

    pub fn show(app: &AppHandle, title: &str, body: &str, picture: Option<&str>) -> bool {
        let attempt = || -> windows::core::Result<()> {
            let xml = XmlDocument::new()?;
            xml.LoadXml(&HSTRING::from(format!(
                "<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text>{}</binding></visual></toast>",
                escape(title),
                escape(body),
                image(picture)
            )))?;
            let toast = ToastNotification::CreateToastNotification(&xml)?;
            // A newer notification replaces the last one instead of piling up.
            toast.SetTag(&HSTRING::from("penny-turn"))?;
            let app = app.clone();
            toast.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(
                move |_, _| {
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        // Open whichever of her windows the user has been using.
                        let tray_life = handle.state::<Shell>().settings().keep_in_tray;
                        let main_up = handle
                            .get_webview_window("main")
                            .and_then(|window| window.is_visible().ok())
                            .unwrap_or(false);
                        if tray_life && !main_up {
                            let again = handle.clone();
                            std::thread::spawn(move || show_mini(&again, true));
                        } else {
                            show_main(&handle);
                        }
                    });
                    Ok(())
                },
            ))?;
            ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_ID))?
                .Show(&toast)?;
            Ok(())
        };
        attempt().is_ok()
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn her_picture_goes_into_the_notification_only_when_there_is_one() {
            assert_eq!(super::image(None), "");
            assert_eq!(
                super::image(Some("file:///C:/a%20b/x&y.png")),
                "<image placement=\"appLogoOverride\" alt=\"\" src=\"file:///C:/a%20b/x&amp;y.png\"/>"
            );
        }

        #[test]
        fn only_her_own_pictures_can_be_named() {
            let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../public/sprites/stickers/toast");
            let folder = folder.canonicalize().unwrap();
            let url = crate::desktop::sticker_url(&folder, "peace").unwrap();
            assert!(url.starts_with("file:///") && url.ends_with("/toast/peace.png"), "{url}");
            for name in ["", "../peace", "nobody", "peace.png", "C:peace"] {
                assert_eq!(crate::desktop::sticker_url(&folder, name), None);
            }
        }

        #[test]
        fn reply_text_cannot_break_out_of_the_notification() {
            assert_eq!(super::escape("a <b> & \"c\"\u{7}"), "a &lt;b&gt; &amp; &quot;c&quot;");
        }
    }
}

#[cfg(not(windows))]
pub mod toast {
    pub fn register() {}
    pub fn show(_app: &super::AppHandle, _title: &str, _body: &str, _picture: Option<&str>) -> bool {
        false
    }
}

/// Opening PennyOS while it already sits in the tray should bring it up, not start a
/// second one. Returns false when another copy is running and has been told.
#[cfg(windows)]
pub fn claim_single_instance(port: u16) -> bool {
    use windows::{
        core::HSTRING,
        Win32::{
            Foundation::{GetLastError, ERROR_ALREADY_EXISTS},
            System::Threading::{CreateEventW, SetEvent},
        },
    };
    let name = HSTRING::from(format!("Local\\PennyOS.Show.{port}"));
    unsafe {
        let Ok(event) = CreateEventW(None, false, false, &name) else {
            return true;
        };
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let _ = SetEvent(event);
            return false;
        }
        // Kept open for the life of the app: the name is the claim.
        SHOW_EVENT.store(event.0 as isize, std::sync::atomic::Ordering::SeqCst);
    }
    true
}

#[cfg(windows)]
static SHOW_EVENT: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

#[cfg(windows)]
pub fn answer_second_launch(app: AppHandle) {
    use windows::Win32::{
        Foundation::{HANDLE, WAIT_OBJECT_0},
        System::Threading::{WaitForSingleObject, INFINITE},
    };
    let raw = SHOW_EVENT.load(std::sync::atomic::Ordering::SeqCst);
    if raw == 0 {
        return;
    }
    thread::spawn(move || loop {
        let event = HANDLE(raw as *mut core::ffi::c_void);
        if unsafe { WaitForSingleObject(event, INFINITE) } != WAIT_OBJECT_0 {
            return;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || show_main(&handle));
    });
}

#[cfg(not(windows))]
pub fn claim_single_instance(_port: u16) -> bool {
    true
}

#[cfg(not(windows))]
pub fn answer_second_launch(_app: AppHandle) {}

#[cfg(test)]
mod tests {
    use super::{Shell, ShellSettings};

    #[test]
    fn settings_survive_a_restart_and_a_damaged_file() {
        let file = std::env::temp_dir().join(format!("penny-shell-{}.json", std::process::id()));
        let _ = std::fs::remove_file(&file);
        let shell = Shell::load(file.clone(), 1);
        assert_eq!(shell.settings(), ShellSettings::default());
        assert!(!shell.settings().keep_in_tray, "quitting stays quitting until asked");
        shell.change(|settings| settings.keep_in_tray = true);
        assert!(Shell::load(file.clone(), 1).settings().keep_in_tray);
        std::fs::write(&file, "{ nope").unwrap();
        assert_eq!(Shell::load(file.clone(), 1).settings(), ShellSettings::default());
        let _ = std::fs::remove_file(&file);
    }
}
