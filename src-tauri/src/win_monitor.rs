use crate::state::{
    compute_dock_bounds, select_display, DisplayInfo, DisplaySnapshot, Rect, RuntimeState,
};
#[cfg(windows)]
use crate::state::{
    compute_dock_visual_rect, select_display_by_phys, should_ignore_cursor_events, Point,
};
use crate::win_events::WindowEventSignal;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewWindow};

#[cfg_attr(not(windows), allow(dead_code))]
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(windows)]
mod platform {
    use super::*;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, HDC, HMONITOR,
        MONITORINFOEXW, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::HiDpi::{
        GetDpiForMonitor, SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        MDT_EFFECTIVE_DPI,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    use windows::core::PCWSTR;
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, GetClassNameW, GetCursorPos, GetForegroundWindow,
        GetWindowLongW, GetWindowRect, GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic,
        IsWindowVisible, IsZoomed, GWL_EXSTYLE, GWL_STYLE, WS_CAPTION, WS_EX_APPWINDOW,
        WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };

    pub fn enumerate_displays() -> Vec<DisplayInfo> {
        struct Ctx {
            list: Vec<DisplayInfo>,
        }
        unsafe extern "system" fn cb(
            hmon: HMONITOR,
            _hdc: HDC,
            _rc: *mut RECT,
            lparam: LPARAM,
        ) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut Ctx);
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(hmon, &mut info.monitorInfo as *mut _).as_bool() {
                let mut dpi_x = 96u32;
                let mut dpi_y = 96u32;
                let sf = if GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y).is_ok()
                    && dpi_x >= 48
                {
                    dpi_x as f64 / 96.0
                } else {
                    1.0
                };
                let to_dip = |v: i32| (v as f64 / sf).round() as i32;
                let mr = info.monitorInfo.rcMonitor;
                let wr = info.monitorInfo.rcWork;
                let primary = (info.monitorInfo.dwFlags & 1) != 0;
                let id = (hmon.0 as isize).to_string();
                let idx = ctx.list.len() + 1;
                let w_dip = to_dip(mr.right - mr.left);
                let h_dip = to_dip(mr.bottom - mr.top);
                let phys_w = (mr.right - mr.left).max(1);
                let phys_h = (mr.bottom - mr.top).max(1);
                let scale_pct = (sf * 100.0).round() as i32;
                let label = if primary {
                    format!("主显示器 ({phys_w}×{phys_h} · {scale_pct}%)")
                } else {
                    format!("显示器 {idx} ({phys_w}×{phys_h} · {scale_pct}%)")
                };
                ctx.list.push(DisplayInfo {
                    key: format!("id:{id}"),
                    id,
                    label,
                    primary,
                    scale_factor: sf,
                    bounds: Rect {
                        x: to_dip(mr.left),
                        y: to_dip(mr.top),
                        width: w_dip,
                        height: h_dip,
                    },
                    work_area: Rect {
                        x: to_dip(wr.left),
                        y: to_dip(wr.top),
                        width: to_dip(wr.right - wr.left),
                        height: to_dip(wr.bottom - wr.top),
                    },
                    bounds_phys: Some(Rect {
                        x: mr.left,
                        y: mr.top,
                        width: mr.right - mr.left,
                        height: mr.bottom - mr.top,
                    }),
                    work_phys: Some(Rect {
                        x: wr.left,
                        y: wr.top,
                        width: wr.right - wr.left,
                        height: wr.bottom - wr.top,
                    }),
                });
            }
            BOOL(1)
        }
        let mut ctx = Ctx { list: Vec::new() };
        unsafe {
            let prev = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let _ = EnumDisplayMonitors(
                HDC::default(),
                None,
                Some(cb),
                LPARAM(&mut ctx as *mut Ctx as isize),
            );
            if !prev.0.is_null() {
                let _ = SetThreadDpiAwarenessContext(prev);
            }
        }
        ctx.list.sort_by(|a, b| b.primary.cmp(&a.primary).then_with(|| a.bounds.x.cmp(&b.bounds.x)));
        ctx.list
    }

    pub fn cursor_dip_point(displays: &[DisplayInfo]) -> Option<Point> {
        unsafe {
            let prev = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let mut pt = POINT::default();
            let ok = GetCursorPos(&mut pt).is_ok();
            if !prev.0.is_null() {
                let _ = SetThreadDpiAwarenessContext(prev);
            }
            if !ok {
                return None;
            }
            // Match physical cursor against the exact monitor's physical bounds
            // so mixed-DPI and negative-origin multi-monitor DIP mapping stays exact.
            if let Some(disp) = displays.iter().find(|d| {
                d.bounds_phys
                    .map(|bp| {
                        pt.x >= bp.x
                            && pt.x < bp.x + bp.width
                            && pt.y >= bp.y
                            && pt.y < bp.y + bp.height
                    })
                    .unwrap_or(false)
            }) {
                let bp = disp.bounds_phys.unwrap();
                let sf = disp.scale_factor.max(0.5);
                return Some(Point {
                    x: disp.bounds.x + ((pt.x - bp.x) as f64 / sf).round() as i32,
                    y: disp.bounds.y + ((pt.y - bp.y) as f64 / sf).round() as i32,
                });
            }
            let sf = displays.first().map(|d| d.scale_factor).unwrap_or(1.0).max(0.5);
            Some(Point {
                x: (pt.x as f64 / sf).round() as i32,
                y: (pt.y as f64 / sf).round() as i32,
            })
        }
    }

    fn is_shell_class(cls: &str) -> bool {
        matches!(
            cls,
            "Progman"
                | "WorkerW"
                | "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "Shell_InputSwitchTopLevelWindow"
                | "NotifyIconOverflowWindow"
                | "TopLevelWindowForOverflowXamlIsland"
                | "XamlExplorerHostIslandWindow"
                | "Windows.UI.Core.CoreWindow"
                | "Internet Explorer_Hidden"
        )
    }

    /// Returns true if `hwnd` is the Windows desktop surface window hosting `SHELLDLL_DefView`.
    /// Because `EnumWindows` traverses strictly in top-to-bottom Z-order, hitting this window
    /// means all subsequent windows sit behind the desktop wallpaper (e.g. after `Win+D`).
    fn is_desktop_host_window(hwnd: HWND, cls: &str) -> bool {
        if cls != "Progman" && cls != "WorkerW" {
            return false;
        }
        let defview: Vec<u16> = "SHELLDLL_DefView".encode_utf16().chain(Some(0)).collect();
        unsafe {
            FindWindowExW(
                hwnd,
                HWND::default(),
                PCWSTR(defview.as_ptr()),
                PCWSTR::null(),
            )
            .map(|child| !child.0.is_null())
            .unwrap_or(false)
        }
    }

    fn is_cloaked(hwnd: HWND) -> bool {
        unsafe {
            let mut cloaked = 0u32;
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut _,
                std::mem::size_of::<u32>() as u32,
            )
            .is_ok()
                && cloaked != 0
        }
    }

    fn visual_rect(hwnd: HWND) -> Option<RECT> {
        unsafe {
            let mut rc = RECT::default();
            if DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                &mut rc as *mut RECT as *mut _,
                std::mem::size_of::<RECT>() as u32,
            )
            .is_ok()
            {
                return Some(rc);
            }
            if GetWindowRect(hwnd, &mut rc).is_ok() {
                return Some(rc);
            }
            None
        }
    }

    pub struct ProbeOutcome {
        pub own: bool,
        pub fullscreen: bool,
        pub occluded: bool,
        pub has_visible_app: bool,
    }

    pub fn probe_foreground_and_dodge(
        own_pid: u32,
        target_phys_pt: Point,
        dock_phys_rect: Option<RECT>,
        check_desktop_apps: bool,
    ) -> ProbeOutcome {
        unsafe {
            let prev = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let mut own = false;
            let mut fullscreen = false;
            let fg = GetForegroundWindow();
            let target_mon = MonitorFromPoint(
                POINT {
                    x: target_phys_pt.x,
                    y: target_phys_pt.y,
                },
                MONITOR_DEFAULTTONEAREST,
            );
            let mut target_mon_info = MONITORINFOEXW::default();
            target_mon_info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            let target_mon_rc = if GetMonitorInfoW(target_mon, &mut target_mon_info.monitorInfo as *mut _).as_bool() {
                Some(target_mon_info.monitorInfo.rcMonitor)
            } else {
                None
            };
            if !fg.0.is_null() {
                let mut pid = 0u32;
                GetWindowThreadProcessId(fg, Some(&mut pid));
                if pid == own_pid {
                    own = true;
                } else {
                    let mut cls_buf = [0u16; 256];
                    let len = GetClassNameW(fg, &mut cls_buf);
                    let cls = String::from_utf16_lossy(&cls_buf[..len.max(0) as usize]);
                    if !is_shell_class(&cls) {
                        let mut rc = RECT::default();
                        let fg_mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                        let mut minfo = MONITORINFOEXW::default();
                        minfo.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
                        if GetWindowRect(fg, &mut rc).is_ok()
                            && GetMonitorInfoW(fg_mon, &mut minfo.monitorInfo as *mut _).as_bool()
                        {
                            let ext = visual_rect(fg).unwrap_or(rc);
                            let style = GetWindowLongW(fg, GWL_STYLE) as u32;
                            let no_caption = (style & WS_CAPTION.0) == 0;
                            let maximized = IsZoomed(fg).as_bool();
                            let mon = minfo.monitorInfo.rcMonitor;
                            let work = minfo.monitorInfo.rcWork;
                            let covers = ext.left <= mon.left + 2
                                && ext.top <= mon.top + 2
                                && ext.right >= mon.right - 2
                                && ext.bottom >= mon.bottom - 2;
                            let covers_taskbar = (mon.bottom - work.bottom >= 8 && ext.bottom >= mon.bottom - 2)
                                || (work.top - mon.top >= 8 && ext.top <= mon.top + 2)
                                || (work.left - mon.left >= 8 && ext.left <= mon.left + 2)
                                || (mon.right - work.right >= 8 && ext.right >= mon.right - 2);
                            // Catches classic borderless fullscreen, games, AND Chromium/Edge/Firefox
                            // HTML5/F11 fullscreen videos (which often keep WS_CAPTION set).
                            fullscreen = fg_mon == target_mon
                                && covers
                                && (no_caption || !maximized || covers_taskbar);
                        }
                    }
                }
            }

            let mut occluded = false;
            let mut has_visible_app = false;
            if dock_phys_rect.is_some() || check_desktop_apps {
                struct Ctx {
                    own_pid: u32,
                    dock_rc: Option<RECT>,
                    mon_rc: Option<RECT>,
                    check_desktop_apps: bool,
                    occluded: bool,
                    has_visible_app: bool,
                }
                unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
                    let ctx = &mut *(lparam.0 as *mut Ctx);
                    if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                        return BOOL(1);
                    }
                    let mut cls_buf = [0u16; 256];
                    let len = GetClassNameW(hwnd, &mut cls_buf);
                    let cls = String::from_utf16_lossy(&cls_buf[..len.max(0) as usize]);
                    // Stop at the desktop surface window: everything beneath it is behind the wallpaper (Win+D)
                    if is_desktop_host_window(hwnd, &cls) {
                        return BOOL(0);
                    }
                    if is_shell_class(&cls) || is_cloaked(hwnd) {
                        return BOOL(1);
                    }
                    let mut pid = 0u32;
                    GetWindowThreadProcessId(hwnd, Some(&mut pid));
                    if pid == 0 || pid == ctx.own_pid {
                        return BOOL(1);
                    }
                    let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
                    let is_app = (ex & WS_EX_APPWINDOW.0) != 0;
                    if (ex & WS_EX_TOOLWINDOW.0) != 0 && !is_app {
                        return BOOL(1);
                    }
                    if (ex & WS_EX_NOACTIVATE.0) != 0 && !is_app {
                        return BOOL(1);
                    }
                    // Ignore click-through layered overlays (FPS counters, desktop widgets, etc.)
                    let click_through_mask = WS_EX_LAYERED.0 | WS_EX_TRANSPARENT.0;
                    if (ex & click_through_mask) == click_through_mask && !is_app {
                        return BOOL(1);
                    }
                    if let Some(w) = visual_rect(hwnd) {
                        let ww = w.right - w.left;
                        let wh = w.bottom - w.top;
                        if ww >= 40 && wh >= 40 {
                            if let Some(dock_rc) = ctx.dock_rc {
                                if w.left < dock_rc.right
                                    && w.right > dock_rc.left
                                    && w.top < dock_rc.bottom
                                    && w.bottom > dock_rc.top
                                {
                                    ctx.occluded = true;
                                }
                            }
                            if ctx.check_desktop_apps
                                && !ctx.has_visible_app
                                && ww >= 80
                                && wh >= 80
                                && GetWindowTextLengthW(hwnd) > 0
                            {
                                let on_target_mon = if let Some(mrc) = ctx.mon_rc {
                                    let ox = w.right.min(mrc.right) - w.left.max(mrc.left);
                                    let oy = w.bottom.min(mrc.bottom) - w.top.max(mrc.top);
                                    // Require >= 40x40px overlap so adjacent-monitor window shadow
                                    // bleed never falsely hides a clean desktop monitor.
                                    ox >= 40 && oy >= 40
                                } else {
                                    true
                                };
                                if on_target_mon {
                                    ctx.has_visible_app = true;
                                }
                            }
                        }
                    }
                    if (ctx.dock_rc.is_none() || ctx.occluded)
                        && (!ctx.check_desktop_apps || ctx.has_visible_app)
                    {
                        return BOOL(0);
                    }
                    BOOL(1)
                }
                let mut ctx = Ctx {
                    own_pid,
                    dock_rc: dock_phys_rect,
                    mon_rc: target_mon_rc,
                    check_desktop_apps,
                    occluded: false,
                    has_visible_app: false,
                };
                let _ = EnumWindows(Some(cb), LPARAM(&mut ctx as *mut Ctx as isize));
                occluded = ctx.occluded;
                has_visible_app = ctx.has_visible_app;
            }

            if !prev.0.is_null() {
                let _ = SetThreadDpiAwarenessContext(prev);
            }
            ProbeOutcome {
                own,
                fullscreen,
                occluded,
                has_visible_app,
            }
        }
    }

    pub fn cursor_phys_point() -> Option<(i32, i32)> {
        unsafe {
            let mut pt = POINT::default();
            if GetCursorPos(&mut pt).is_ok() {
                Some((pt.x, pt.y))
            } else {
                None
            }
        }
    }

    pub fn is_left_mouse_down() -> bool {
        unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 }
    }

    /// Toggles only `WS_EX_TRANSPARENT | WS_EX_LAYERED` on `GWL_EXSTYLE` directly
    /// without invoking tao's `apply_diff()` (which rewrites `GWL_STYLE` and calls
    /// `ShowWindow(SW_SHOW)` / `SW_HIDE`, causing P0-1 disappearance or focus steal).
    pub fn set_click_through_exstyle(win: &WebviewWindow, ignore: bool) -> bool {
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowLongW, SetWindowPos, SWP_ASYNCWINDOWPOS, SWP_FRAMECHANGED, SWP_NOACTIVATE,
            SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_LAYERED, WS_EX_TRANSPARENT,
        };
        let Ok(raw_hwnd) = win.hwnd() else {
            return false;
        };
        let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
        let mask = (WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0) as i32;
        unsafe {
            let cur = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let next = if ignore { cur | mask } else { cur & !mask };
            if next != cur {
                let _ = SetWindowLongW(hwnd, GWL_EXSTYLE, next);
                let _ = SetWindowPos(
                    hwnd,
                    HWND::default(),
                    0,
                    0,
                    0,
                    0,
                    SWP_ASYNCWINDOWPOS
                        | SWP_NOZORDER
                        | SWP_NOMOVE
                        | SWP_NOSIZE
                        | SWP_NOACTIVATE
                        | SWP_FRAMECHANGED,
                );
            }
        }
        true
    }

    /// Moves and resizes the Dock atomically in physical screen pixels via `SetWindowPos`,
    /// preserving `HWND_TOPMOST` without stealing focus so resizing/edge-switching never drops behind windows.
    pub fn set_window_bounds_phys(win: &WebviewWindow, rect: Rect, force_resync: bool) {
        let win_clone = win.clone();
        let _ = win.run_on_main_thread(move || {
            use windows::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE,
            };
            if force_resync {
                let _ = win_clone.set_size(tauri::PhysicalSize::new(
                    rect.width.max(1) as u32,
                    rect.height.max(1) as u32,
                ));
            }
            let Ok(raw_hwnd) = win_clone.hwnd() else {
                return;
            };
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            let flags = if force_resync {
                SWP_NOACTIVATE | SWP_FRAMECHANGED
            } else {
                SWP_NOACTIVATE
            };
            unsafe {
                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    rect.x,
                    rect.y,
                    rect.width,
                    rect.height,
                    flags,
                );
                if force_resync {
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        rect.x,
                        rect.y,
                        rect.width,
                        rect.height,
                        SWP_NOACTIVATE,
                    );
                }
            }
            if force_resync {
                let _ = win_clone.emit("dock:resized", true);
            }
        });
    }

    /// Returns true when the Windows desktop shell (`Progman` / `WorkerW` / `SHELLDLL_DefView`)
    /// is currently foreground (e.g. immediately after pressing `Win + D` Show Desktop).
    pub fn is_desktop_shell_foreground() -> bool {
        unsafe {
            let fg = GetForegroundWindow();
            if fg.0.is_null() {
                return false;
            }
            let mut buf = [0u16; 128];
            let len = GetClassNameW(fg, &mut buf);
            if len <= 0 {
                return false;
            }
            let cls = String::from_utf16_lossy(&buf[..len as usize]);
            matches!(cls.as_str(), "Progman" | "WorkerW" | "SHELLDLL_DefView")
        }
    }

    /// Quietly restores & reasserts `HWND_TOPMOST` without stealing focus when Windows `Win+D`
    /// minimizes or pushes overlay windows behind `WorkerW` (eliminates "desktop flash / vanish").
    pub fn reassert_topmost_no_activate(win: &WebviewWindow) {
        if !win.is_visible().unwrap_or(false) {
            return;
        }
        let Ok(raw_hwnd) = win.hwnd() else {
            return;
        };
        let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
        unsafe {
            use windows::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, ShowWindowAsync, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE,
                SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
            };
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
            }
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS,
            );
        }
    }

    /// Reveals the Dock via `win.show()` on the main UI thread (so tao's internal
    /// `WindowFlags::VISIBLE` updates synchronously and stays `true`, preventing P0-1)
    /// while restoring the prior foreground window if Windows shifted activation.
    pub fn show_sync_no_activate(win: &WebviewWindow) {
        let win_clone = win.clone();
        let _ = win.run_on_main_thread(move || {
            use windows::Win32::UI::WindowsAndMessaging::{
                SetForegroundWindow, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
                SWP_NOSIZE, SWP_SHOWWINDOW,
            };
            let own_hwnd = win_clone
                .hwnd()
                .ok()
                .map(|h| HWND(h.0 as *mut std::ffi::c_void));
            let prev_fg = unsafe { GetForegroundWindow() };
            let _ = win_clone.show();
            if let Some(own) = own_hwnd {
                unsafe {
                    let _ = SetWindowPos(
                        own,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                }
                if !prev_fg.0.is_null() && prev_fg != own {
                    unsafe {
                        if GetForegroundWindow() == own {
                            let _ = SetForegroundWindow(prev_fg);
                        }
                    }
                }
            }
            let _ = win_clone.emit("dock:visibility", true);
        });
    }
}

pub fn get_displays_snapshot(app: &AppHandle, state: &Arc<Mutex<RuntimeState>>) -> DisplaySnapshot {
    let displays = enumerate_all_displays(app);
    let guard = state.lock().unwrap();
    let active = select_display(
        &guard.display_mode,
        &displays,
        None,
        guard.current_display_id.as_deref(),
    )
    .map(|d| d.id.clone());
    DisplaySnapshot {
        mode: guard.display_mode.clone(),
        active_id: active,
        displays,
    }
}

pub fn enumerate_all_displays(app: &AppHandle) -> Vec<DisplayInfo> {
    #[cfg(windows)]
    {
        let _ = app;
        let list = platform::enumerate_displays();
        if !list.is_empty() {
            return list;
        }
    }
    let mut out = Vec::new();
    if let Ok(monitors) = app.available_monitors() {
        let primary_name = app
            .primary_monitor()
            .ok()
            .flatten()
            .and_then(|m| m.name().cloned());
        for (idx, m) in monitors.into_iter().enumerate() {
            let sf = m.scale_factor();
            let pos = m.position();
            let size = m.size();
            let wa = m.work_area();
            let is_primary = primary_name
                .as_ref()
                .map(|pn| m.name() == Some(pn))
                .unwrap_or(idx == 0);
            let w_dip = (size.width as f64 / sf).round() as i32;
            let h_dip = (size.height as f64 / sf).round() as i32;
            let id = idx.to_string();
            out.push(DisplayInfo {
                key: format!("id:{id}"),
                id,
                label: if is_primary {
                    format!("主显示器 ({w_dip}×{h_dip})")
                } else {
                    format!("显示器 {} ({w_dip}×{h_dip})", idx + 1)
                },
                primary: is_primary,
                scale_factor: sf,
                bounds: Rect {
                    x: (pos.x as f64 / sf).round() as i32,
                    y: (pos.y as f64 / sf).round() as i32,
                    width: w_dip,
                    height: h_dip,
                },
                work_area: Rect {
                    x: (wa.position.x as f64 / sf).round() as i32,
                    y: (wa.position.y as f64 / sf).round() as i32,
                    width: (wa.size.width as f64 / sf).round() as i32,
                    height: (wa.size.height as f64 / sf).round() as i32,
                },
                bounds_phys: None,
                work_phys: None,
            });
        }
    }
    out
}

fn compute_phys_bounds_for_display(
    display: &DisplayInfo,
    layout: &crate::state::DockLayout,
    expanded: bool,
    panel_height: i32,
    popover_open: bool,
) -> (Rect, Rect, f64) {
    let bounds = compute_dock_bounds(display.work_area, layout, expanded, panel_height, popover_open);
    let sf = display.scale_factor.max(0.5);
    let phys_rect = if let Some(wp) = display.work_phys {
        let phys_x = wp.x + ((bounds.x - display.work_area.x) as f64 * sf).round() as i32;
        let phys_y = wp.y + ((bounds.y - display.work_area.y) as f64 * sf).round() as i32;
        let phys_w = ((bounds.width as f64 * sf).round() as i32).max(120);
        let phys_h = ((bounds.height as f64 * sf).round() as i32).max(120);
        Rect {
            x: phys_x,
            y: phys_y,
            width: phys_w,
            height: phys_h,
        }
    } else {
        Rect {
            x: (bounds.x as f64 * sf).round() as i32,
            y: (bounds.y as f64 * sf).round() as i32,
            width: ((bounds.width as f64 * sf).round() as i32).max(120),
            height: ((bounds.height as f64 * sf).round() as i32).max(120),
        }
    };
    (bounds, phys_rect, sf)
}

fn apply_rect_to_window(win: &WebviewWindow, bounds: Rect, phys_rect: Rect, dpi_changed: bool) {
    #[cfg(windows)]
    {
        platform::set_window_bounds_phys(win, phys_rect, dpi_changed);
        let _ = bounds;
        return;
    }
    #[cfg(not(windows))]
    {
        let _ = (phys_rect, dpi_changed);
        let _ = win.set_size(LogicalSize::new(bounds.width as f64, bounds.height as f64));
        let _ = win.set_position(LogicalPosition::new(bounds.x as f64, bounds.y as f64));
    }
}

pub fn apply_dock_bounds(win: &WebviewWindow, state: &Arc<Mutex<RuntimeState>>, app: &AppHandle) {
    let label = win.label().to_string();
    let displays = enumerate_all_displays(app);
    if label != "main" {
        let (target_display, layout, expanded, panel_height, popover_open, prev_sf, prev_bounds) = {
            let guard = state.lock().unwrap();
            let Some(m) = guard.mirrors.get(&label) else {
                return;
            };
            let disp = displays.iter().find(|d| d.id == m.display_id).cloned();
            (
                disp,
                guard.layout.clone(),
                m.expanded,
                m.panel_height,
                m.popover_open,
                m.dock_scale_factor,
                m.dock_bounds_phys,
            )
        };
        let Some(display) = target_display else {
            return;
        };
        let (bounds, phys_rect, sf) =
            compute_phys_bounds_for_display(&display, &layout, expanded, panel_height, popover_open);
        let dpi_changed = (prev_sf - sf).abs() > 0.01;
        let size_or_axis_changed = prev_bounds
            .map(|pb| {
                (pb.width - phys_rect.width).abs() > 2
                    || (pb.height - phys_rect.height).abs() > 2
                    || (pb.width > pb.height) != (phys_rect.width > phys_rect.height)
            })
            .unwrap_or(true);
        {
            let mut guard = state.lock().unwrap();
            if let Some(m) = guard.mirrors.get_mut(&label) {
                m.dock_scale_factor = sf;
                m.dock_bounds_phys = Some(phys_rect);
                m.hit_rects_version = m.hit_rects_version.wrapping_add(1);
            }
        }
        apply_rect_to_window(win, bounds, phys_rect, dpi_changed || size_or_axis_changed);
        return;
    }

    let mut guard = state.lock().unwrap();
    #[cfg_attr(not(windows), allow(unused_variables))]
    let allow_cursor = !guard.expanded && !guard.context_menu_open && !guard.popover_open;
    let display = {
        #[cfg(windows)]
        {
            let cursor_phys = if guard.display_mode == "cursor" && allow_cursor {
                platform::cursor_phys_point().map(|(x, y)| Point { x, y })
            } else {
                None
            };
            select_display_by_phys(
                &guard.display_mode,
                &displays,
                cursor_phys,
                guard.current_display_id.as_deref(),
            )
        }
        #[cfg(not(windows))]
        {
            select_display(
                &guard.display_mode,
                &displays,
                None,
                guard.current_display_id.as_deref(),
            )
        }
    };
    let Some(display) = display else {
        return;
    };
    let prev_sf = guard.dock_scale_factor;
    let prev_bounds = guard.dock_bounds_phys;
    guard.current_display_id = Some(display.id.clone());
    let (bounds, phys_rect, sf) = compute_phys_bounds_for_display(
        display,
        &guard.layout,
        guard.expanded,
        guard.panel_height,
        guard.popover_open,
    );
    let dpi_changed = (prev_sf - sf).abs() > 0.01;
    let size_or_axis_changed = prev_bounds
        .map(|pb| {
            (pb.width - phys_rect.width).abs() > 2
                || (pb.height - phys_rect.height).abs() > 2
                || (pb.width > pb.height) != (phys_rect.width > phys_rect.height)
        })
        .unwrap_or(true);
    guard.dock_scale_factor = sf;
    guard.dock_bounds_phys = Some(phys_rect);
    guard.hit_rects_version = guard.hit_rects_version.wrapping_add(1);
    drop(guard);
    apply_rect_to_window(win, bounds, phys_rect, dpi_changed || size_or_axis_changed);
}

/// Synchronizes secondary mirror Dock windows when `display_mode == "all"` (one independent
/// transparent Dock per connected non-primary monitor) and destroys them in single-monitor modes.
pub fn sync_mirror_dock_windows(app: &AppHandle, state: &Arc<Mutex<RuntimeState>>) {
    use crate::state::MirrorDockRuntime;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::{WebviewUrl, WebviewWindowBuilder};

    static SYNCING: AtomicBool = AtomicBool::new(false);
    if SYNCING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            SYNCING.store(false, Ordering::SeqCst);
        }
    }
    let _guard = Guard;

    let displays = enumerate_all_displays(app);
    let (mode, layout, should_show) = {
        let g = state.lock().unwrap();
        let show = !g.is_effective_auto_hide() && !g.is_hidden_by_policy();
        (g.display_mode.clone(), g.layout.clone(), show)
    };

    let desired_displays: Vec<DisplayInfo> = if mode == "all" && displays.len() > 1 {
        let primary_id = displays
            .iter()
            .find(|d| d.primary)
            .or_else(|| displays.first())
            .map(|d| d.id.clone())
            .unwrap_or_default();
        displays
            .into_iter()
            .filter(|d| d.id != primary_id)
            .take(5)
            .collect()
    } else {
        Vec::new()
    };

    let desired_labels: Vec<(String, DisplayInfo)> = desired_displays
        .into_iter()
        .map(|d| (format!("dock-mirror-{}", d.id.replace('-', "n")), d))
        .collect();
    let keep_set: std::collections::HashSet<String> =
        desired_labels.iter().map(|(l, _)| l.clone()).collect();

    // Destroy stale mirror windows first
    let stale_labels: Vec<String> = {
        let mut g = state.lock().unwrap();
        let stale: Vec<String> = g
            .mirrors
            .keys()
            .filter(|k| !keep_set.contains(*k))
            .cloned()
            .collect();
        for k in &stale {
            g.mirrors.remove(k);
        }
        stale
    };
    for label in stale_labels {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.destroy();
        }
    }

    // Create or reposition desired mirror windows
    for (label, disp) in desired_labels {
        {
            let mut g = state.lock().unwrap();
            g.mirrors
                .entry(label.clone())
                .or_insert_with(|| MirrorDockRuntime {
                    display_id: disp.id.clone(),
                    panel_height: 600,
                    dock_scale_factor: disp.scale_factor.max(0.5),
                    ..Default::default()
                });
        }
        if let Some(existing) = app.get_webview_window(&label) {
            apply_dock_bounds(&existing, state, app);
            continue;
        }
        let (bounds, phys_rect, sf) =
            compute_phys_bounds_for_display(&disp, &layout, false, 600, false);
        let url = format!("index.html?view=dock&mirror={}", disp.id);
        let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
            .title("Lume Dock")
            .inner_size(bounds.width as f64, bounds.height as f64)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(false)
            .resizable(false)
            .visible(false);
        if let Ok(win) = builder.build() {
            {
                let mut g = state.lock().unwrap();
                if let Some(m) = g.mirrors.get_mut(&label) {
                    m.dock_scale_factor = sf;
                    m.dock_bounds_phys = Some(phys_rect);
                    m.hit_rects_version = m.hit_rects_version.wrapping_add(1);
                }
            }
            apply_rect_to_window(&win, bounds, phys_rect, true);
            if should_show {
                set_dock_visible(&win, true);
            }
        }
    }
}

/// Synchronizes the standalone macOS-style Top Status Bar window (`topbar`).
/// MUST be invoked from a background/worker thread (never synchronously from the
/// Win32 main UI thread) so WebView2 COM initialization never deadlocks (P0-2).
pub fn sync_top_bar_window(app: &AppHandle, state: &Arc<Mutex<RuntimeState>>) {
    use std::sync::atomic::{AtomicBool, Ordering};

    static TOPBAR_SYNCING: AtomicBool = AtomicBool::new(false);
    static TOPBAR_PENDING: AtomicBool = AtomicBool::new(false);

    TOPBAR_PENDING.store(true, Ordering::SeqCst);
    if TOPBAR_SYNCING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            TOPBAR_SYNCING.store(false, Ordering::SeqCst);
        }
    }
    let _guard = Guard;

    while TOPBAR_PENDING.swap(false, Ordering::SeqCst) {
        let (enabled, display_mode, current_id, should_hide_fs) = {
            let g = state.lock().unwrap();
            (
                g.top_bar_enabled,
                g.display_mode.clone(),
                g.current_display_id.clone(),
                g.is_hidden_by_policy() && !g.settings_open,
            )
        };
        if !enabled {
            if let Some(tb) = app.get_webview_window("topbar") {
                let _ = tb.destroy();
            }
            continue;
        }
        let displays = enumerate_all_displays(app);
        let Some(disp) = select_display(&display_mode, &displays, None, current_id.as_deref())
            .or_else(|| displays.first())
        else {
            continue;
        };
        let sf = disp.scale_factor.max(0.5);
        let bar_h = 32;
        let dip_rect = Rect {
            x: disp.bounds.x,
            y: disp.bounds.y,
            width: disp.bounds.width.max(320),
            height: bar_h,
        };
        let phys_rect = if let Some(bp) = disp.bounds_phys {
            Rect {
                x: bp.x,
                y: bp.y,
                width: bp.width.max(320),
                height: ((bar_h as f64) * sf).round() as i32,
            }
        } else {
            Rect {
                x: ((dip_rect.x as f64) * sf).round() as i32,
                y: ((dip_rect.y as f64) * sf).round() as i32,
                width: ((dip_rect.width as f64) * sf).round() as i32,
                height: ((dip_rect.height as f64) * sf).round() as i32,
            }
        };
        if let Some(existing) = app.get_webview_window("topbar") {
            apply_rect_to_window(&existing, dip_rect, phys_rect, true);
            set_dock_visible(&existing, !should_hide_fs);
            continue;
        }
        let builder = tauri::WebviewWindowBuilder::new(
            app,
            "topbar",
            tauri::WebviewUrl::App("index.html?view=topbar".into()),
        )
        .title("Lume Dock Status Bar")
        .inner_size(dip_rect.width as f64, dip_rect.height as f64)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .resizable(false)
        .visible(false);
        if let Ok(win) = builder.build() {
            // Re-check enabled flag in case user turned it off while WebView2 was initializing.
            let still_enabled = state.lock().map(|g| g.top_bar_enabled).unwrap_or(false);
            if !still_enabled {
                let _ = win.destroy();
                continue;
            }
            apply_rect_to_window(&win, dip_rect, phys_rect, true);
            if !should_show_hidden_guard(state) {
                set_dock_visible(&win, true);
            }
        }
    }
}

fn should_show_hidden_guard(state: &Arc<Mutex<RuntimeState>>) -> bool {
    state
        .lock()
        .map(|g| g.is_hidden_by_policy() && !g.settings_open)
        .unwrap_or(false)
}

pub fn set_top_bar_height(app: &AppHandle, state: &Arc<Mutex<RuntimeState>>, raw_height: i32) {
    let Some(existing) = app.get_webview_window("topbar") else {
        return;
    };
    let (display_mode, current_id) = {
        let g = state.lock().unwrap();
        (g.display_mode.clone(), g.current_display_id.clone())
    };
    let displays = enumerate_all_displays(app);
    let Some(disp) = select_display(&display_mode, &displays, None, current_id.as_deref())
        .or_else(|| displays.first())
    else {
        return;
    };
    let sf = disp.scale_factor.max(0.5);
    let bar_h = raw_height.clamp(32, 560);
    let dip_rect = Rect {
        x: disp.bounds.x,
        y: disp.bounds.y,
        width: disp.bounds.width.max(320),
        height: bar_h,
    };
    let phys_rect = if let Some(bp) = disp.bounds_phys {
        Rect {
            x: bp.x,
            y: bp.y,
            width: bp.width.max(320),
            height: ((bar_h as f64) * sf).round() as i32,
        }
    } else {
        Rect {
            x: ((dip_rect.x as f64) * sf).round() as i32,
            y: ((dip_rect.y as f64) * sf).round() as i32,
            width: ((dip_rect.width as f64) * sf).round() as i32,
            height: ((dip_rect.height as f64) * sf).round() as i32,
        }
    };
    apply_rect_to_window(&existing, dip_rect, phys_rect, true);
    if bar_h > 32 {
        let _ = existing.set_focus();
    }
}

pub fn apply_all_dock_bounds(app: &AppHandle, state: &Arc<Mutex<RuntimeState>>) {
    if let Some(main_win) = app.get_webview_window("main") {
        apply_dock_bounds(&main_win, state, app);
    }
    let mirror_labels: Vec<String> = state
        .lock()
        .map(|g| g.mirrors.keys().cloned().collect())
        .unwrap_or_default();
    for label in mirror_labels {
        if let Some(w) = app.get_webview_window(&label) {
            apply_dock_bounds(&w, state, app);
        }
    }
    let needs_top_bar_sync = state.lock().map(|g| g.top_bar_enabled).unwrap_or(false)
        || app.get_webview_window("topbar").is_some();
    if needs_top_bar_sync {
        let app_tb = app.clone();
        let state_tb = state.clone();
        tauri::async_runtime::spawn_blocking(move || {
            sync_top_bar_window(&app_tb, &state_tb);
        });
    }
}

pub fn set_all_docks_visible(app: &AppHandle, state: &Arc<Mutex<RuntimeState>>, visible: bool) {
    if let Some(main_win) = app.get_webview_window("main") {
        set_dock_visible(&main_win, visible);
    }
    let mirror_labels: Vec<String> = state
        .lock()
        .map(|g| g.mirrors.keys().cloned().collect())
        .unwrap_or_default();
    for label in mirror_labels {
        if let Some(w) = app.get_webview_window(&label) {
            set_dock_visible(&w, visible);
        }
    }
}

pub fn set_boss_hidden(app: &AppHandle, state: &Arc<Mutex<RuntimeState>>, hidden: bool) {
    let (top_bar_enabled, should_show_main) = {
        let mut g = state.lock().unwrap();
        g.boss_hidden = hidden;
        if !hidden {
            g.auto_hide_policy.reset();
        }
        let show = !hidden && !g.is_hidden_by_policy() && !g.is_effective_auto_hide();
        (g.top_bar_enabled, show)
    };
    if hidden {
        set_all_docks_visible(app, state, false);
        if let Some(tb) = app.get_webview_window("topbar") {
            set_dock_visible(&tb, false);
        }
    } else {
        set_all_docks_visible(app, state, should_show_main);
        let top_hidden = should_show_hidden_guard(state);
        if top_bar_enabled && !top_hidden {
            if let Some(tb) = app.get_webview_window("topbar") {
                set_dock_visible(&tb, true);
            }
        }
    }
    let _ = app.emit("dock:boss-hidden", hidden);
}

#[cfg_attr(not(windows), allow(dead_code, unused_variables))]
pub fn reassert_all_overlays_topmost(app: &AppHandle, state: &Arc<Mutex<RuntimeState>>) {
    #[cfg(windows)]
    {
        let (skip, mirror_labels, top_bar_enabled) = {
            let g = state.lock().unwrap();
            let skip = g.boss_hidden || g.is_hidden_by_policy();
            (skip, g.mirrors.keys().cloned().collect::<Vec<_>>(), g.top_bar_enabled)
        };
        if skip {
            return;
        }
        if let Some(main_win) = app.get_webview_window("main") {
            platform::reassert_topmost_no_activate(&main_win);
        }
        for label in mirror_labels {
            if let Some(w) = app.get_webview_window(&label) {
                platform::reassert_topmost_no_activate(&w);
            }
        }
        if top_bar_enabled {
            if let Some(tb) = app.get_webview_window("topbar") {
                platform::reassert_topmost_no_activate(&tb);
            }
        }
    }
}

pub fn set_click_through(win: &WebviewWindow, ignore: bool) -> bool {
    #[cfg(windows)]
    {
        platform::set_click_through_exstyle(win, ignore)
    }
    #[cfg(not(windows))]
    {
        win.set_ignore_cursor_events(ignore).is_ok()
    }
}

pub fn set_dock_visible(win: &WebviewWindow, visible: bool) {
    let currently = win.is_visible().unwrap_or(true);
    if visible != currently {
        if visible {
            #[cfg(windows)]
            {
                // `show_sync_no_activate` emits `dock:visibility = true` on the main UI thread
                // right after `win.show()` finishes so the renderer never syncs while hidden.
                platform::show_sync_no_activate(win);
                return;
            }
            #[cfg(not(windows))]
            {
                let _ = win.show();
            }
        } else {
            let _ = win.hide();
        }
    }
    let _ = win.emit("dock:visibility", visible);
}

/// Reveals the Dock and focuses it atomically on the main UI thread so tao's
/// `WindowFlags::VISIBLE` is updated before `set_focus()` checks it.
pub fn show_dock_and_focus(win: &WebviewWindow) {
    let win_clone = win.clone();
    let _ = win.run_on_main_thread(move || {
        let _ = win_clone.show();
        let _ = win_clone.set_focus();
    });
    let _ = win.emit("dock:visibility", true);
}

pub fn spawn_background_monitor(
    app: AppHandle,
    state: Arc<Mutex<RuntimeState>>,
    events: Arc<WindowEventSignal>,
) {
    std::thread::spawn(move || {
        let past = Instant::now()
            .checked_sub(Duration::from_secs(10))
            .unwrap_or_else(Instant::now);
        let mut last_probe = past;
        let mut last_media = past;
        let mut last_clipboard = past;
        let mut last_keep_awake = past;
        let mut last_displays_at = past;
        let mut last_dirty_emit = past;
        #[cfg(windows)]
        let mut last_taskbar_guard = past;
        #[cfg(windows)]
        let mut last_topmost_guard = past;
        let mut cached_displays: Vec<DisplayInfo> = Vec::new();
        let mut last_fg_seq: u64 = 0;
        let mut last_list_seq: u64 = 0;
        let mut last_cursor_phys: Option<(i32, i32)> = None;
        let mut last_lbutton: bool = false;
        let mut last_hit_version: u64 = u64::MAX;
        let mut last_modal_open: bool = false;
        let mut last_ignore_cursor: Option<bool> = None;
        let mut last_media_state = crate::win_shell::MediaState::default();
        loop {
            std::thread::sleep(Duration::from_millis(45));
            let Some(_win) = app.get_webview_window("main") else {
                break;
            };
            #[cfg(windows)]
            let win = _win;
            let (
                paused,
                boss_hidden,
                clipboard_enabled,
                expanded,
                ctx_open,
                pop_open,
                settings_open,
                _auto_hide,
                dodge,
                desktop_only,
                fs_hide,
                display_mode,
                media_enabled,
                hit_version,
                _taskbar_mode,
            ) = {
                let g = state.lock().unwrap();
                (
                    g.power_paused,
                    g.boss_hidden,
                    g.clipboard_history_enabled,
                    g.expanded,
                    g.context_menu_open,
                    g.popover_open,
                    g.settings_open,
                    g.auto_hide,
                    g.dodge_window,
                    g.desktop_only,
                    g.fullscreen_hide,
                    g.display_mode.clone(),
                    g.media_enabled,
                    g.hit_rects_version,
                    g.taskbar_mode.clone(),
                )
            };
            if last_keep_awake.elapsed() >= Duration::from_millis(900) {
                last_keep_awake = Instant::now();
                crate::win_desktop::tick_keep_awake_on_monitor_thread();
            }
            if paused {
                continue;
            }
            if clipboard_enabled && last_clipboard.elapsed() >= Duration::from_millis(700) {
                last_clipboard = Instant::now();
                crate::win_clipboard::poll_if_enabled();
            }
            if boss_hidden {
                continue;
            }

            #[cfg(windows)]
            {
                if _taskbar_mode == "full-hide"
                    && last_taskbar_guard.elapsed() >= Duration::from_millis(900)
                {
                    last_taskbar_guard = Instant::now();
                    if crate::win_taskbar::enforce_full_hide_if_needed() {
                        apply_all_dock_bounds(&app, &state);
                    }
                }
                let fg_seq = events.fg_seq();
                let list_seq = events.list_seq();
                let fg_changed = fg_seq != last_fg_seq;
                let list_changed = list_seq != last_list_seq;

                // Anti-"desktop flash" Win+D guard: when Windows desktop (`WorkerW` / `Progman`)
                // takes foreground or on a 2.5s safety cadence, quietly reassert HWND_TOPMOST
                // without activating so Win+D never swallows or flashes the Dock / Top Bar.
                if (fg_changed
                    && last_topmost_guard.elapsed() >= Duration::from_millis(120)
                    && platform::is_desktop_shell_foreground())
                    || last_topmost_guard.elapsed() >= Duration::from_millis(2500)
                {
                    last_topmost_guard = Instant::now();
                    reassert_all_overlays_topmost(&app, &state);
                }

                // Push OS-driven window list invalidations to all Dock windows (<80ms latency)
                if list_changed && last_dirty_emit.elapsed() >= Duration::from_millis(80) {
                    last_list_seq = list_seq;
                    last_dirty_emit = Instant::now();
                    let _ = app.emit("dock:windows-dirty", list_seq);
                }

                // Refresh display geometry only every 2s or when foreground changes (avoids 20Hz EnumDisplayMonitors)
                if cached_displays.is_empty()
                    || last_displays_at.elapsed() >= Duration::from_secs(2)
                    || fg_changed
                {
                    let fresh = platform::enumerate_displays();
                    if !fresh.is_empty() {
                        let topology_changed = fresh.len() != cached_displays.len()
                            || fresh.iter().zip(cached_displays.iter()).any(|(a, b)| a.id != b.id || a.bounds != b.bounds);
                        cached_displays = fresh;
                        last_displays_at = Instant::now();
                        if topology_changed && display_mode == "all" {
                            let app_c = app.clone();
                            let state_c = state.clone();
                            tauri::async_runtime::spawn_blocking(move || {
                                sync_mirror_dock_windows(&app_c, &state_c);
                            });
                        }
                    }
                }
                if cached_displays.is_empty() {
                    continue;
                }
                let displays = &cached_displays;

                // Event-driven foreground, Desktop-Only & Smart Dodge probe (with slow safety heartbeat)
                let fallback_interval = if events.is_hook_active() {
                    Duration::from_millis(2000)
                } else if dodge || desktop_only {
                    Duration::from_millis(650)
                } else {
                    Duration::from_millis(2000)
                };
                let event_triggered = fg_changed && last_probe.elapsed() >= Duration::from_millis(45);
                let should_probe =
                    (fs_hide || dodge || desktop_only) && (event_triggered || last_probe.elapsed() >= fallback_interval);
                if should_probe {
                    last_fg_seq = fg_seq;
                    last_probe = Instant::now();
                    let (layout, current_id) = {
                        let g = state.lock().unwrap();
                        (g.layout.clone(), g.current_display_id.clone())
                    };
                    if let Some(disp) = select_display(&display_mode, displays, None, current_id.as_deref()) {
                        let sf = disp.scale_factor.max(0.5);
                        let target_pt = if let Some(bp) = disp.bounds_phys {
                            Point {
                                x: bp.x + bp.width / 2,
                                y: bp.y + bp.height / 2,
                            }
                        } else {
                            Point {
                                x: ((disp.bounds.x + disp.bounds.width / 2) as f64 * sf).round() as i32,
                                y: ((disp.bounds.y + disp.bounds.height / 2) as f64 * sf).round() as i32,
                            }
                        };
                        let dodge_rect = if dodge {
                            let collapsed = compute_dock_bounds(disp.work_area, &layout, false, 600, false);
                            let pill = compute_dock_visual_rect(collapsed, &layout);
                            let (left, top) = if let Some(wp) = disp.work_phys {
                                (
                                    wp.x + ((pill.x - disp.work_area.x) as f64 * sf).round() as i32,
                                    wp.y + ((pill.y - disp.work_area.y) as f64 * sf).round() as i32,
                                )
                            } else {
                                (
                                    (pill.x as f64 * sf).round() as i32,
                                    (pill.y as f64 * sf).round() as i32,
                                )
                            };
                            let right = left + (pill.width as f64 * sf).round() as i32;
                            let bottom = top + (pill.height as f64 * sf).round() as i32;
                            Some(windows::Win32::Foundation::RECT {
                                left,
                                top,
                                right,
                                bottom,
                            })
                        } else {
                            None
                        };
                        let outcome = platform::probe_foreground_and_dodge(
                            std::process::id(),
                            target_pt,
                            dodge_rect,
                            desktop_only,
                        );
                        let mut need_show_dock = false;
                        let mut need_show_topbar = false;
                        let mut need_hide = false;
                        {
                            let mut g = state.lock().unwrap();
                            if fs_hide && !outcome.own {
                                let was_hidden = g.fullscreen_policy.should_hide();
                                g.fullscreen_policy.update(outcome.fullscreen);
                                if settings_open {
                                    need_show_dock = true;
                                    need_show_topbar = g.top_bar_enabled;
                                } else if g.fullscreen_policy.should_hide() {
                                    need_hide = true;
                                } else if was_hidden && !(g.desktop_only && g.desktop_hidden) {
                                    g.auto_hide_policy.reset();
                                    need_show_dock = !g.auto_hide;
                                    need_show_topbar = g.top_bar_enabled;
                                }
                            }
                            if desktop_only {
                                let next_desktop_hidden = outcome.fullscreen || (outcome.has_visible_app && !outcome.own);
                                let was_dh = g.desktop_hidden;
                                g.desktop_hidden = next_desktop_hidden;
                                if settings_open || expanded || ctx_open || pop_open {
                                    // Keep visible while user explicitly interacts with Lume modal/launcher/settings
                                } else if g.desktop_hidden {
                                    need_hide = true;
                                } else if was_dh && !g.fullscreen_policy.should_hide() {
                                    g.auto_hide_policy.reset();
                                    need_show_dock = !g.auto_hide;
                                    need_show_topbar = g.top_bar_enabled;
                                }
                            } else if g.desktop_hidden {
                                g.desktop_hidden = false;
                            }
                            if dodge && outcome.occluded != g.dodge_occluded {
                                g.dodge_occluded = outcome.occluded;
                                if !g.dodge_occluded
                                    && !g.auto_hide
                                    && !g.is_hidden_by_policy()
                                    && !expanded
                                    && !settings_open
                                {
                                    g.auto_hide_policy.reset();
                                    need_show_dock = true;
                                }
                            }
                        }
                        if need_hide {
                            set_dock_visible(&win, false);
                            if let Some(tb) = app.get_webview_window("topbar") {
                                set_dock_visible(&tb, false);
                            }
                            last_ignore_cursor = None;
                        } else {
                            if need_show_dock {
                                set_dock_visible(&win, true);
                            }
                            if need_show_topbar {
                                if let Some(tb) = app.get_webview_window("topbar") {
                                    set_dock_visible(&tb, true);
                                }
                            }
                        }
                    }
                }

                // Cursor check: pixel-accurate transparent click-through + cursor display switch + auto-hide
                let modal_open = expanded || ctx_open || pop_open || settings_open;
                // Keep cursor-display switching active even while the floating Settings window is open
                // so users immediately see multi-monitor cursor following take effect.
                let cursor_switch_allowed = !expanded && !ctx_open && !pop_open && display_mode == "cursor";
                let cursor_phys = platform::cursor_phys_point();
                let lbutton = platform::is_left_mouse_down();
                let cursor_moved = cursor_phys != last_cursor_phys;
                let inputs_changed = cursor_moved
                    || lbutton != last_lbutton
                    || hit_version != last_hit_version
                    || modal_open != last_modal_open;
                last_cursor_phys = cursor_phys;
                last_lbutton = lbutton;
                last_hit_version = hit_version;
                last_modal_open = modal_open;

                // Multi-monitor cursor follow uses physical coordinates directly so mixed-DPI
                // displays whose DIP ranges overlap never misroute or bounce. Keep this above
                // the policy-hide short-circuit so moving from an occupied monitor to an empty
                // desktop monitor still switches displays under Desktop-Only mode.
                if cursor_switch_allowed {
                    if let Some((px, py)) = cursor_phys {
                        let switched = {
                            let mut g = state.lock().unwrap();
                            if let Some(chosen) = select_display_by_phys(
                                "cursor",
                                displays,
                                Some(Point { x: px, y: py }),
                                g.current_display_id.as_deref(),
                            ) {
                                if g.current_display_id.as_deref() != Some(chosen.id.as_str()) {
                                    g.current_display_id = Some(chosen.id.clone());
                                    g.auto_hide_policy.reset();
                                    g.dodge_occluded = false;
                                    true
                                } else {
                                    false
                                }
                            } else {
                                false
                            }
                        };
                        if switched {
                            last_probe = Instant::now() - Duration::from_secs(10);
                            last_ignore_cursor = None;
                            apply_dock_bounds(&win, &state, &app);
                            let should_show_now = {
                                let g = state.lock().unwrap();
                                !g.desktop_only
                                    && (!g.is_effective_auto_hide() || g.settings_open)
                                    && !g.is_hidden_by_policy()
                            };
                            if should_show_now && !win.is_visible().unwrap_or(true) {
                                set_dock_visible(&win, true);
                            }
                        }
                    }
                }

                let visible = win.is_visible().unwrap_or(true);
                let (blocked_by_policy, effective_auto) = {
                    let g = state.lock().unwrap();
                    (
                        !modal_open && g.is_hidden_by_policy(),
                        g.is_effective_auto_hide(),
                    )
                };
                if blocked_by_policy {
                    if visible {
                        set_dock_visible(&win, false);
                        last_ignore_cursor = None;
                    }
                    if let Some(tb) = app.get_webview_window("topbar") {
                        if tb.is_visible().unwrap_or(false) {
                            set_dock_visible(&tb, false);
                        }
                    }
                } else {
                    if !modal_open && effective_auto {
                        if let Some(cursor) = platform::cursor_dip_point(displays) {
                            let cur_vis = win.is_visible().unwrap_or(true);
                            let desired = {
                                let mut g = state.lock().unwrap();
                                let disp = cursor_phys
                                    .and_then(|(px, py)| {
                                        select_display_by_phys(
                                            &g.display_mode,
                                            displays,
                                            Some(Point { x: px, y: py }),
                                            g.current_display_id.as_deref(),
                                        )
                                    })
                                    .or_else(|| {
                                        select_display(
                                            &g.display_mode,
                                            displays,
                                            Some(cursor),
                                            g.current_display_id.as_deref(),
                                        )
                                    })
                                    .cloned();
                                if let Some(d) = disp {
                                    let bounds = compute_dock_bounds(
                                        d.work_area,
                                        &g.layout,
                                        false,
                                        g.panel_height,
                                        false,
                                    );
                                    let pos = g.layout.position;
                                    g.auto_hide_policy.update(
                                        cursor,
                                        bounds,
                                        d.bounds,
                                        d.work_area,
                                        cur_vis,
                                        now_ms(),
                                        pos,
                                    )
                                } else {
                                    cur_vis
                                }
                            };
                            if desired != cur_vis {
                                set_dock_visible(&win, desired);
                                if !desired {
                                    last_ignore_cursor = None;
                                }
                            }
                        }
                    }

                    // Pixel-accurate click-through for transparent Dock magnification headroom & margins
                    if win.is_visible().unwrap_or(false) && (inputs_changed || last_ignore_cursor.is_none()) {
                        let desired_ignore = if modal_open {
                            false
                        } else if let Some((px, py)) = cursor_phys {
                            let currently_interactive = last_ignore_cursor == Some(false);
                            let g = state.lock().unwrap();
                            if let Some(dock_bounds) = g.dock_bounds_phys {
                                should_ignore_cursor_events(
                                    Point { x: px, y: py },
                                    dock_bounds,
                                    &g.hit_rects_phys,
                                    g.dock_scale_factor,
                                    &g.layout,
                                    currently_interactive,
                                    lbutton,
                                    false,
                                )
                            } else {
                                false
                            }
                        } else {
                            false
                        };
                        if last_ignore_cursor != Some(desired_ignore) {
                            if set_click_through(&win, desired_ignore) {
                                last_ignore_cursor = Some(desired_ignore);
                            }
                        }
                    }
                }

                // Independent click-through, auto-hide & fullscreen/dodge management for secondary mirror Docks
                if display_mode == "all" {
                    let mirror_labels: Vec<String> = state
                        .lock()
                        .map(|g| g.mirrors.keys().cloned().collect())
                        .unwrap_or_default();
                    let cursor_dip = platform::cursor_dip_point(displays);
                    for mlabel in mirror_labels {
                        let Some(mwin) = app.get_webview_window(&mlabel) else {
                            continue;
                        };
                        let (m_disp_id, m_expanded, m_popover, m_bounds_phys, m_hit_rects, m_sf, m_layout, m_last_ign, m_auto_hide_global) = {
                            let g = state.lock().unwrap();
                            let Some(m) = g.mirrors.get(&mlabel) else {
                                continue;
                            };
                            (
                                m.display_id.clone(),
                                m.expanded,
                                m.popover_open,
                                m.dock_bounds_phys,
                                m.hit_rects_phys.clone(),
                                m.dock_scale_factor,
                                g.layout.clone(),
                                m.last_ignore_cursor,
                                g.auto_hide,
                            )
                        };
                        let m_modal = m_expanded || ctx_open || m_popover || settings_open;
                        let Some(disp) = displays.iter().find(|d| d.id == m_disp_id) else {
                            continue;
                        };

                        if should_probe {
                            let sf = disp.scale_factor.max(0.5);
                            let target_pt = if let Some(bp) = disp.bounds_phys {
                                Point { x: bp.x + bp.width / 2, y: bp.y + bp.height / 2 }
                            } else {
                                Point {
                                    x: ((disp.bounds.x + disp.bounds.width / 2) as f64 * sf).round() as i32,
                                    y: ((disp.bounds.y + disp.bounds.height / 2) as f64 * sf).round() as i32,
                                }
                            };
                            let dodge_rect = if dodge {
                                let collapsed = compute_dock_bounds(disp.work_area, &m_layout, false, 600, false);
                                let pill = compute_dock_visual_rect(collapsed, &m_layout);
                                let (left, top) = if let Some(wp) = disp.work_phys {
                                    (
                                        wp.x + ((pill.x - disp.work_area.x) as f64 * sf).round() as i32,
                                        wp.y + ((pill.y - disp.work_area.y) as f64 * sf).round() as i32,
                                    )
                                } else {
                                    ((pill.x as f64 * sf).round() as i32, (pill.y as f64 * sf).round() as i32)
                                };
                                Some(windows::Win32::Foundation::RECT {
                                    left,
                                    top,
                                    right: left + (pill.width as f64 * sf).round() as i32,
                                    bottom: top + (pill.height as f64 * sf).round() as i32,
                                })
                            } else {
                                None
                            };
                            let outcome = platform::probe_foreground_and_dodge(std::process::id(), target_pt, dodge_rect, desktop_only);
                            let mut m_need_show = false;
                            let mut m_need_hide = false;
                            if let Ok(mut g) = state.lock() {
                                if let Some(m) = g.mirrors.get_mut(&mlabel) {
                                    if fs_hide && !outcome.own {
                                        let was_h = m.fullscreen_policy.should_hide();
                                        m.fullscreen_policy.update(outcome.fullscreen);
                                        if settings_open {
                                            m_need_show = true;
                                        } else if m.fullscreen_policy.should_hide() {
                                            m_need_hide = true;
                                        } else if was_h && !(desktop_only && m.desktop_hidden) {
                                            m.auto_hide_policy.reset();
                                            m_need_show = !m_auto_hide_global;
                                        }
                                    }
                                    if desktop_only {
                                        let next_dh = outcome.fullscreen || (outcome.has_visible_app && !outcome.own);
                                        let was_dh = m.desktop_hidden;
                                        m.desktop_hidden = next_dh;
                                        if m_modal {
                                            // keep visible while modal
                                        } else if m.desktop_hidden {
                                            m_need_hide = true;
                                        } else if was_dh && !m.fullscreen_policy.should_hide() {
                                            m.auto_hide_policy.reset();
                                            m_need_show = !m_auto_hide_global;
                                        }
                                    } else if m.desktop_hidden {
                                        m.desktop_hidden = false;
                                    }
                                    if dodge && outcome.occluded != m.dodge_occluded {
                                        m.dodge_occluded = outcome.occluded;
                                        if !m.dodge_occluded
                                            && !m_auto_hide_global
                                            && !m.fullscreen_policy.should_hide()
                                            && !(desktop_only && m.desktop_hidden)
                                            && !m_expanded
                                            && !settings_open
                                        {
                                            m.auto_hide_policy.reset();
                                            m_need_show = true;
                                        }
                                    }
                                }
                            }
                            if m_need_hide {
                                set_dock_visible(&mwin, false);
                                if let Ok(mut g) = state.lock() {
                                    if let Some(m) = g.mirrors.get_mut(&mlabel) {
                                        m.last_ignore_cursor = None;
                                    }
                                }
                            } else if m_need_show {
                                set_dock_visible(&mwin, true);
                            }
                        }

                        let (m_policy_hide, m_eff_auto) = {
                            let g = state.lock().unwrap();
                            if let Some(m) = g.mirrors.get(&mlabel) {
                                let hidden_pol = m.fullscreen_policy.should_hide() || (g.desktop_only && m.desktop_hidden);
                                (
                                    hidden_pol,
                                    if g.desktop_only && m.desktop_hidden {
                                        false
                                    } else {
                                        g.auto_hide || (g.dodge_window && m.dodge_occluded)
                                    },
                                )
                            } else {
                                (false, false)
                            }
                        };
                        if !m_modal && m_policy_hide {
                            if mwin.is_visible().unwrap_or(true) {
                                set_dock_visible(&mwin, false);
                            }
                            continue;
                        }
                        if !m_modal && m_eff_auto {
                            if let Some(cur_dip) = cursor_dip {
                                let cur_vis = mwin.is_visible().unwrap_or(true);
                                let desired = {
                                    let mut g = state.lock().unwrap();
                                    let pos = g.layout.position;
                                    let bounds = compute_dock_bounds(disp.work_area, &g.layout, false, 600, false);
                                    if let Some(m) = g.mirrors.get_mut(&mlabel) {
                                        m.auto_hide_policy.update(
                                            cur_dip,
                                            bounds,
                                            disp.bounds,
                                            disp.work_area,
                                            cur_vis,
                                            now_ms(),
                                            pos,
                                        )
                                    } else {
                                        cur_vis
                                    }
                                };
                                if desired != cur_vis {
                                    set_dock_visible(&mwin, desired);
                                    if !desired {
                                        if let Ok(mut g) = state.lock() {
                                            if let Some(m) = g.mirrors.get_mut(&mlabel) {
                                                m.last_ignore_cursor = None;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if mwin.is_visible().unwrap_or(false) {
                            let desired_ignore = if m_modal {
                                false
                            } else if let (Some((px, py)), Some(mb)) = (cursor_phys, m_bounds_phys) {
                                should_ignore_cursor_events(
                                    Point { x: px, y: py },
                                    mb,
                                    &m_hit_rects,
                                    m_sf,
                                    &m_layout,
                                    m_last_ign == Some(false),
                                    lbutton,
                                    false,
                                )
                            } else {
                                false
                            };
                            if m_last_ign != Some(desired_ignore) && set_click_through(&mwin, desired_ignore) {
                                if let Ok(mut g) = state.lock() {
                                    if let Some(m) = g.mirrors.get_mut(&mlabel) {
                                        m.last_ignore_cursor = Some(desired_ignore);
                                    }
                                }
                            }
                        }
                    }
                }

                // Live SMTC media bar polling (only when enabled, visible and collapsed)
                if media_enabled
                    && !expanded
                    && win.is_visible().unwrap_or(false)
                    && last_media.elapsed() >= Duration::from_secs(2)
                {
                    last_media = Instant::now();
                    let next = crate::win_shell::query_media_state();
                    if next != last_media_state {
                        last_media_state = next.clone();
                        let _ = app.emit("dock:media-state", next);
                    }
                }
            }
            #[cfg(not(windows))]
            {
                let _ = (
                    &events,
                    &mut last_probe,
                    &mut last_media,
                    &mut last_displays_at,
                    &mut last_dirty_emit,
                    &mut cached_displays,
                    &mut last_fg_seq,
                    &mut last_list_seq,
                    &mut last_cursor_phys,
                    &mut last_lbutton,
                    &mut last_hit_version,
                    &mut last_modal_open,
                    &mut last_ignore_cursor,
                    &mut last_media_state,
                    _auto_hide,
                    dodge,
                    desktop_only,
                    fs_hide,
                    display_mode,
                    media_enabled,
                    expanded,
                    ctx_open,
                    pop_open,
                    settings_open,
                    hit_version,
                );
            }
        }
    });
}
