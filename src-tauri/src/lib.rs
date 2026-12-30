mod context_menu;
mod folder_stack;
mod state;
mod win_apps;
mod win_backdrop;
mod win_clipboard;
mod win_desktop;
mod win_events;
mod win_files;
mod win_hotkeys;
mod win_icons;
mod win_migration;
mod win_monitor;
mod win_network;
mod win_power;
mod win_recent;
mod win_shell;
mod win_sysmon;
mod win_taskbar;
mod win_tray_proxy;
mod win_updater;
mod win_windows;

use context_menu::{build_context_menu, popup_menu, ContextMenuDescriptor, ContextMenuResult};
use folder_stack::{list_folder_stack, FolderStackOptions, FolderStackResult};
use serde::{Deserialize, Serialize};
use state::{
    normalize_accelerator, normalize_display_mode, redact_text, DisplaySnapshot, DockLayout,
    DockPosition, Rect, RuntimeState,
};
use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use win_apps::{default_targets, list_apps, scan_desktop, DefaultTargets, ListAppsResult, ScanDesktopResult};
use win_icons::{decode_custom_icon_file, get_icon_cached};
use win_monitor::{
    apply_all_dock_bounds, apply_dock_bounds, get_displays_snapshot, set_all_docks_visible,
    set_boss_hidden, set_click_through, set_dock_visible, set_top_bar_height, show_dock_and_focus,
    spawn_background_monitor, sync_mirror_dock_windows, sync_top_bar_window,
};
use win_shell::{
    adjust_system_volume, control_media, desktop_integration_enabled, empty_recycle_bin_confirmed,
    get_battery, open_recycle_bin, open_target, open_target_with, query_media_state,
    query_recycle_bin, reveal_target, set_desktop_integration, set_login_item, trash_files,
    BasicResult, BatteryState, MediaState, RecycleBinInfo, TrashResult,
};
use win_sysmon::{query_system_monitor, SystemMonitorSnapshot};
use win_updater::{
    cancel_update, check_latest_release, download_and_install_update, InstallUpdateRequest,
    InstallUpdateResult, UpdateCheckResult,
};
use win_windows::{
    activate_window, close_window, get_running_targets,
    list_windows_with_attention, minimize_other_windows, minimize_window, reveal_hidden_app_window,
    snap_window, tile_windows, toggle_window_topmost, RunningTargetsResult, WindowActionPayload,
    WindowActionResult, WindowListResult,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PendingDesktopImport {
    id: String,
    name: String,
    source: String,
    target: String,
}

struct TrayControls {
    show: MenuItem<tauri::Wry>,
    desktop_only: CheckMenuItem<tauri::Wry>,
    auto_hide: CheckMenuItem<tauri::Wry>,
    dodge_window: CheckMenuItem<tauri::Wry>,
    hide_taskbar: CheckMenuItem<tauri::Wry>,
    pos_submenu: Submenu<tauri::Wry>,
    pos_bottom: CheckMenuItem<tauri::Wry>,
    pos_top: CheckMenuItem<tauri::Wry>,
    pos_left: CheckMenuItem<tauri::Wry>,
    pos_right: CheckMenuItem<tauri::Wry>,
    disp_submenu: Submenu<tauri::Wry>,
    disp_primary: CheckMenuItem<tauri::Wry>,
    disp_cursor: CheckMenuItem<tauri::Wry>,
    disp_all: CheckMenuItem<tauri::Wry>,
    settings: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

fn apply_tray_language(shared: &SharedApp, lang: &str) {
    let is_en = lang == "en-US";
    let tr = |zh: &'static str, en: &'static str| if is_en { en } else { zh };
    if let Ok(slot) = shared.tray_controls.lock() {
        if let Some(ctrl) = slot.as_ref() {
            let _ = ctrl.show.set_text(tr("打开 Lume Dock", "Show Lume Dock"));
            let _ = ctrl
                .desktop_only
                .set_text(tr("仅在桌面显示", "Desktop Only (Hide Over Apps)"));
            let _ = ctrl.auto_hide.set_text(tr("自动隐藏", "Auto-Hide Dock"));
            let _ = ctrl.dodge_window.set_text(tr("智能避让窗口", "Smart Window Dodge"));
            let _ = ctrl
                .hide_taskbar
                .set_text(tr("联动隐藏系统任务栏", "Auto-Hide Windows Taskbar"));
            let _ = ctrl.pos_submenu.set_text(tr("停靠位置", "Dock Position"));
            let _ = ctrl.pos_bottom.set_text(tr("屏幕底部（横排）", "Bottom (Horizontal)"));
            let _ = ctrl.pos_top.set_text(tr("屏幕顶部（横排）", "Top (Horizontal)"));
            let _ = ctrl.pos_left.set_text(tr("屏幕左侧（竖排）", "Left (Vertical)"));
            let _ = ctrl.pos_right.set_text(tr("屏幕右侧（竖排）", "Right (Vertical)"));
            let _ = ctrl.disp_submenu.set_text(tr("停靠显示器", "Dock Monitor"));
            let _ = ctrl.disp_primary.set_text(tr("主显示器", "Primary Display"));
            let _ = ctrl.disp_cursor.set_text(tr("跟随鼠标所在屏幕", "Follow Cursor Display"));
            let _ = ctrl.disp_all.set_text(tr("全部显示器（每屏独立）", "All Displays"));
            let _ = ctrl.settings.set_text(tr("打开设置", "Dock Settings"));
            let _ = ctrl.quit.set_text(tr("退出 Lume Dock", "Quit Lume Dock"));
        }
    }
}

struct SharedApp {
    state: Arc<Mutex<RuntimeState>>,
    events: Arc<win_events::WindowEventSignal>,
    pending_ctx_tx: Mutex<Option<std::sync::mpsc::Sender<String>>>,
    pending_imports: Mutex<VecDeque<PendingDesktopImport>>,
    import_error: Mutex<String>,
    tray_controls: Mutex<Option<TrayControls>>,
    settings_creating: AtomicBool,
    registered_launcher_shortcut: Mutex<Option<String>>,
    registered_boss_shortcut: Mutex<Option<String>>,
    registered_slot_shortcuts: Mutex<Vec<String>>,
    win_slot_hook: Mutex<win_hotkeys::WinSlotHookManager>,
}

fn sync_tray_checks(shared: &SharedApp) {
    let (desktop_only, auto_hide, dodge_window, hide_taskbar, position, display_mode) = {
        let g = shared.state.lock().unwrap();
        (
            g.desktop_only,
            g.auto_hide,
            g.dodge_window,
            g.hide_taskbar,
            g.layout.position,
            g.display_mode.clone(),
        )
    };
    if let Ok(slot) = shared.tray_controls.lock() {
        if let Some(ctrl) = slot.as_ref() {
            let _ = ctrl.desktop_only.set_checked(desktop_only);
            let _ = ctrl.auto_hide.set_checked(auto_hide);
            let _ = ctrl.dodge_window.set_checked(dodge_window);
            let _ = ctrl.hide_taskbar.set_checked(hide_taskbar);
            let _ = ctrl.pos_bottom.set_checked(position == DockPosition::Bottom);
            let _ = ctrl.pos_top.set_checked(position == DockPosition::Top);
            let _ = ctrl.pos_left.set_checked(position == DockPosition::Left);
            let _ = ctrl.pos_right.set_checked(position == DockPosition::Right);
            let _ = ctrl.disp_primary.set_checked(display_mode == "primary");
            let _ = ctrl.disp_cursor.set_checked(display_mode == "cursor");
            let _ = ctrl.disp_all.set_checked(display_mode == "all");
        }
    }
}

fn app_data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("lume-dock"))
}

fn queue_desktop_import(app: &AppHandle, shared: &SharedApp, raw_source: &str) {
    let source = raw_source.trim();
    if source.is_empty() {
        return;
    }
    let path = PathBuf::from(source);
    let ext_ok = path
        .extension()
        .map(|e| {
            let s = e.to_string_lossy().to_ascii_lowercase();
            s == "lnk" || s == "url"
        })
        .unwrap_or(false);
    if !ext_ok || !path.is_file() {
        if let Ok(mut err) = shared.import_error.lock() {
            *err = "仅支持通过桌面右键收纳 .lnk 或 .url 快捷方式".into();
        }
        let _ = app.emit("desktop-imports-changed", ());
        return;
    }
    let archive_dir = app_data_dir(app).join("Shortcuts");
    let _ = fs::create_dir_all(&archive_dir);
    let fname = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "shortcut.lnk".into());
    let id = format!(
        "imp-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    let dest = archive_dir.join(format!("{id}-{fname}"));
    if fs::copy(&path, &dest).is_err() {
        if let Ok(mut err) = shared.import_error.lock() {
            *err = "复制桌面快捷方式失败，原文件已保留".into();
        }
        let _ = app.emit("desktop-imports-changed", ());
        return;
    }
    let name = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| fname.clone());
    if let Ok(mut q) = shared.pending_imports.lock() {
        q.push_back(PendingDesktopImport {
            id,
            name,
            source: source.to_string(),
            target: dest.to_string_lossy().to_string(),
        });
    }
    let _ = app.emit("desktop-imports-changed", ());
}

fn show_dock_window(app: &AppHandle, shared: &SharedApp, focus: bool) {
    let was_boss_hidden = shared.state.lock().map(|g| g.boss_hidden).unwrap_or(false);
    if was_boss_hidden {
        set_boss_hidden(app, &shared.state, false);
    }
    let should_focus = if let Ok(mut g) = shared.state.lock() {
        g.fullscreen_policy.reveal();
        g.desktop_hidden = false;
        g.auto_hide_policy.reset();
        focus || g.desktop_only
    } else {
        focus
    };
    if let Some(win) = app.get_webview_window("main") {
        let _ = set_click_through(&win, false);
        if should_focus {
            show_dock_and_focus(&win);
        } else {
            set_dock_visible(&win, true);
        }
    }
}

struct AtomicResetGuard<'a>(&'a AtomicBool);
impl Drop for AtomicResetGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Builds or focuses the Settings WebviewWindow.
/// MUST be invoked from a background/worker thread (never synchronously from the
/// Win32 main UI thread) so WebView2 COM initialization never deadlocks (P0-2).
fn open_settings_window_inner(app: &AppHandle, shared: &SharedApp) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("settings") {
        {
            let mut g = shared.state.lock().unwrap();
            g.settings_open = true;
            g.auto_hide_policy.reset();
            for m in g.mirrors.values_mut() {
                m.auto_hide_policy.reset();
            }
        }
        set_all_docks_visible(app, &shared.state, true);
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }
    if shared
        .settings_creating
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _creating_guard = AtomicResetGuard(&shared.settings_creating);

    // Re-check after acquiring the creation guard in case another thread finished first
    if let Some(existing) = app.get_webview_window("settings") {
        {
            let mut g = shared.state.lock().unwrap();
            g.settings_open = true;
            g.auto_hide_policy.reset();
            for m in g.mirrors.values_mut() {
                m.auto_hide_policy.reset();
            }
        }
        set_all_docks_visible(app, &shared.state, true);
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let (saved_bounds, backdrop, dark) = {
        let mut g = shared.state.lock().unwrap();
        g.settings_open = true;
        g.auto_hide_policy.reset();
        for m in g.mirrors.values_mut() {
            m.auto_hide_policy.reset();
        }
        (g.settings_phys_bounds, g.settings_backdrop.clone(), g.settings_dark)
    };
    set_all_docks_visible(app, &shared.state, true);
    let mut builder = WebviewWindowBuilder::new(
        app,
        "settings",
        WebviewUrl::App("index.html?view=settings".into()),
    )
    .title("Lume Dock 设置")
    .inner_size(1020.0, 660.0)
    .min_inner_size(760.0, 520.0)
    .decorations(false)
    .transparent(backdrop != "none")
    .visible(false)
    .resizable(true)
    .always_on_top(false)
    .disable_drag_drop_handler();
    if saved_bounds.is_none() {
        builder = builder.center();
    }

    let win = match builder.build() {
        Ok(w) => w,
        Err(e) => {
            let msg = e.to_string();
            if let Ok(mut g) = shared.state.lock() {
                g.settings_open = false;
                g.record_error("settings:build", &redact_text(&msg));
            }
            return Err(msg);
        }
    };
    if let Some((bx, by, bw, bh)) = saved_bounds {
        let _ = win.set_size(PhysicalSize::new(bw, bh));
        let _ = win.set_position(PhysicalPosition::new(bx, by));
    }
    let _ = win_backdrop::apply_settings_backdrop(&win, &backdrop, dark);
    let state_arc = shared.state.clone();
    let win_for_ev = win.clone();
    win.on_window_event(move |event| match event {
        tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
            if let (Ok(pos), Ok(size)) = (win_for_ev.outer_position(), win_for_ev.inner_size()) {
                if size.width >= 600 && size.height >= 400 {
                    if let Ok(mut g) = state_arc.lock() {
                        g.settings_phys_bounds = Some((pos.x, pos.y, size.width, size.height));
                    }
                }
            }
        }
        tauri::WindowEvent::Destroyed => {
            if let Ok(mut g) = state_arc.lock() {
                g.settings_open = false;
                g.auto_hide_policy.reset();
                for m in g.mirrors.values_mut() {
                    m.auto_hide_policy.reset();
                }
            }
        }
        _ => {}
    });
    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
fn cmd_set_language(shared: State<'_, Arc<SharedApp>>, lang: String) {
    apply_tray_language(&shared, lang.trim());
}

#[tauri::command]
async fn cmd_open_settings(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
) -> Result<(), String> {
    let shared_arc = shared.inner().clone();
    tauri::async_runtime::spawn_blocking(move || open_settings_window_inner(&app, &shared_arc))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cmd_close_settings(app: AppHandle) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.close();
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SharedStateSyncPayload {
    source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    settings_json: Option<String>,
}

/// Explicitly broadcasts preference/item changes across all WebView2 windows via Tauri IPC
/// so hidden/auto-hidden Dock windows never miss updates even when WebView2 suspends DOM
/// `storage` events on hidden controllers.
#[tauri::command]
fn cmd_notify_shared_state(
    app: AppHandle,
    window: WebviewWindow,
    settings_json: Option<String>,
) {
    let safe_json = settings_json.filter(|s| !s.is_empty() && s.len() <= 64 * 1024);
    let _ = app.emit(
        "dock:state-sync",
        SharedStateSyncPayload {
            source: window.label().to_string(),
            settings_json: safe_json,
        },
    );
}

#[tauri::command]
async fn cmd_open_target(target: String) -> BasicResult {
    tauri::async_runtime::spawn_blocking(move || open_target(&target))
        .await
        .unwrap_or(BasicResult {
            ok: false,
            message: Some("打开目标失败".into()),
            count: None,
            canceled: None,
        })
}

#[tauri::command]
async fn cmd_open_target_with(target: String, paths: Vec<String>) -> BasicResult {
    tauri::async_runtime::spawn_blocking(move || open_target_with(&target, &paths))
        .await
        .unwrap_or(BasicResult {
            ok: false,
            message: Some("使用目标程序打开文件失败".into()),
            count: None,
            canceled: None,
        })
}

#[tauri::command]
async fn cmd_reveal_target(target: String) -> BasicResult {
    tauri::async_runtime::spawn_blocking(move || reveal_target(&target))
        .await
        .unwrap_or(BasicResult {
            ok: false,
            message: Some("定位文件位置失败".into()),
            count: None,
            canceled: None,
        })
}

#[tauri::command]
fn cmd_list_folder(target: String, options: Option<FolderStackOptions>) -> FolderStackResult {
    list_folder_stack(&target, options)
}

#[tauri::command]
fn cmd_set_window_backdrop(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    backdrop: String,
    dark: bool,
) -> bool {
    let norm = win_backdrop::normalize_backdrop(&backdrop).to_string();
    {
        let mut g = shared.state.lock().unwrap();
        g.settings_backdrop = norm.clone();
        g.settings_dark = dark;
    }
    if let Some(settings_win) = app.get_webview_window("settings") {
        return win_backdrop::apply_settings_backdrop(&settings_win, &norm, dark);
    }
    cfg!(windows)
}

#[tauri::command]
async fn cmd_show_dock_context_menu(
    app: AppHandle,
    window: WebviewWindow,
    shared: State<'_, Arc<SharedApp>>,
    descriptor: ContextMenuDescriptor,
) -> Result<ContextMenuResult, String> {
    let win = if window.label() == "main" || window.label().starts_with("dock-mirror-") {
        window
    } else if let Some(main_win) = app.get_webview_window("main") {
        main_win
    } else {
        return Ok(ContextMenuResult { action: None });
    };
    let app_target = descriptor.target.as_deref().unwrap_or("").trim().to_string();
    let recent_docs = if (descriptor.kind == "item" || descriptor.kind == "running-app")
        && !app_target.is_empty()
    {
        let t_clone = app_target.clone();
        tauri::async_runtime::spawn_blocking(move || {
            win_recent::query_recent_docs_for_target(&t_clone, 5)
        })
        .await
        .unwrap_or_default()
    } else {
        Vec::new()
    };
    let menu = match build_context_menu(&app, &descriptor, &recent_docs) {
        Ok(Some(m)) => m,
        _ => return Ok(ContextMenuResult { action: None }),
    };
    let shared_arc = shared.inner().clone();
    {
        let mut g = shared_arc.state.lock().unwrap();
        if g.context_menu_open {
            return Ok(ContextMenuResult { action: None });
        }
        g.context_menu_open = true;
    }
    let _ = set_click_through(&win, false);
    let (action_tx, action_rx) = std::sync::mpsc::channel::<String>();
    if let Ok(mut slot) = shared_arc.pending_ctx_tx.lock() {
        *slot = Some(action_tx);
    }
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let x = descriptor.x;
    let y = descriptor.y;
    let is_physical = descriptor.is_physical.unwrap_or(false);
    let app_for_ui = app.clone();
    let action = tauri::async_runtime::spawn_blocking(move || {
        let _ = app_for_ui.run_on_main_thread(move || {
            let _ = popup_menu(&win, &menu, x, y, is_physical);
            let _ = done_tx.send(());
        });
        let _ = done_rx.recv_timeout(std::time::Duration::from_secs(120));
        action_rx
            .recv_timeout(std::time::Duration::from_millis(600))
            .ok()
    })
    .await
    .ok()
    .flatten();

    if let Ok(mut slot) = shared_arc.pending_ctx_tx.lock() {
        *slot = None;
    }
    if let Ok(mut g) = shared_arc.state.lock() {
        g.context_menu_open = false;
        g.auto_hide_policy.reset();
    }
    if let Some(ref act) = action {
        if let Some(idx_str) = act.strip_prefix("open-recent:") {
            if let Ok(idx) = idx_str.parse::<usize>() {
                if let Some(doc) = recent_docs.get(idx).cloned() {
                    let t_open = app_target.clone();
                    let _ = tauri::async_runtime::spawn_blocking(move || {
                        if doc.is_dir {
                            let _ = open_target(&doc.path);
                        } else if !t_open.is_empty() {
                            let res = open_target_with(&t_open, &[doc.path.clone()]);
                            if !res.ok {
                                let _ = open_target(&doc.path);
                            }
                        } else {
                            let _ = open_target(&doc.path);
                        }
                    })
                    .await;
                    return Ok(ContextMenuResult {
                        action: Some("opened-recent".into()),
                    });
                }
            }
        }
    }
    Ok(ContextMenuResult { action })
}

#[tauri::command]
fn cmd_open_recycle_bin() -> BasicResult {
    open_recycle_bin()
}

#[tauri::command]
async fn cmd_query_recycle_bin() -> RecycleBinInfo {
    tauri::async_runtime::spawn_blocking(query_recycle_bin)
        .await
        .unwrap_or(RecycleBinInfo {
            items: 0,
            bytes: 0,
            supported: false,
        })
}

#[tauri::command]
fn cmd_trash_files(app: AppHandle, paths: Vec<String>) -> TrashResult {
    let dir = app_data_dir(&app).to_string_lossy().to_string();
    trash_files(&paths, &dir)
}

#[tauri::command]
async fn cmd_empty_recycle_bin(app: AppHandle) -> BasicResult {
    let confirmed = app
        .dialog()
        .message("确定永久删除回收站中的所有项目吗？此操作无法撤销。")
        .title("清空回收站")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "清空回收站".into(),
            "取消".into(),
        ))
        .blocking_show();
    if !confirmed {
        return BasicResult {
            ok: false,
            message: None,
            count: None,
            canceled: Some(true),
        };
    }
    empty_recycle_bin_confirmed()
}

#[tauri::command]
fn cmd_scan_desktop() -> ScanDesktopResult {
    scan_desktop()
}

#[tauri::command]
fn cmd_scan_taskbar_pinned() -> ScanDesktopResult {
    win_apps::scan_taskbar_pinned()
}

#[tauri::command]
fn cmd_open_winx_menu() -> bool {
    win_windows::open_winx_menu()
}

#[tauri::command]
fn cmd_open_task_view() -> bool {
    win_windows::open_task_view()
}

#[tauri::command]
fn cmd_switch_virtual_desktop(direction: i32) -> bool {
    win_windows::switch_virtual_desktop(direction)
}

#[tauri::command]
async fn cmd_list_system_tray_icons() -> win_tray_proxy::TrayProxyListResult {
    tauri::async_runtime::spawn_blocking(win_tray_proxy::list_system_tray_icons)
        .await
        .unwrap_or(win_tray_proxy::TrayProxyListResult {
            supported: false,
            items: Vec::new(),
            has_overflow: false,
        })
}

#[tauri::command]
async fn cmd_activate_system_tray_icon(name: String, right_click: Option<bool>) -> bool {
    let rc = right_click.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        win_tray_proxy::activate_system_tray_icon(&name, rc)
    })
    .await
    .unwrap_or(false)
}

#[tauri::command]
async fn cmd_open_native_tray_overflow() -> bool {
    tauri::async_runtime::spawn_blocking(win_tray_proxy::open_native_tray_overflow)
        .await
        .unwrap_or(false)
}

#[tauri::command]
async fn cmd_promote_tray_icons() -> win_tray_proxy::PromoteTrayResult {
    tauri::async_runtime::spawn_blocking(win_tray_proxy::promote_all_tray_icons)
        .await
        .unwrap_or(win_tray_proxy::PromoteTrayResult {
            ok: false,
            promoted: 0,
            total: 0,
            message: Some("操作失败".into()),
        })
}

#[tauri::command]
async fn cmd_get_wifi_state(scan: Option<bool>) -> win_network::WifiStateSnapshot {
    let trigger = scan.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || win_network::get_wifi_state(trigger))
        .await
        .unwrap_or(win_network::WifiStateSnapshot {
            supported: false,
            radio_on: false,
            connected_ssid: None,
            signal: 0,
            networks: Vec::new(),
            error: Some("读取 Wi-Fi 状态失败".into()),
        })
}

#[tauri::command]
async fn cmd_connect_wifi(ssid: String, password: Option<String>) -> win_network::NetworkActionResult {
    tauri::async_runtime::spawn_blocking(move || {
        win_network::connect_wifi(&ssid, password.as_deref())
    })
    .await
    .unwrap_or(win_network::NetworkActionResult {
        ok: false,
        message: Some("连接 Wi-Fi 失败".into()),
    })
}

#[tauri::command]
async fn cmd_disconnect_wifi() -> win_network::NetworkActionResult {
    tauri::async_runtime::spawn_blocking(win_network::disconnect_wifi)
        .await
        .unwrap_or(win_network::NetworkActionResult {
            ok: false,
            message: Some("断开 Wi-Fi 失败".into()),
        })
}

#[tauri::command]
async fn cmd_get_radio_states() -> win_network::RadioSnapshot {
    tauri::async_runtime::spawn_blocking(win_network::get_radio_states)
        .await
        .unwrap_or(win_network::RadioSnapshot {
            supported: false,
            wifi_available: false,
            wifi_on: None,
            bluetooth_available: false,
            bluetooth_on: None,
        })
}

#[tauri::command]
async fn cmd_set_radio_state(kind: String, on: bool) -> win_network::NetworkActionResult {
    tauri::async_runtime::spawn_blocking(move || win_network::set_radio_state(&kind, on))
        .await
        .unwrap_or(win_network::NetworkActionResult {
            ok: false,
            message: Some("切换无线状态失败".into()),
        })
}

#[tauri::command]
async fn cmd_open_quick_settings() -> bool {
    tauri::async_runtime::spawn_blocking(win_network::open_quick_settings)
        .await
        .unwrap_or(false)
}

#[tauri::command]
async fn cmd_get_system_volume() -> win_desktop::AudioVolumeState {
    tauri::async_runtime::spawn_blocking(win_desktop::get_system_volume)
        .await
        .unwrap_or(win_desktop::AudioVolumeState {
            supported: false,
            percent: 50,
            muted: false,
        })
}

#[tauri::command]
async fn cmd_set_system_volume(
    percent: Option<u8>,
    muted: Option<bool>,
) -> win_desktop::AudioVolumeState {
    tauri::async_runtime::spawn_blocking(move || win_desktop::set_system_volume(percent, muted))
        .await
        .unwrap_or(win_desktop::AudioVolumeState {
            supported: false,
            percent: percent.unwrap_or(50).min(100),
            muted: muted.unwrap_or(false),
        })
}

#[tauri::command]
async fn cmd_get_system_theme() -> win_desktop::SystemThemeState {
    tauri::async_runtime::spawn_blocking(win_desktop::get_system_theme)
        .await
        .unwrap_or(win_desktop::SystemThemeState {
            supported: false,
            dark: true,
        })
}

#[tauri::command]
async fn cmd_set_system_theme(dark: bool) -> win_desktop::SystemThemeState {
    tauri::async_runtime::spawn_blocking(move || win_desktop::set_system_theme(dark))
        .await
        .unwrap_or(win_desktop::SystemThemeState {
            supported: false,
            dark,
        })
}

#[tauri::command]
async fn cmd_extract_wallpaper_accent() -> win_desktop::WallpaperAccentResult {
    tauri::async_runtime::spawn_blocking(win_desktop::extract_wallpaper_accent)
        .await
        .unwrap_or(win_desktop::WallpaperAccentResult {
            ok: false,
            accent: None,
            palette: Vec::new(),
            message: Some("壁纸取色任务失败".into()),
        })
}

#[tauri::command]
async fn cmd_run_system_action(action: String) -> win_desktop::SystemActionResult {
    tauri::async_runtime::spawn_blocking(move || win_desktop::run_system_action(&action))
        .await
        .unwrap_or(win_desktop::SystemActionResult {
            ok: false,
            message: Some("系统快捷指令执行异常".into()),
        })
}

#[tauri::command]
async fn cmd_import_icon_pack(
    app: AppHandle,
    targets: Vec<win_desktop::IconPackTarget>,
) -> win_desktop::IconPackImportResult {
    let picked = app
        .dialog()
        .file()
        .set_title("选择图标包文件夹（支持 PNG/ICO/JPG）")
        .blocking_pick_folder();
    let Some(folder) = picked else {
        return win_desktop::IconPackImportResult {
            ok: false,
            matched: Vec::new(),
            scanned: 0,
            canceled: Some(true),
            message: None,
        };
    };
    let dir = PathBuf::from(folder.to_string());
    tauri::async_runtime::spawn_blocking(move || win_desktop::scan_icon_pack_folder(&dir, &targets))
        .await
        .unwrap_or(win_desktop::IconPackImportResult {
            ok: false,
            matched: Vec::new(),
            scanned: 0,
            canceled: None,
            message: Some("扫描图标包文件夹失败".into()),
        })
}

#[tauri::command]
fn cmd_set_clipboard_history(shared: State<'_, Arc<SharedApp>>, enabled: bool) -> BasicResult {
    if let Ok(mut g) = shared.state.lock() {
        g.clipboard_history_enabled = enabled;
    }
    win_clipboard::set_enabled(enabled);
    BasicResult {
        ok: true,
        message: None,
        count: None,
        canceled: None,
    }
}

#[tauri::command]
fn cmd_list_clipboard_history(query: Option<String>) -> win_clipboard::ClipboardHistoryResult {
    win_clipboard::list_history(query.as_deref().unwrap_or(""))
}

#[tauri::command]
async fn cmd_copy_clipboard_text(text: String) -> BasicResult {
    match tauri::async_runtime::spawn_blocking(move || win_clipboard::copy_text(&text)).await {
        Ok(Ok(())) => BasicResult {
            ok: true,
            message: None,
            count: None,
            canceled: None,
        },
        Ok(Err(msg)) => BasicResult {
            ok: false,
            message: Some(msg),
            count: None,
            canceled: None,
        },
        Err(_) => BasicResult {
            ok: false,
            message: Some("复制剪贴板内容失败".into()),
            count: None,
            canceled: None,
        },
    }
}

#[tauri::command]
fn cmd_clear_clipboard_history() -> BasicResult {
    win_clipboard::clear_history();
    BasicResult {
        ok: true,
        message: None,
        count: None,
        canceled: None,
    }
}

#[tauri::command]
fn cmd_get_keep_awake() -> win_desktop::KeepAwakeState {
    win_desktop::get_keep_awake()
}

#[tauri::command]
fn cmd_set_keep_awake(enabled: bool, minutes: Option<u32>) -> win_desktop::KeepAwakeState {
    win_desktop::set_keep_awake(enabled, minutes.unwrap_or(0))
}

#[tauri::command]
fn cmd_sample_cursor_pixel() -> win_desktop::CursorPixelSample {
    win_desktop::sample_cursor_pixel()
}

#[tauri::command]
async fn cmd_get_display_brightness() -> win_desktop::DisplayBrightnessState {
    tauri::async_runtime::spawn_blocking(win_desktop::get_display_brightness)
        .await
        .unwrap_or(win_desktop::DisplayBrightnessState {
            supported: false,
            percent: 70,
            monitor_count: 0,
        })
}

#[tauri::command]
async fn cmd_set_display_brightness(percent: u8) -> win_desktop::DisplayBrightnessState {
    tauri::async_runtime::spawn_blocking(move || win_desktop::set_display_brightness(percent))
        .await
        .unwrap_or(win_desktop::DisplayBrightnessState {
            supported: false,
            percent: percent.min(100),
            monitor_count: 0,
        })
}

#[tauri::command]
async fn cmd_schedule_shutdown(minutes: Option<u32>) -> win_desktop::ScheduledShutdownResult {
    tauri::async_runtime::spawn_blocking(move || win_desktop::schedule_system_shutdown(minutes))
        .await
        .unwrap_or(win_desktop::ScheduledShutdownResult {
            ok: false,
            active: false,
            minutes: 0,
            message: Some("定时关机执行异常".into()),
        })
}

#[tauri::command]
async fn cmd_list_audio_sessions() -> win_desktop::AudioSessionsResult {
    tauri::async_runtime::spawn_blocking(win_desktop::list_audio_sessions)
        .await
        .unwrap_or(win_desktop::AudioSessionsResult {
            supported: false,
            sessions: Vec::new(),
        })
}

#[tauri::command]
async fn cmd_set_app_audio_volume(
    pid: u32,
    percent: Option<u8>,
    muted: Option<bool>,
) -> win_desktop::AudioSessionsResult {
    tauri::async_runtime::spawn_blocking(move || {
        win_desktop::set_app_audio_volume(pid, percent, muted)
    })
    .await
    .unwrap_or(win_desktop::AudioSessionsResult {
        supported: false,
        sessions: Vec::new(),
    })
}

#[tauri::command]
async fn cmd_list_removable_drives() -> win_desktop::RemovableDrivesResult {
    tauri::async_runtime::spawn_blocking(win_desktop::list_removable_drives)
        .await
        .unwrap_or(win_desktop::RemovableDrivesResult {
            supported: false,
            drives: Vec::new(),
        })
}

#[tauri::command]
async fn cmd_eject_removable_drive(letter: String) -> win_desktop::EjectDriveResult {
    let letter_c = letter.clone();
    tauri::async_runtime::spawn_blocking(move || win_desktop::eject_removable_drive(&letter_c))
        .await
        .unwrap_or(win_desktop::EjectDriveResult {
            ok: false,
            letter,
            message: Some("安全弹出磁盘执行异常".into()),
        })
}

#[tauri::command]
async fn cmd_fetch_website_favicon(url: String) -> win_desktop::FaviconFetchResult {
    tauri::async_runtime::spawn_blocking(move || win_desktop::fetch_website_favicon(&url))
        .await
        .unwrap_or(win_desktop::FaviconFetchResult {
            ok: false,
            data_url: None,
        })
}

#[tauri::command]
async fn cmd_fetch_weather(city: String) -> win_desktop::WeatherSnapshot {
    let city_c = city.clone();
    tauri::async_runtime::spawn_blocking(move || win_desktop::fetch_weather(&city_c))
        .await
        .unwrap_or(win_desktop::WeatherSnapshot {
            ok: false,
            city,
            temp_c: 0,
            feels_like_c: 0,
            temp_min_c: 0,
            temp_max_c: 0,
            humidity: 0,
            wind_kmh: 0,
            weather_code: 0,
            condition: String::new(),
            condition_en: String::new(),
            icon: "⛅".into(),
            updated_at: String::new(),
            message: Some("实时天气查询异常".into()),
        })
}

#[tauri::command]
async fn cmd_search_local_files(
    query: String,
    limit: Option<usize>,
    refresh: Option<bool>,
) -> win_files::FileSearchResult {
    let lim = limit.unwrap_or(8).clamp(1, 20);
    let force = refresh.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || win_files::search_local_files(&query, lim, force))
        .await
        .unwrap_or(win_files::FileSearchResult {
            items: Vec::new(),
            indexed: 0,
        })
}

#[tauri::command]
async fn cmd_set_top_bar(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    enabled: bool,
) -> Result<bool, String> {
    {
        let mut g = shared.state.lock().unwrap();
        g.top_bar_enabled = enabled;
    }
    let app_c = app.clone();
    let state_c = shared.state.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        sync_top_bar_window(&app_c, &state_c);
    })
    .await;
    Ok(enabled)
}

#[tauri::command]
fn cmd_set_top_bar_height(app: AppHandle, shared: State<'_, Arc<SharedApp>>, height: i32) {
    set_top_bar_height(&app, &shared.state, height);
}

#[tauri::command]
fn cmd_open_launcher(app: AppHandle, shared: State<'_, Arc<SharedApp>>) {
    show_dock_window(&app, &shared, false);
    let _ = app.emit("shortcut:open-launcher", ());
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListAppsOptions {
    refresh: Option<bool>,
    targets: Option<Vec<String>>,
}

#[tauri::command]
fn cmd_list_apps(options: Option<ListAppsOptions>) -> ListAppsResult {
    let refresh = options.as_ref().and_then(|o| o.refresh).unwrap_or(false);
    let extra = options.and_then(|o| o.targets).unwrap_or_default();
    list_apps(&extra, refresh)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PickTargetResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    canceled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[tauri::command]
async fn cmd_pick_target(app: AppHandle, kind: String) -> PickTargetResult {
    let picked = if kind == "folder" {
        app.dialog().file().set_title("选择文件夹").blocking_pick_folder()
    } else if kind == "file" {
        app.dialog()
            .file()
            .set_title("选择程序或快捷方式")
            .add_filter("程序与快捷方式", &["lnk", "url", "exe", "bat", "cmd", "ps1"])
            .blocking_pick_file()
    } else {
        return PickTargetResult {
            target: None,
            name: None,
            canceled: None,
            error: Some("请选择文件或文件夹".into()),
        };
    };
    let Some(fp) = picked else {
        return PickTargetResult {
            target: None,
            name: None,
            canceled: Some(true),
            error: None,
        };
    };
    let target = fp.to_string();
    let p = PathBuf::from(&target);
    let name = if kind == "folder" {
        p.file_name().map(|n| n.to_string_lossy().to_string())
    } else {
        p.file_stem().map(|n| n.to_string_lossy().to_string())
    }
    .unwrap_or_else(|| target.clone());
    PickTargetResult {
        target: Some(target),
        name: Some(name),
        canceled: None,
        error: None,
    }
}

#[tauri::command]
fn cmd_get_icon(target: String) -> Option<String> {
    get_icon_cached(&target)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PickCustomIconResult {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    canceled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[tauri::command]
async fn cmd_pick_custom_icon(app: AppHandle) -> PickCustomIconResult {
    let picked = app
        .dialog()
        .file()
        .set_title("选择自定义图标")
        .add_filter("图标图片", &["png", "jpg", "jpeg", "ico"])
        .blocking_pick_file();
    let Some(fp) = picked else {
        return PickCustomIconResult {
            ok: false,
            icon: None,
            canceled: Some(true),
            message: None,
        };
    };
    match decode_custom_icon_file(&fp.to_string()) {
        Ok(data_url) => PickCustomIconResult {
            ok: true,
            icon: Some(data_url),
            canceled: None,
            message: None,
        },
        Err(msg) => PickCustomIconResult {
            ok: false,
            icon: None,
            canceled: None,
            message: Some(msg),
        },
    }
}

#[tauri::command]
fn cmd_get_default_targets() -> DefaultTargets {
    default_targets()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConfigExportResult {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    canceled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[tauri::command]
async fn cmd_export_config(app: AppHandle, payload: serde_json::Value) -> ConfigExportResult {
    let Ok(serialized) = serde_json::to_string_pretty(&payload) else {
        return ConfigExportResult {
            ok: false,
            file_path: None,
            canceled: None,
            message: Some("配置序列化失败".into()),
        };
    };
    if serialized.len() > 16_000_000 {
        return ConfigExportResult {
            ok: false,
            file_path: None,
            canceled: None,
            message: Some("配置文件过大（超过 16 MiB），无法导出".into()),
        };
    }
    let dest = app
        .dialog()
        .file()
        .set_title("导出 Lume Dock 完整配置备份")
        .set_file_name("lume-dock-backup.json")
        .add_filter("Lume Dock 配置备份", &["json"])
        .blocking_save_file();
    let Some(fp) = dest else {
        return ConfigExportResult {
            ok: false,
            file_path: None,
            canceled: Some(true),
            message: None,
        };
    };
    let path_str = fp.to_string();
    match fs::write(&path_str, serialized) {
        Ok(_) => ConfigExportResult {
            ok: true,
            file_path: Some(path_str),
            canceled: None,
            message: None,
        },
        Err(e) => ConfigExportResult {
            ok: false,
            file_path: None,
            canceled: None,
            message: Some(e.to_string()),
        },
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConfigImportResult {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    canceled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[tauri::command]
async fn cmd_import_config(app: AppHandle) -> ConfigImportResult {
    let picked = app
        .dialog()
        .file()
        .set_title("导入 Lume Dock 配置")
        .add_filter("Lume Dock 配置", &["json"])
        .blocking_pick_file();
    let Some(fp) = picked else {
        return ConfigImportResult {
            ok: false,
            data: None,
            canceled: Some(true),
            message: None,
        };
    };
    let path_str = fp.to_string();
    let Ok(meta) = fs::metadata(&path_str) else {
        return ConfigImportResult {
            ok: false,
            data: None,
            canceled: None,
            message: Some("无法读取配置文件".into()),
        };
    };
    if meta.len() > 16_000_000 {
        return ConfigImportResult {
            ok: false,
            data: None,
            canceled: None,
            message: Some("配置文件过大（超过 16 MiB），无法导入".into()),
        };
    }
    match fs::read_to_string(&path_str)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
    {
        Some(v) if v.is_object() => ConfigImportResult {
            ok: true,
            data: Some(v),
            canceled: None,
            message: None,
        },
        _ => ConfigImportResult {
            ok: false,
            data: None,
            canceled: None,
            message: Some("无法读取配置文件，请选择有效的 JSON 配置".into()),
        },
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiagnosticsExportResult {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    bytes: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    canceled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

fn build_diagnostics_report(
    app: &AppHandle,
    shared: &SharedApp,
    summary: Option<serde_json::Value>,
) -> serde_json::Value {
    let displays = get_displays_snapshot(app, &shared.state);
    let dock_visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let g = shared.state.lock().unwrap();
    serde_json::json!({
        "format": "lume-dock-diagnostics",
        "runtimeEngine": "tauri-v2-rust",
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "displays": displays,
        "layout": g.layout,
        "runtime": {
            "dockVisible": dock_visible,
            "dockScaleFactor": g.dock_scale_factor,
            "dockBoundsPhys": g.dock_bounds_phys,
            "hitRectsCount": g.hit_rects_phys.len(),
            "autoHide": g.auto_hide,
            "desktopOnly": g.desktop_only,
            "desktopHidden": g.desktop_hidden,
            "dodgeWindow": g.dodge_window,
            "dodgeOccluded": g.dodge_occluded,
            "fullscreenHide": g.fullscreen_hide,
            "expanded": g.expanded,
            "settingsOpen": g.settings_open,
            "powerPaused": g.power_paused,
            "slotShortcutMode": g.slot_shortcut_mode,
            "activeHelpers": 0
        },
        "rendererSummary": summary,
        "recentErrors": g.recent_errors
    })
}

#[tauri::command]
fn cmd_get_diagnostics(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    summary: Option<serde_json::Value>,
) -> serde_json::Value {
    build_diagnostics_report(&app, &shared, summary)
}

#[tauri::command]
async fn cmd_export_diagnostics(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    summary: Option<serde_json::Value>,
) -> Result<DiagnosticsExportResult, String> {
    let report = build_diagnostics_report(&app, &shared, summary);
    let serialized = serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".into());
    let dest = app
        .dialog()
        .file()
        .set_title("导出 Lume Dock 诊断报告")
        .set_file_name("lume-dock-diagnostics.json")
        .add_filter("Lume Dock 诊断报告", &["json"])
        .blocking_save_file();
    let Some(fp) = dest else {
        return Ok(DiagnosticsExportResult {
            ok: false,
            bytes: None,
            canceled: Some(true),
            message: None,
        });
    };
    let bytes = serialized.len();
    match fs::write(fp.to_string(), serialized) {
        Ok(_) => Ok(DiagnosticsExportResult {
            ok: true,
            bytes: Some(bytes),
            canceled: None,
            message: None,
        }),
        Err(e) => Ok(DiagnosticsExportResult {
            ok: false,
            bytes: None,
            canceled: None,
            message: Some(e.to_string()),
        }),
    }
}

#[tauri::command]
fn cmd_report_runtime_error(shared: State<'_, Arc<SharedApp>>, source: String, message: String) {
    if let Ok(mut g) = shared.state.lock() {
        g.record_error(&source, &redact_text(&message));
    }
}

#[tauri::command]
fn cmd_get_battery() -> Option<BatteryState> {
    get_battery()
}

#[tauri::command]
async fn cmd_get_system_monitor() -> SystemMonitorSnapshot {
    tauri::async_runtime::spawn_blocking(query_system_monitor)
        .await
        .unwrap_or_default()
}

#[tauri::command]
fn cmd_adjust_volume(delta: i32, mute: Option<bool>) -> BasicResult {
    adjust_system_volume(delta, mute.unwrap_or(false))
}

#[tauri::command]
fn cmd_set_height(
    app: AppHandle,
    window: WebviewWindow,
    shared: State<'_, Arc<SharedApp>>,
    height: f64,
) {
    let h = height.round() as i32;
    let label = window.label().to_string();
    if label != "main" {
        let (should_reveal, should_focus) = {
            let mut g = shared.state.lock().unwrap();
            let desktop_only = g.desktop_only;
            let Some(m) = g.mirrors.get_mut(&label) else {
                return;
            };
            m.expanded = h >= 300;
            m.popover_open = false;
            if m.expanded {
                m.panel_height = h.clamp(300, 920);
            }
            m.auto_hide_policy.reset();
            let hidden_pol = m.fullscreen_policy.should_hide() || (desktop_only && m.desktop_hidden);
            let rev = !hidden_pol && !window.is_visible().unwrap_or(true);
            (rev, m.expanded)
        };
        let _ = set_click_through(&window, false);
        apply_dock_bounds(&window, &shared.state, &app);
        if should_focus {
            show_dock_and_focus(&window);
        } else if should_reveal {
            set_dock_visible(&window, true);
        }
        return;
    }
    {
        let mut g = shared.state.lock().unwrap();
        g.expanded = h >= 300;
        g.popover_open = false;
        if g.expanded {
            g.panel_height = h.clamp(300, 920);
        }
        g.auto_hide_policy.reset();
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = set_click_through(&win, false);
        apply_dock_bounds(&win, &shared.state, &app);
        let (should_reveal, should_focus) = {
            let g = shared.state.lock().unwrap();
            let reveal = !g.is_hidden_by_policy() && !win.is_visible().unwrap_or(true);
            (reveal, g.expanded)
        };
        if should_focus {
            show_dock_and_focus(&win);
        } else if should_reveal {
            set_dock_visible(&win, true);
        }
    }
}

#[tauri::command]
fn cmd_set_popover_open(
    app: AppHandle,
    window: WebviewWindow,
    shared: State<'_, Arc<SharedApp>>,
    open: bool,
) {
    let label = window.label().to_string();
    if label != "main" {
        let changed = {
            let mut g = shared.state.lock().unwrap();
            let Some(m) = g.mirrors.get_mut(&label) else {
                return;
            };
            if m.expanded {
                m.popover_open = false;
                return;
            }
            if m.popover_open == open {
                false
            } else {
                m.popover_open = open;
                m.auto_hide_policy.reset();
                true
            }
        };
        if changed {
            if open {
                let _ = set_click_through(&window, false);
            }
            apply_dock_bounds(&window, &shared.state, &app);
        }
        return;
    }
    let changed = {
        let mut g = shared.state.lock().unwrap();
        if g.expanded {
            g.popover_open = false;
            return;
        }
        if g.popover_open == open {
            false
        } else {
            g.popover_open = open;
            g.auto_hide_policy.reset();
            true
        }
    };
    if changed {
        if let Some(win) = app.get_webview_window("main") {
            if open {
                let _ = set_click_through(&win, false);
            }
            apply_dock_bounds(&win, &shared.state, &app);
        }
    }
}

#[tauri::command]
fn cmd_set_hit_rects(
    window: WebviewWindow,
    shared: State<'_, Arc<SharedApp>>,
    rects: Vec<Rect>,
) {
    let clean: Vec<Rect> = rects
        .into_iter()
        .filter(|r| r.width > 0 && r.height > 0 && r.width <= 16384 && r.height <= 16384)
        .take(8)
        .collect();
    let label = window.label();
    if let Ok(mut g) = shared.state.lock() {
        if label != "main" {
            if let Some(m) = g.mirrors.get_mut(label) {
                if m.hit_rects_phys != clean {
                    m.hit_rects_phys = clean;
                    m.hit_rects_version = m.hit_rects_version.wrapping_add(1);
                }
            }
        } else if g.hit_rects_phys != clean {
            g.hit_rects_phys = clean;
            g.hit_rects_version = g.hit_rects_version.wrapping_add(1);
        }
    }
}

#[tauri::command]
fn cmd_set_layout(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    layout: DockLayout,
) -> DockLayout {
    let mut clean = layout.sanitize();
    {
        let mut g = shared.state.lock().unwrap();
        if clean.launcher_fullscreen.is_none() {
            clean.launcher_fullscreen = g.layout.launcher_fullscreen;
        }
        g.layout = clean.clone();
    }
    sync_tray_checks(&shared);
    apply_all_dock_bounds(&app, &shared.state);
    clean
}

#[tauri::command]
fn cmd_set_desktop_only(shared: State<'_, Arc<SharedApp>>, app: AppHandle, enabled: bool) {
    let (reveal_dock, reveal_topbar) = {
        let mut g = shared.state.lock().unwrap();
        g.desktop_only = enabled;
        if !enabled {
            g.desktop_hidden = false;
            g.auto_hide_policy.reset();
            for m in g.mirrors.values_mut() {
                m.desktop_hidden = false;
                m.auto_hide_policy.reset();
            }
            let not_fs = !g.fullscreen_policy.should_hide();
            (!g.is_effective_auto_hide() && not_fs, g.top_bar_enabled && not_fs)
        } else {
            (false, false)
        }
    };
    sync_tray_checks(&shared);
    if reveal_dock {
        set_all_docks_visible(&app, &shared.state, true);
    }
    if reveal_topbar {
        if let Some(tb) = app.get_webview_window("topbar") {
            set_dock_visible(&tb, true);
        }
    }
}

#[tauri::command]
fn cmd_set_fullscreen_hide(shared: State<'_, Arc<SharedApp>>, app: AppHandle, enabled: bool) {
    let mut reveal = false;
    {
        let mut g = shared.state.lock().unwrap();
        g.fullscreen_hide = enabled;
        if !enabled {
            g.fullscreen_policy.update(false);
            for m in g.mirrors.values_mut() {
                m.fullscreen_policy.update(false);
            }
            reveal = !g.is_effective_auto_hide() && !g.is_hidden_by_policy();
        }
    }
    if reveal {
        set_all_docks_visible(&app, &shared.state, true);
    }
}

#[tauri::command]
fn cmd_set_dodge_window(shared: State<'_, Arc<SharedApp>>, app: AppHandle, enabled: bool) {
    let mut reveal = false;
    {
        let mut g = shared.state.lock().unwrap();
        g.dodge_window = enabled;
        if !enabled {
            g.dodge_occluded = false;
            g.auto_hide_policy.reset();
            for m in g.mirrors.values_mut() {
                m.dodge_occluded = false;
                m.auto_hide_policy.reset();
            }
            reveal = !g.auto_hide && !g.is_hidden_by_policy();
        }
    }
    sync_tray_checks(&shared);
    if reveal {
        set_all_docks_visible(&app, &shared.state, true);
    }
}

#[tauri::command]
fn cmd_set_auto_hide(shared: State<'_, Arc<SharedApp>>, app: AppHandle, enabled: bool) {
    let reveal = {
        let mut g = shared.state.lock().unwrap();
        g.auto_hide = enabled;
        g.auto_hide_policy.reset();
        for m in g.mirrors.values_mut() {
            m.auto_hide_policy.reset();
        }
        (g.settings_open || !g.is_effective_auto_hide()) && !g.is_hidden_by_policy()
    };
    sync_tray_checks(&shared);
    if reveal {
        set_all_docks_visible(&app, &shared.state, true);
    }
}

#[tauri::command]
fn cmd_get_displays(app: AppHandle, shared: State<'_, Arc<SharedApp>>) -> DisplaySnapshot {
    get_displays_snapshot(&app, &shared.state)
}

#[tauri::command]
async fn cmd_set_display_mode(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    mode: String,
) -> Result<DisplaySnapshot, String> {
    {
        let mut g = shared.state.lock().unwrap();
        g.display_mode = normalize_display_mode(&mode);
        g.auto_hide_policy.reset();
    }
    sync_tray_checks(&shared);
    if let Some(win) = app.get_webview_window("main") {
        apply_dock_bounds(&win, &shared.state, &app);
    }
    let app_c = app.clone();
    let state_c = shared.state.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        sync_mirror_dock_windows(&app_c, &state_c);
    })
    .await;
    Ok(get_displays_snapshot(&app, &shared.state))
}

#[tauri::command]
fn cmd_get_running_targets(targets: Vec<String>) -> RunningTargetsResult {
    get_running_targets(&targets)
}

#[tauri::command]
fn cmd_list_windows(shared: State<'_, Arc<SharedApp>>) -> WindowListResult {
    let own_exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let (flashing_hwnds, flashing_exes) = shared.events.snapshot_flashing();
    list_windows_with_attention(std::process::id(), &own_exe, &flashing_hwnds, &flashing_exes)
}

#[tauri::command]
async fn cmd_window_action(
    app: AppHandle,
    payload: WindowActionPayload,
) -> WindowActionResult {
    let events = app.state::<Arc<SharedApp>>().events.clone();
    tauri::async_runtime::spawn_blocking(move || match payload.action.as_str() {
        "activate" => {
            let raw = payload.hwnd.as_deref().unwrap_or("");
            if let Ok(hw) = raw.trim().parse::<usize>() {
                let exe = win_windows::query_process_exe_key_for_hwnd(hw);
                events.clear_flash(hw, exe.as_deref());
            }
            activate_window(raw)
        }
        "minimize" => minimize_window(payload.hwnd.as_deref().unwrap_or("")),
        "close" => close_window(payload.hwnd.as_deref().unwrap_or("")),
        "snap-left" | "snap-right" | "snap-center" => {
            snap_window(payload.hwnd.as_deref().unwrap_or(""), payload.action.as_str())
        }
        "toggle-topmost" => toggle_window_topmost(payload.hwnd.as_deref().unwrap_or("")),
        "tile" => {
            let hwnds = payload.hwnds.unwrap_or_default();
            tile_windows(&hwnds)
        }
        "minimize-others" => {
            let own_exe = std::env::current_exe()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            minimize_other_windows(
                std::process::id(),
                &own_exe,
                payload.target.as_deref().unwrap_or(""),
                payload.hwnd.as_deref(),
            )
        }
        "reveal-app" => {
            let own_exe = std::env::current_exe()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            let raw_t = payload.target.as_deref().unwrap_or("");
            let ek = win_windows::executable_key(raw_t);
            if !ek.is_empty() {
                events.clear_flash(0, Some(&ek));
            }
            reveal_hidden_app_window(std::process::id(), &own_exe, raw_t)
        }
        "close-all" => {
            let hwnds = payload.hwnds.unwrap_or_default();
            let capped: Vec<&String> = hwnds.iter().take(32).collect();
            let results: Vec<WindowActionResult> =
                capped.iter().map(|h| close_window(h)).collect();
            win_windows::summarize_close_all_results(capped.len(), &results)
        }
        _ => WindowActionResult {
            ok: false,
            action: None,
            closed: None,
            total: None,
            message: Some("不支持的窗口操作".into()),
        },
    })
    .await
    .unwrap_or_else(|_| WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: Some("窗口操作任务异常".into()),
    })
}

#[tauri::command]
fn cmd_set_login_item(enabled: bool) -> bool {
    set_login_item(enabled)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShortcutResult {
    ok: bool,
    accelerator: String,
    registered: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    disabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

fn register_launcher_shortcut(app: &AppHandle, shared: &Arc<SharedApp>, raw: &str) -> ShortcutResult {
    let current = shared.state.lock().unwrap().launcher_shortcut.clone();
    let Some(norm) = normalize_accelerator(raw) else {
        return ShortcutResult {
            ok: false,
            accelerator: current,
            registered: false,
            disabled: None,
            message: Some("快捷键格式无效，请包含至少一个修饰键（Ctrl/Alt/Shift）".into()),
        };
    };
    if let Ok(mut prev) = shared.registered_launcher_shortcut.lock() {
        if let Some(old_combo) = prev.take() {
            let _ = app.global_shortcut().unregister(old_combo.as_str());
        }
    }
    if norm.is_empty() {
        shared.state.lock().unwrap().launcher_shortcut = String::new();
        return ShortcutResult {
            ok: true,
            accelerator: String::new(),
            registered: false,
            disabled: Some(true),
            message: None,
        };
    }
    let tauri_combo = norm.replace("CommandOrControl", "CmdOrCtrl");
    let shared_clone = shared.clone();
    match app
        .global_shortcut()
        .on_shortcut(tauri_combo.as_str(), move |app_handle, _sc, event| {
            if event.state == ShortcutState::Pressed {
                show_dock_window(app_handle, &shared_clone, true);
                let _ = app_handle.emit("shortcut:open-launcher", ());
            }
        }) {
        Ok(_) => {
            if let Ok(mut prev) = shared.registered_launcher_shortcut.lock() {
                *prev = Some(tauri_combo);
            }
            shared.state.lock().unwrap().launcher_shortcut = norm.clone();
            ShortcutResult {
                ok: true,
                accelerator: norm,
                registered: true,
                disabled: None,
                message: None,
            }
        }
        Err(_) => ShortcutResult {
            ok: false,
            accelerator: norm.clone(),
            registered: false,
            disabled: None,
            message: Some(format!(
                "快捷键 {} 已被其他软件占用",
                norm.replace("CommandOrControl", "Ctrl")
            )),
        },
    }
}

fn clear_boss_shortcut(app: &AppHandle, shared: &SharedApp) {
    if let Ok(mut prev) = shared.registered_boss_shortcut.lock() {
        if let Some(old_combo) = prev.take() {
            let _ = app.global_shortcut().unregister(old_combo.as_str());
        }
    }
}

fn register_boss_shortcut(app: &AppHandle, shared: &Arc<SharedApp>, raw: &str) -> ShortcutResult {
    let current = shared.state.lock().unwrap().boss_key.clone();
    let Some(norm) = normalize_accelerator(raw) else {
        return ShortcutResult {
            ok: false,
            accelerator: current,
            registered: false,
            disabled: None,
            message: Some("老板键格式无效，请包含至少一个修饰键（Ctrl/Alt/Shift）".into()),
        };
    };
    if !norm.is_empty() {
        let launcher = shared.state.lock().unwrap().launcher_shortcut.clone();
        if !launcher.is_empty() && launcher.eq_ignore_ascii_case(&norm) {
            return ShortcutResult {
                ok: false,
                accelerator: current,
                registered: false,
                disabled: None,
                message: Some("老板键不能与启动台快捷键相同".into()),
            };
        }
    }
    clear_boss_shortcut(app, shared);
    if norm.is_empty() {
        let was_hidden = {
            let mut g = shared.state.lock().unwrap();
            g.boss_key = String::new();
            g.boss_hidden
        };
        if was_hidden {
            set_boss_hidden(app, &shared.state, false);
        }
        return ShortcutResult {
            ok: true,
            accelerator: String::new(),
            registered: false,
            disabled: Some(true),
            message: None,
        };
    }
    let tauri_combo = norm.replace("CommandOrControl", "CmdOrCtrl");
    let shared_clone = shared.clone();
    match app
        .global_shortcut()
        .on_shortcut(tauri_combo.as_str(), move |app_handle, _sc, event| {
            if event.state == ShortcutState::Pressed {
                let next_hidden = {
                    let g = shared_clone.state.lock().unwrap();
                    !g.boss_hidden
                };
                set_boss_hidden(app_handle, &shared_clone.state, next_hidden);
            }
        }) {
        Ok(_) => {
            if let Ok(mut prev) = shared.registered_boss_shortcut.lock() {
                *prev = Some(tauri_combo);
            }
            shared.state.lock().unwrap().boss_key = norm.clone();
            ShortcutResult {
                ok: true,
                accelerator: norm,
                registered: true,
                disabled: None,
                message: None,
            }
        }
        Err(_) => ShortcutResult {
            ok: false,
            accelerator: norm.clone(),
            registered: false,
            disabled: None,
            message: Some(format!(
                "快捷键 {} 已被其他软件占用",
                norm.replace("CommandOrControl", "Ctrl")
            )),
        },
    }
}

#[tauri::command]
fn cmd_set_boss_key(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    accelerator: String,
) -> ShortcutResult {
    register_boss_shortcut(&app, &shared, &accelerator)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SlotShortcutResult {
    ok: bool,
    mode: String,
    registered_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

fn clear_slot_shortcuts(app: &AppHandle, shared: &SharedApp) {
    if let Ok(mut list) = shared.registered_slot_shortcuts.lock() {
        for combo in list.drain(..) {
            let _ = app.global_shortcut().unregister(combo.as_str());
        }
    }
    if let Ok(mut hook) = shared.win_slot_hook.lock() {
        hook.stop();
    }
}

fn apply_slot_shortcut_mode(app: &AppHandle, shared: &Arc<SharedApp>, raw: &str) -> SlotShortcutResult {
    let mode = win_hotkeys::normalize_slot_shortcut_mode(raw).to_string();
    clear_slot_shortcuts(app, shared);

    if mode == "off" {
        shared.state.lock().unwrap().slot_shortcut_mode = mode.clone();
        return SlotShortcutResult {
            ok: true,
            mode,
            registered_count: 0,
            message: None,
        };
    }

    if mode == "win" {
        let started = shared
            .win_slot_hook
            .lock()
            .map(|mut h| h.start(app.clone()))
            .unwrap_or(false);
        if started {
            shared.state.lock().unwrap().slot_shortcut_mode = mode.clone();
            return SlotShortcutResult {
                ok: true,
                mode,
                registered_count: 9,
                message: None,
            };
        }
        shared.state.lock().unwrap().slot_shortcut_mode = "off".to_string();
        return SlotShortcutResult {
            ok: false,
            mode: "off".to_string(),
            registered_count: 0,
            message: Some(if cfg!(windows) {
                "未能启用 Win + 1~9 接管钩子，建议改用 Alt + 1~9 或 Ctrl + Alt + 1~9".into()
            } else {
                "Win + 1~9 接管仅在 Windows 上可用".into()
            }),
        };
    }

    let mut registered = Vec::new();
    for digit in 1..=9u8 {
        if let Some(combo) = win_hotkeys::slot_accelerator(&mode, digit) {
            let slot_idx = (digit - 1) as usize;
            let res = app.global_shortcut().on_shortcut(
                combo.as_str(),
                move |app_handle, _sc, event| {
                    if event.state == ShortcutState::Pressed {
                        let _ = app_handle.emit("shortcut:activate-slot", slot_idx);
                    }
                },
            );
            if res.is_ok() {
                registered.push(combo);
            }
        }
    }
    let count = registered.len();
    if let Ok(mut list) = shared.registered_slot_shortcuts.lock() {
        *list = registered;
    }
    if count == 0 {
        shared.state.lock().unwrap().slot_shortcut_mode = "off".to_string();
        return SlotShortcutResult {
            ok: false,
            mode: "off".to_string(),
            registered_count: 0,
            message: Some("该数字快捷键组合已被其他软件占用，请换一组快捷键".into()),
        };
    }
    shared.state.lock().unwrap().slot_shortcut_mode = mode.clone();
    SlotShortcutResult {
        ok: true,
        mode,
        registered_count: count,
        message: if count < 9 {
            Some(format!("已注册 {count}/9 个数字快捷键（部分按键被其他软件占用）"))
        } else {
            None
        },
    }
}

#[tauri::command]
fn cmd_set_slot_shortcut_mode(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    mode: String,
) -> SlotShortcutResult {
    apply_slot_shortcut_mode(&app, &shared, &mode)
}

#[tauri::command]
fn cmd_set_launcher_shortcut(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    accelerator: String,
) -> ShortcutResult {
    register_launcher_shortcut(&app, &shared, &accelerator)
}

#[tauri::command]
async fn cmd_check_for_updates() -> UpdateCheckResult {
    tauri::async_runtime::spawn_blocking(|| check_latest_release(env!("CARGO_PKG_VERSION")))
        .await
        .unwrap_or_else(|_| UpdateCheckResult {
            ok: false,
            up_to_date: false,
            has_update: false,
            update_available: false,
            current_version: env!("CARGO_PKG_VERSION").into(),
            latest_version: None,
            release_url: None,
            release_notes: None,
            install_kind: win_updater::detect_install_kind().into(),
            can_auto_update: false,
            asset_name: None,
            asset_url: None,
            asset_size: None,
            checksums_url: None,
            message: Some("更新检查任务异常中断".into()),
        })
}

#[tauri::command]
async fn cmd_install_update(
    app: AppHandle,
    info: InstallUpdateRequest,
) -> InstallUpdateResult {
    let app_clone = app.clone();
    let shared_clone = app.state::<Arc<SharedApp>>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let app_for_cleanup = app_clone.clone();
        download_and_install_update(&app_clone, env!("CARGO_PKG_VERSION"), &info, move || {
            clear_slot_shortcuts(&app_for_cleanup, &shared_clone);
            win_taskbar::restore_if_taken_over(&app_data_dir(&app_for_cleanup));
            win_icons::clear_negative_cache();
        })
    })
    .await
    .unwrap_or_else(|_| InstallUpdateResult {
        ok: false,
        restarting: false,
        canceled: None,
        message: Some("更新任务执行异常".into()),
    })
}

#[tauri::command]
fn cmd_cancel_update() {
    cancel_update();
}

#[tauri::command]
fn cmd_set_media_enabled(shared: State<'_, Arc<SharedApp>>, enabled: bool) -> MediaState {
    shared.state.lock().unwrap().media_enabled = enabled;
    if enabled {
        query_media_state()
    } else {
        MediaState::default()
    }
}

#[tauri::command]
fn cmd_control_media(action: String) -> BasicResult {
    control_media(&action)
}

#[tauri::command]
async fn cmd_get_media_state() -> MediaState {
    tauri::async_runtime::spawn_blocking(query_media_state)
        .await
        .unwrap_or_default()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct IntegrationStatus {
    supported: bool,
    enabled: bool,
}

#[tauri::command]
fn cmd_integration_status() -> IntegrationStatus {
    IntegrationStatus {
        supported: cfg!(windows),
        enabled: desktop_integration_enabled(),
    }
}

#[tauri::command]
fn cmd_set_desktop_integration(enabled: bool) -> BasicResult {
    set_desktop_integration(enabled)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PendingImportsResult {
    items: Vec<PendingDesktopImport>,
    error: String,
}

#[tauri::command]
fn cmd_pending_desktop_imports(shared: State<'_, Arc<SharedApp>>) -> PendingImportsResult {
    let items = shared
        .pending_imports
        .lock()
        .map(|q| q.iter().cloned().collect())
        .unwrap_or_default();
    let error = shared
        .import_error
        .lock()
        .map(|mut e| std::mem::take(&mut *e))
        .unwrap_or_default();
    PendingImportsResult { items, error }
}

#[tauri::command]
fn cmd_acknowledge_desktop_import(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    id: String,
    trash_source: Option<bool>,
) -> BasicResult {
    let removed = shared.pending_imports.lock().ok().and_then(|mut q| {
        let idx = q.iter().position(|it| it.id == id)?;
        q.remove(idx)
    });
    let Some(entry) = removed else {
        return BasicResult { ok: true, message: None, count: None, canceled: None };
    };
    if trash_source != Some(true) {
        return BasicResult { ok: true, message: None, count: None, canceled: None };
    }
    let dir = app_data_dir(&app).to_string_lossy().to_string();
    let trash = trash_files(&[entry.source], &dir);
    BasicResult {
        ok: true,
        message: if trash.ok {
            None
        } else {
            Some("已加入程序坞，但原桌面快捷方式未能移入回收站".into())
        },
        count: None,
        canceled: None,
    }
}

#[tauri::command]
fn cmd_taskbar_status(app: AppHandle) -> win_taskbar::TaskbarStatus {
    win_taskbar::get_status(&app_data_dir(&app))
}

#[tauri::command]
async fn cmd_set_taskbar_auto_hide(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    enabled: bool,
) -> Result<win_taskbar::TaskbarStatus, String> {
    cmd_set_taskbar_mode(
        app,
        shared,
        if enabled { "auto-hide".into() } else { "off".into() },
    )
    .await
}

#[tauri::command]
async fn cmd_set_taskbar_mode(
    app: AppHandle,
    shared: State<'_, Arc<SharedApp>>,
    mode: String,
) -> Result<win_taskbar::TaskbarStatus, String> {
    let norm = win_taskbar::normalize_taskbar_mode(&mode);
    let data_dir = app_data_dir(&app);
    let res = tauri::async_runtime::spawn_blocking(move || {
        win_taskbar::set_taskbar_mode(&data_dir, norm)
    })
    .await
    .map_err(|e| e.to_string())?;
    if res.ok && res.supported {
        if let Ok(mut g) = shared.state.lock() {
            g.taskbar_mode = norm.to_string();
            g.hide_taskbar = norm != "off";
        }
        sync_tray_checks(&shared);
        apply_all_dock_bounds(&app, &shared.state);
        let app_clone = app.clone();
        let state_clone = shared.state.clone();
        std::thread::spawn(move || {
            // Secondary alignment pass in case Explorer finishes animating rcWork slightly later.
            std::thread::sleep(std::time::Duration::from_millis(240));
            apply_all_dock_bounds(&app_clone, &state_clone);
        });
    }
    Ok(res)
}

#[tauri::command]
fn cmd_detect_legacy_config(app: AppHandle) -> win_migration::LegacyDetectResult {
    win_migration::detect_legacy(&app_data_dir(&app))
}

#[tauri::command]
fn cmd_migrate_legacy_config(app: AppHandle) -> win_migration::LegacyMigrateResult {
    win_migration::migrate_legacy(&app_data_dir(&app))
}

#[tauri::command]
fn cmd_quit(app: AppHandle, shared: State<'_, Arc<SharedApp>>) {
    clear_boss_shortcut(&app, &shared);
    clear_slot_shortcuts(&app, &shared);
    win_clipboard::clear_history();
    win_desktop::stop_keep_awake_on_exit();
    if let Some(tb) = app.get_webview_window("topbar") {
        let _ = tb.destroy();
    }
    win_taskbar::restore_if_taken_over(&app_data_dir(&app));
    win_icons::clear_negative_cache();
    app.exit(0);
}

pub fn run() {
    let win_events_signal = Arc::new(win_events::WindowEventSignal::new());
    let shared = Arc::new(SharedApp {
        state: Arc::new(Mutex::new(RuntimeState::new())),
        events: win_events_signal.clone(),
        pending_ctx_tx: Mutex::new(None),
        pending_imports: Mutex::new(VecDeque::new()),
        import_error: Mutex::new(String::new()),
        tray_controls: Mutex::new(None),
        settings_creating: AtomicBool::new(false),
        registered_launcher_shortcut: Mutex::new(None),
        registered_boss_shortcut: Mutex::new(None),
        registered_slot_shortcuts: Mutex::new(Vec::new()),
        win_slot_hook: Mutex::new(win_hotkeys::WinSlotHookManager::new()),
    });

    let shared_single = shared.clone();
    let shared_setup = shared.clone();
    let shared_menu = shared.clone();

    let app = tauri::Builder::default()
        .manage(shared)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(move |app, argv, _cwd| {
            if argv.iter().any(|a| a == "--quit") {
                clear_boss_shortcut(app, &shared_single);
                clear_slot_shortcuts(app, &shared_single);
                win_clipboard::clear_history();
                win_taskbar::restore_if_taken_over(&app_data_dir(app));
                app.exit(0);
                return;
            }
            if let Some(pos) = argv.iter().position(|a| a == "--import") {
                if let Some(src) = argv.get(pos + 1) {
                    queue_desktop_import(app, &shared_single, src);
                }
            }
            show_dock_window(app, &shared_single, false);
        }))
        .on_menu_event(move |app, event| {
            let id = event.id().as_ref();
            if let Some(action) = id.strip_prefix("ctx:") {
                if let Ok(mut slot) = shared_menu.pending_ctx_tx.lock() {
                    if let Some(tx) = slot.take() {
                        let _ = tx.send(action.to_string());
                    }
                }
                return;
            }
            match id {
                "tray:show" => show_dock_window(app, &shared_menu, false),
                "tray:settings" => {
                    let app_clone = app.clone();
                    let shared_clone = shared_menu.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let _ = open_settings_window_inner(&app_clone, &shared_clone);
                    });
                }
                "tray:desktop-only" => {
                    let (next, reveal_dock, reveal_topbar) = {
                        let mut g = shared_menu.state.lock().unwrap();
                        g.desktop_only = !g.desktop_only;
                        if !g.desktop_only {
                            g.desktop_hidden = false;
                            g.auto_hide_policy.reset();
                            for m in g.mirrors.values_mut() {
                                m.desktop_hidden = false;
                                m.auto_hide_policy.reset();
                            }
                            let not_fs = !g.fullscreen_policy.should_hide();
                            (
                                g.desktop_only,
                                !g.is_effective_auto_hide() && not_fs,
                                g.top_bar_enabled && not_fs,
                            )
                        } else {
                            (g.desktop_only, false, false)
                        }
                    };
                    sync_tray_checks(&shared_menu);
                    if reveal_dock {
                        set_all_docks_visible(app, &shared_menu.state, true);
                    }
                    if reveal_topbar {
                        if let Some(tb) = app.get_webview_window("topbar") {
                            set_dock_visible(&tb, true);
                        }
                    }
                    let _ = app.emit("tray:desktop-only", next);
                }
                "tray:auto-hide" => {
                    let (next, reveal) = {
                        let mut g = shared_menu.state.lock().unwrap();
                        g.auto_hide = !g.auto_hide;
                        g.auto_hide_policy.reset();
                        let rev = !g.auto_hide && !g.is_hidden_by_policy();
                        (g.auto_hide, rev)
                    };
                    sync_tray_checks(&shared_menu);
                    if reveal {
                        if let Some(w) = app.get_webview_window("main") {
                            set_dock_visible(&w, true);
                        }
                    }
                    let _ = app.emit("tray:auto-hide", next);
                }
                "tray:dodge-window" => {
                    let (next, reveal) = {
                        let mut g = shared_menu.state.lock().unwrap();
                        g.dodge_window = !g.dodge_window;
                        if !g.dodge_window {
                            g.dodge_occluded = false;
                            g.auto_hide_policy.reset();
                        }
                        let rev = !g.dodge_window && !g.auto_hide && !g.is_hidden_by_policy();
                        (g.dodge_window, rev)
                    };
                    sync_tray_checks(&shared_menu);
                    if reveal {
                        if let Some(w) = app.get_webview_window("main") {
                            set_dock_visible(&w, true);
                        }
                    }
                    let _ = app.emit("tray:dodge-window", next);
                }
                "tray:hide-taskbar" => {
                    let next_mode = {
                        let g = shared_menu.state.lock().unwrap();
                        if g.taskbar_mode == "off" {
                            "full-hide"
                        } else {
                            "off"
                        }
                    };
                    let app_clone = app.clone();
                    let shared_clone = shared_menu.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let res = win_taskbar::set_taskbar_mode(&app_data_dir(&app_clone), next_mode);
                        let applied_mode = if res.ok && res.supported {
                            if let Ok(mut g) = shared_clone.state.lock() {
                                g.taskbar_mode = next_mode.to_string();
                                g.hide_taskbar = next_mode != "off";
                            }
                            apply_all_dock_bounds(&app_clone, &shared_clone.state);
                            std::thread::sleep(std::time::Duration::from_millis(240));
                            apply_all_dock_bounds(&app_clone, &shared_clone.state);
                            next_mode.to_string()
                        } else {
                            shared_clone
                                .state
                                .lock()
                                .map(|g| g.taskbar_mode.clone())
                                .unwrap_or_else(|_| "off".into())
                        };
                        sync_tray_checks(&shared_clone);
                        let _ = app_clone.emit("tray:hide-taskbar", applied_mode != "off");
                        let _ = app_clone.emit("tray:taskbar-mode", applied_mode);
                    });
                }
                "tray:pos-bottom" | "tray:pos-top" | "tray:pos-left" | "tray:pos-right" => {
                    let (pos, label) = match id {
                        "tray:pos-top" => (DockPosition::Top, "top"),
                        "tray:pos-left" => (DockPosition::Left, "left"),
                        "tray:pos-right" => (DockPosition::Right, "right"),
                        _ => (DockPosition::Bottom, "bottom"),
                    };
                    {
                        let mut g = shared_menu.state.lock().unwrap();
                        g.layout.position = pos;
                        g.auto_hide_policy.reset();
                    }
                    sync_tray_checks(&shared_menu);
                    apply_all_dock_bounds(app, &shared_menu.state);
                    let _ = app.emit("tray:dock-position", label);
                }
                "tray:display-primary" | "tray:display-cursor" | "tray:display-all" => {
                    let mode = match id {
                        "tray:display-cursor" => "cursor",
                        "tray:display-all" => "all",
                        _ => "primary",
                    };
                    {
                        let mut g = shared_menu.state.lock().unwrap();
                        g.display_mode = mode.to_string();
                        g.auto_hide_policy.reset();
                    }
                    sync_tray_checks(&shared_menu);
                    if let Some(w) = app.get_webview_window("main") {
                        apply_dock_bounds(&w, &shared_menu.state, app);
                    }
                    let app_c = app.clone();
                    let state_c = shared_menu.state.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        sync_mirror_dock_windows(&app_c, &state_c);
                    });
                    let _ = app.emit("tray:display-mode", mode);
                }
                "tray:quit" => {
                    clear_slot_shortcuts(app, &shared_menu);
                    if let Some(tb) = app.get_webview_window("topbar") {
                        let _ = tb.destroy();
                    }
                    win_taskbar::restore_if_taken_over(&app_data_dir(app));
                    app.exit(0);
                }
                _ => {}
            }
        })
        .setup(move |app| {
            win_updater::cleanup_old_portable_backup();
            let handle = app.handle().clone();
            if std::env::args().any(|a| a == "--quit") {
                win_taskbar::restore_if_taken_over(&app_data_dir(&handle));
                handle.exit(0);
                return Ok(());
            }

            // Build native Windows system tray menu with quick dock & display controls
            let show_item = MenuItem::with_id(&handle, "tray:show", "打开 Lume Dock", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(&handle)?;
            let desktop_only_item = CheckMenuItem::with_id(&handle, "tray:desktop-only", "仅在桌面显示", true, true, None::<&str>)?;
            let auto_item = CheckMenuItem::with_id(&handle, "tray:auto-hide", "自动隐藏", true, false, None::<&str>)?;
            let dodge_item = CheckMenuItem::with_id(&handle, "tray:dodge-window", "智能避让窗口", true, false, None::<&str>)?;
            let hide_tb_item = CheckMenuItem::with_id(&handle, "tray:hide-taskbar", "联动隐藏系统任务栏", true, false, None::<&str>)?;

            let pos_bottom = CheckMenuItem::with_id(&handle, "tray:pos-bottom", "屏幕底部（横排）", true, true, None::<&str>)?;
            let pos_top = CheckMenuItem::with_id(&handle, "tray:pos-top", "屏幕顶部（横排）", true, false, None::<&str>)?;
            let pos_left = CheckMenuItem::with_id(&handle, "tray:pos-left", "屏幕左侧（竖排）", true, false, None::<&str>)?;
            let pos_right = CheckMenuItem::with_id(&handle, "tray:pos-right", "屏幕右侧（竖排）", true, false, None::<&str>)?;
            let pos_submenu = Submenu::with_items(
                &handle,
                "停靠位置",
                true,
                &[&pos_bottom, &pos_top, &pos_left, &pos_right],
            )?;

            let disp_primary = CheckMenuItem::with_id(&handle, "tray:display-primary", "主显示器", true, true, None::<&str>)?;
            let disp_cursor = CheckMenuItem::with_id(&handle, "tray:display-cursor", "跟随鼠标所在屏幕", true, false, None::<&str>)?;
            let disp_all = CheckMenuItem::with_id(&handle, "tray:display-all", "全部显示器（每屏独立）", true, false, None::<&str>)?;
            let disp_submenu = Submenu::with_items(
                &handle,
                "停靠显示器",
                true,
                &[&disp_primary, &disp_cursor, &disp_all],
            )?;

            let settings_item = MenuItem::with_id(&handle, "tray:settings", "打开设置", true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(&handle)?;
            let quit_item = MenuItem::with_id(&handle, "tray:quit", "退出 Lume Dock", true, None::<&str>)?;
            if let Ok(mut slot) = shared_setup.tray_controls.lock() {
                *slot = Some(TrayControls {
                    show: show_item.clone(),
                    desktop_only: desktop_only_item.clone(),
                    auto_hide: auto_item.clone(),
                    dodge_window: dodge_item.clone(),
                    hide_taskbar: hide_tb_item.clone(),
                    pos_submenu: pos_submenu.clone(),
                    pos_bottom: pos_bottom.clone(),
                    pos_top: pos_top.clone(),
                    pos_left: pos_left.clone(),
                    pos_right: pos_right.clone(),
                    disp_submenu: disp_submenu.clone(),
                    disp_primary: disp_primary.clone(),
                    disp_cursor: disp_cursor.clone(),
                    disp_all: disp_all.clone(),
                    settings: settings_item.clone(),
                    quit: quit_item.clone(),
                });
            }
            let tray_menu = Menu::with_items(
                &handle,
                &[
                    &show_item,
                    &sep1,
                    &desktop_only_item,
                    &auto_item,
                    &dodge_item,
                    &hide_tb_item,
                    &pos_submenu,
                    &disp_submenu,
                    &settings_item,
                    &sep2,
                    &quit_item,
                ],
            )?;
            let shared_tray = shared_setup.clone();
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("Lume Dock")
                .on_tray_icon_event(move |tray, ev| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = ev
                    {
                        show_dock_window(tray.app_handle(), &shared_tray, false);
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            if let Some(win) = app.get_webview_window("main") {
                apply_dock_bounds(&win, &shared_setup.state, &handle);
                set_dock_visible(&win, true);
            }

            let initial_sc = shared_setup.state.lock().unwrap().launcher_shortcut.clone();
            let _ = register_launcher_shortcut(&handle, &shared_setup, &initial_sc);

            let args: Vec<String> = std::env::args().collect();
            if let Some(pos) = args.iter().position(|a| a == "--import") {
                if let Some(src) = args.get(pos + 1) {
                    queue_desktop_import(&handle, &shared_setup, src);
                }
            }

            let win_events_signal = shared_setup.events.clone();
            win_events::spawn_win_event_hook(win_events_signal.clone());
            win_power::spawn_power_monitor(handle.clone(), shared_setup.state.clone());
            spawn_background_monitor(handle, shared_setup.state.clone(), win_events_signal);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            cmd_open_settings,
            cmd_close_settings,
            cmd_notify_shared_state,
            cmd_set_window_backdrop,
            cmd_set_language,
            cmd_open_target,
            cmd_open_target_with,
            cmd_reveal_target,
            cmd_list_folder,
            cmd_show_dock_context_menu,
            cmd_open_recycle_bin,
            cmd_query_recycle_bin,
            cmd_trash_files,
            cmd_empty_recycle_bin,
            cmd_scan_desktop,
            cmd_scan_taskbar_pinned,
            cmd_open_winx_menu,
            cmd_open_task_view,
            cmd_switch_virtual_desktop,
            cmd_list_system_tray_icons,
            cmd_activate_system_tray_icon,
            cmd_open_native_tray_overflow,
            cmd_promote_tray_icons,
            cmd_get_wifi_state,
            cmd_connect_wifi,
            cmd_disconnect_wifi,
            cmd_get_radio_states,
            cmd_set_radio_state,
            cmd_open_quick_settings,
            cmd_get_system_volume,
            cmd_set_system_volume,
            cmd_get_system_theme,
            cmd_set_system_theme,
            cmd_extract_wallpaper_accent,
            cmd_run_system_action,
            cmd_import_icon_pack,
            cmd_set_clipboard_history,
            cmd_list_clipboard_history,
            cmd_copy_clipboard_text,
            cmd_clear_clipboard_history,
            cmd_get_keep_awake,
            cmd_set_keep_awake,
            cmd_sample_cursor_pixel,
            cmd_get_display_brightness,
            cmd_set_display_brightness,
            cmd_schedule_shutdown,
            cmd_list_audio_sessions,
            cmd_set_app_audio_volume,
            cmd_list_removable_drives,
            cmd_eject_removable_drive,
            cmd_fetch_website_favicon,
            cmd_fetch_weather,
            cmd_search_local_files,
            cmd_set_top_bar,
            cmd_set_top_bar_height,
            cmd_open_launcher,
            cmd_list_apps,
            cmd_pick_target,
            cmd_get_icon,
            cmd_pick_custom_icon,
            cmd_get_default_targets,
            cmd_export_config,
            cmd_import_config,
            cmd_get_diagnostics,
            cmd_export_diagnostics,
            cmd_report_runtime_error,
            cmd_get_battery,
            cmd_get_system_monitor,
            cmd_adjust_volume,
            cmd_set_height,
            cmd_set_popover_open,
            cmd_set_hit_rects,
            cmd_set_layout,
            cmd_set_desktop_only,
            cmd_set_fullscreen_hide,
            cmd_set_dodge_window,
            cmd_set_auto_hide,
            cmd_get_displays,
            cmd_set_display_mode,
            cmd_get_running_targets,
            cmd_list_windows,
            cmd_window_action,
            cmd_set_login_item,
            cmd_set_launcher_shortcut,
            cmd_set_boss_key,
            cmd_set_slot_shortcut_mode,
            cmd_check_for_updates,
            cmd_install_update,
            cmd_cancel_update,
            cmd_set_media_enabled,
            cmd_control_media,
            cmd_get_media_state,
            cmd_integration_status,
            cmd_set_desktop_integration,
            cmd_pending_desktop_imports,
            cmd_acknowledge_desktop_import,
            cmd_taskbar_status,
            cmd_set_taskbar_auto_hide,
            cmd_set_taskbar_mode,
            cmd_detect_legacy_config,
            cmd_migrate_legacy_config,
            cmd_quit,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Lume Dock Tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(shared) = app_handle.try_state::<Arc<SharedApp>>() {
                clear_boss_shortcut(app_handle, &shared);
                clear_slot_shortcuts(app_handle, &shared);
            }
            win_clipboard::clear_history();
            win_desktop::stop_keep_awake_on_exit();
            win_taskbar::restore_if_taken_over(&app_data_dir(app_handle));
        }
    });
}
