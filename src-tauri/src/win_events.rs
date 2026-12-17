//! Win32 `SetWinEventHook` event-driven window monitor.
//!
//! Replaces high-frequency polling of foreground windows and open window lists
//! with OS-pushed `WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS` notifications
//! (zero DLL injection). Callbacks perform only O(1) atomic increments so the
//! Win32 message loop never stalls.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const FLASH_TTL: Duration = Duration::from_secs(180);

/// Win32 `HSHELL_FLASH` (`HSHELL_REDRAW | HSHELL_HIGHBIT` = `0x8006`).
pub const HSHELL_FLASH_CODE: usize = 0x8006;

pub fn is_shell_flash_wparam(wparam: usize) -> bool {
    wparam == HSHELL_FLASH_CODE
}

#[derive(Debug, Default)]
pub struct WindowEventSignal {
    fg_seq: AtomicU64,
    list_seq: AtomicU64,
    #[cfg_attr(not(windows), allow(dead_code))]
    hook_active: AtomicBool,
    flashing_hwnds: Mutex<HashMap<usize, Instant>>,
    flashing_exes: Mutex<HashMap<String, Instant>>,
}

impl WindowEventSignal {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn fg_seq(&self) -> u64 {
        self.fg_seq.load(Ordering::Acquire)
    }

    pub fn list_seq(&self) -> u64 {
        self.list_seq.load(Ordering::Acquire)
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn is_hook_active(&self) -> bool {
        self.hook_active.load(Ordering::Acquire)
    }

    pub fn mark_foreground_and_list(&self) {
        self.fg_seq.fetch_add(1, Ordering::Release);
        self.list_seq.fetch_add(1, Ordering::Release);
    }

    pub fn mark_list_only(&self) {
        self.list_seq.fetch_add(1, Ordering::Release);
    }

    pub fn record_flash(&self, hwnd: usize, exe_key: Option<String>) {
        let now = Instant::now();
        if hwnd != 0 {
            if let Ok(mut g) = self.flashing_hwnds.lock() {
                g.retain(|_, ts| now.duration_since(*ts) < FLASH_TTL);
                if g.len() >= 64 {
                    g.clear();
                }
                g.insert(hwnd, now);
            }
        }
        if let Some(k) = exe_key.filter(|s| !s.is_empty()) {
            if let Ok(mut g) = self.flashing_exes.lock() {
                g.retain(|_, ts| now.duration_since(*ts) < FLASH_TTL);
                if g.len() >= 64 {
                    g.clear();
                }
                g.insert(k, now);
            }
        }
        self.mark_list_only();
    }

    pub fn clear_flash(&self, hwnd: usize, exe_key: Option<&str>) {
        let mut changed = false;
        if hwnd != 0 {
            if let Ok(mut g) = self.flashing_hwnds.lock() {
                if g.remove(&hwnd).is_some() {
                    changed = true;
                }
            }
        }
        if let Some(k) = exe_key.filter(|s| !s.is_empty()) {
            if let Ok(mut g) = self.flashing_exes.lock() {
                if g.remove(k).is_some() {
                    changed = true;
                }
            }
        }
        if changed {
            self.mark_list_only();
        }
    }

    pub fn snapshot_flashing(&self) -> (HashSet<usize>, HashSet<String>) {
        let now = Instant::now();
        let hwnds = if let Ok(mut g) = self.flashing_hwnds.lock() {
            g.retain(|_, ts| now.duration_since(*ts) < FLASH_TTL);
            g.keys().copied().collect()
        } else {
            HashSet::new()
        };
        let exes = if let Ok(mut g) = self.flashing_exes.lock() {
            g.retain(|_, ts| now.duration_since(*ts) < FLASH_TTL);
            g.keys().cloned().collect()
        } else {
            HashSet::new()
        };
        (hwnds, exes)
    }

    #[cfg(windows)]
    fn set_hook_active(&self, active: bool) {
        self.hook_active.store(active, Ordering::Release);
    }
}

/// Pure classification helper so event filtering rules are testable cross-platform.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowEventKind {
    Ignore,
    ForegroundAndList,
    ListOnly,
}

pub const EV_SYSTEM_FOREGROUND: u32 = 0x0003;
pub const EV_SYSTEM_MOVESIZEEND: u32 = 0x000B;
pub const EV_SYSTEM_MINIMIZESTART: u32 = 0x0016;
pub const EV_SYSTEM_MINIMIZEEND: u32 = 0x0017;
pub const EV_OBJECT_CREATE: u32 = 0x8000;
pub const EV_OBJECT_DESTROY: u32 = 0x8001;
pub const EV_OBJECT_SHOW: u32 = 0x8002;
pub const EV_OBJECT_HIDE: u32 = 0x8003;
pub const EV_OBJECT_NAMECHANGE: u32 = 0x800C;

pub fn classify_win_event(
    event: u32,
    id_object: i32,
    id_child: i32,
    hwnd_non_null: bool,
) -> WindowEventKind {
    if !hwnd_non_null || id_child != 0 {
        return WindowEventKind::Ignore;
    }
    match event {
        EV_SYSTEM_FOREGROUND
        | EV_SYSTEM_MOVESIZEEND
        | EV_SYSTEM_MINIMIZESTART
        | EV_SYSTEM_MINIMIZEEND => WindowEventKind::ForegroundAndList,
        EV_OBJECT_CREATE | EV_OBJECT_DESTROY | EV_OBJECT_SHOW | EV_OBJECT_HIDE => {
            if id_object == 0 {
                // OBJID_WINDOW == 0: top-level window lifecycle can also affect Smart Dodge occlusion
                WindowEventKind::ForegroundAndList
            } else {
                WindowEventKind::Ignore
            }
        }
        EV_OBJECT_NAMECHANGE => {
            if id_object == 0 {
                WindowEventKind::ListOnly
            } else {
                WindowEventKind::Ignore
            }
        }
        _ => WindowEventKind::Ignore,
    }
}

#[cfg(windows)]
pub fn spawn_win_event_hook(signal: Arc<WindowEventSignal>) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::sync::atomic::AtomicU32;
    use std::sync::OnceLock;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HINSTANCE, HMODULE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DeregisterShellHookWindow, DestroyWindow,
        DispatchMessageW, GetMessageW, RegisterClassW, RegisterShellHookWindow,
        RegisterWindowMessageW, TranslateMessage, EVENT_OBJECT_CREATE, EVENT_OBJECT_HIDE,
        EVENT_OBJECT_NAMECHANGE, EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND,
        EVENT_SYSTEM_MOVESIZEEND, MSG, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WNDCLASSW,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    static SIGNAL_SLOT: OnceLock<Arc<WindowEventSignal>> = OnceLock::new();
    static SHELLHOOK_MSG: AtomicU32 = AtomicU32::new(0);
    let _ = SIGNAL_SLOT.set(signal.clone());

    unsafe extern "system" fn shell_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let hook_msg = SHELLHOOK_MSG.load(Ordering::Acquire);
        if hook_msg != 0 && msg == hook_msg && is_shell_flash_wparam(wparam.0) {
            let target_hwnd = lparam.0 as usize;
            if target_hwnd != 0 {
                if let Some(sig) = SIGNAL_SLOT.get() {
                    let exe_key = crate::win_windows::query_process_exe_key_for_hwnd(target_hwnd);
                    sig.record_flash(target_hwnd, exe_key);
                }
            }
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe extern "system" fn proc_cb(
        _hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        id_object: i32,
        id_child: i32,
        _thread: u32,
        _time: u32,
    ) {
        let Some(sig) = SIGNAL_SLOT.get() else {
            return;
        };
        match classify_win_event(event, id_object, id_child, !hwnd.0.is_null()) {
            WindowEventKind::Ignore => {}
            WindowEventKind::ForegroundAndList => {
                if event == EV_SYSTEM_FOREGROUND {
                    let raw = hwnd.0 as usize;
                    let exe_key = crate::win_windows::query_process_exe_key_for_hwnd(raw);
                    sig.clear_flash(raw, exe_key.as_deref());
                }
                sig.mark_foreground_and_list();
            }
            WindowEventKind::ListOnly => sig.mark_list_only(),
        }
    }

    std::thread::spawn(move || unsafe {
        let flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
        let h1 = SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            HMODULE::default(),
            Some(proc_cb),
            0,
            0,
            flags,
        );
        let h2 = SetWinEventHook(
            EVENT_SYSTEM_MOVESIZEEND,
            EVENT_SYSTEM_MINIMIZEEND,
            HMODULE::default(),
            Some(proc_cb),
            0,
            0,
            flags,
        );
        let h3 = SetWinEventHook(
            EVENT_OBJECT_CREATE,
            EVENT_OBJECT_HIDE,
            HMODULE::default(),
            Some(proc_cb),
            0,
            0,
            flags,
        );
        let h4 = SetWinEventHook(
            EVENT_OBJECT_NAMECHANGE,
            EVENT_OBJECT_NAMECHANGE,
            HMODULE::default(),
            Some(proc_cb),
            0,
            0,
            flags,
        );

        // Register a hidden top-level zero-size tool window for OS-pushed HSHELL_FLASH
        // notifications (zero DLL injection, zero extra threads).
        let mut shell_hwnd = HWND::default();
        let hmod = GetModuleHandleW(None).unwrap_or_default();
        let hinst = HINSTANCE(hmod.0);
        let class_name: Vec<u16> = OsStr::new("LumeDockShellFlashWnd")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let wc = WNDCLASSW {
            lpfnWndProc: Some(shell_wnd_proc),
            hInstance: hinst,
            lpszClassName: PCWSTR(class_name.as_ptr()),
            ..Default::default()
        };
        RegisterClassW(&wc);
        if let Ok(hw) = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            PCWSTR(class_name.as_ptr()),
            PCWSTR(class_name.as_ptr()),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            hinst,
            None,
        ) {
            shell_hwnd = hw;
            let msg_name: Vec<u16> = OsStr::new("SHELLHOOK")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let msg_id = RegisterWindowMessageW(PCWSTR(msg_name.as_ptr()));
            if msg_id != 0 {
                SHELLHOOK_MSG.store(msg_id, Ordering::Release);
                let _ = RegisterShellHookWindow(shell_hwnd);
            }
        }

        let any_ok = !h1.is_invalid() || !h2.is_invalid() || !h3.is_invalid() || !h4.is_invalid();
        signal.set_hook_active(any_ok);
        if !any_ok && shell_hwnd.0.is_null() {
            return;
        }

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, HWND::default(), 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        if !shell_hwnd.0.is_null() {
            let _ = DeregisterShellHookWindow(shell_hwnd);
            let _ = DestroyWindow(shell_hwnd);
        }
        for h in [h1, h2, h3, h4] {
            if !h.is_invalid() {
                let _ = UnhookWinEvent(h);
            }
        }
        signal.set_hook_active(false);
    });
}

#[cfg(not(windows))]
pub fn spawn_win_event_hook(_signal: Arc<WindowEventSignal>) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_classification_filters_noise_and_routes_flags() {
        assert_eq!(
            classify_win_event(EV_SYSTEM_FOREGROUND, 0, 0, true),
            WindowEventKind::ForegroundAndList
        );
        assert_eq!(
            classify_win_event(EV_SYSTEM_MOVESIZEEND, 0, 0, true),
            WindowEventKind::ForegroundAndList
        );
        assert_eq!(
            classify_win_event(EV_OBJECT_SHOW, 0, 0, true),
            WindowEventKind::ForegroundAndList
        );
        assert_eq!(
            classify_win_event(EV_OBJECT_NAMECHANGE, 0, 0, true),
            WindowEventKind::ListOnly
        );
        // Non-window child/control events must be filtered to prevent event storms
        assert_eq!(
            classify_win_event(EV_OBJECT_NAMECHANGE, -4, 0, true),
            WindowEventKind::Ignore
        );
        assert_eq!(
            classify_win_event(EV_OBJECT_CREATE, 0, 2, true),
            WindowEventKind::Ignore
        );
        assert_eq!(
            classify_win_event(EV_SYSTEM_FOREGROUND, 0, 0, false),
            WindowEventKind::Ignore
        );
    }

    #[test]
    fn signal_counters_increment_atomically() {
        let sig = WindowEventSignal::new();
        assert_eq!(sig.fg_seq(), 0);
        assert_eq!(sig.list_seq(), 0);
        sig.mark_list_only();
        assert_eq!(sig.fg_seq(), 0);
        assert_eq!(sig.list_seq(), 1);
        sig.mark_foreground_and_list();
        assert_eq!(sig.fg_seq(), 1);
        assert_eq!(sig.list_seq(), 2);

        assert!(is_shell_flash_wparam(HSHELL_FLASH_CODE));
        assert!(!is_shell_flash_wparam(6));
        sig.record_flash(0x1234, Some("c:\\apps\\weixin.exe".into()));
        let (hwnds, exes) = sig.snapshot_flashing();
        assert!(hwnds.contains(&0x1234));
        assert!(exes.contains("c:\\apps\\weixin.exe"));
        sig.clear_flash(0x1234, Some("c:\\apps\\weixin.exe"));
        let (hwnds2, exes2) = sig.snapshot_flashing();
        assert!(hwnds2.is_empty());
        assert!(exes2.is_empty());
    }
}
