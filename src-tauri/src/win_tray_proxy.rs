//! Zero-injection Windows System Tray icon proxy via UI Automation (UIA).
//!
//! Enumerates third-party tray icons in `Shell_TrayWnd` without injecting DLLs or hooking
//! `explorer.exe`, and activates them with left-click (`Invoke` / cursor click) or
//! right-click (native app context menu), plus an instant fallback to the native overflow flyout.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayProxyItem {
    pub id: String,
    pub name: String,
    pub source: String,
    pub x: i32,
    pub y: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub unread: u32,
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromoteTrayResult {
    pub ok: bool,
    pub promoted: usize,
    pub total: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// Extracts an unread message count from a tray tooltip like `"微信 (15)"`, `"(3) Discord"`,
/// or `"QQ - 27条新消息"`. Ignores version numbers (e.g. `v2.0.3`) and large port/year numbers.
pub fn extract_tray_unread_count(raw: &str) -> u32 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 0;
    }
    // Pattern 1: Leading or trailing parenthesized number: "(15) WeChat" / "微信 (15)" / "微信（15）"
    for (open, close) in [('(', ')'), ('（', '）'), ('[', ']')] {
        let mut rest = trimmed;
        while let Some(s) = rest.find(open) {
            let after = &rest[s + open.len_utf8()..];
            if let Some(e) = after.find(close) {
                let inside = after[..e].trim().trim_end_matches('+');
                if !inside.is_empty() && inside.chars().all(|c| c.is_ascii_digit()) {
                    if let Ok(n) = inside.parse::<u32>() {
                        if n > 0 && n <= 999 {
                            return n;
                        }
                    }
                }
                rest = &after[e + close.len_utf8()..];
            } else {
                break;
            }
        }
    }
    // Pattern 2: Number directly followed by unread/message cue words
    let lower = trimmed.to_ascii_lowercase();
    for marker in ["条新消息", "条未读", "条消息", "个未读", " unread", " new message", " messages"] {
        if let Some(idx) = lower.find(marker) {
            let prefix = lower[..idx].trim_end();
            let digits: String = prefix
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            if let Ok(n) = digits.parse::<u32>() {
                if n > 0 && n <= 999 {
                    return n;
                }
            }
        }
    }
    0
}

/// Expands Windows 11 `NotifyIconSettings` `ExecutablePath` known-folder GUID prefixes into real paths.
pub fn expand_known_folder_guid_path(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"');
    if !trimmed.starts_with('{') {
        return trimmed.to_string();
    }
    let Some(end) = trimmed.find('}') else {
        return trimmed.to_string();
    };
    let guid = trimmed[..=end].to_ascii_uppercase();
    let tail = trimmed[end + 1..].trim_start_matches(['\\', '/']);
    let env_or = |key: &str, fallback: &str| {
        std::env::var(key).unwrap_or_else(|_| fallback.to_string())
    };
    let base = match guid.as_str() {
        "{6D809377-6AF0-444B-8957-A3773F02200E}" => env_or("ProgramFiles", "C:\\Program Files"),
        "{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}" => {
            env_or("ProgramFiles(x86)", "C:\\Program Files (x86)")
        }
        "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}" => {
            format!("{}\\System32", env_or("SystemRoot", "C:\\Windows"))
        }
        "{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}" => {
            format!("{}\\SysWOW64", env_or("SystemRoot", "C:\\Windows"))
        }
        "{F38BF404-1D43-42F2-9305-67DE0B28FC23}" => env_or("SystemRoot", "C:\\Windows"),
        "{F1B32785-6FBA-4FCF-9D55-7B8E7F157091}" => env_or("LOCALAPPDATA", ""),
        "{3EB685DB-65F9-4CF6-A03A-E3EF65729F3D}" => env_or("APPDATA", ""),
        "{5E6C858F-0E22-4760-9AFE-EA3317B67173}" => env_or("USERPROFILE", ""),
        _ => return trimmed.to_string(),
    };
    if base.is_empty() {
        return trimmed.to_string();
    }
    if tail.is_empty() {
        base
    } else {
        format!("{}\\{}", base.trim_end_matches(['\\', '/']), tail)
    }
}

fn normalize_match_token(raw: &str) -> String {
    raw.trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '-' | '_' | '.' | ':' | '—' | '·' | '|' | '(' | ')' | '[' | ']'))
        .collect()
}

fn strip_tray_status_suffix(raw: &str) -> &str {
    let trimmed = raw.trim();
    for sep in [" - ", " — ", " · ", " | ", "\n", " (", "（", ": ", "："] {
        if let Some((head, _)) = trimmed.split_once(sep) {
            if head.trim().chars().count() >= 2 {
                return head.trim();
            }
        }
    }
    trimmed
}

/// Zero-injection matcher connecting a tray button's UIA label (e.g. `"微信"`, `"Clash Verge v2.0"`,
/// `"Steam - 已登录"`) to a known local executable/shortcut target so we can display its real HD icon.
pub fn match_tray_name_to_target(
    tray_name: &str,
    candidates: &[(String, String)],
) -> Option<String> {
    let base = strip_tray_status_suffix(tray_name);
    let base_norm = normalize_match_token(base);
    let full_norm = normalize_match_token(tray_name);
    if base_norm.is_empty() {
        return None;
    }

    // Well-known Chinese/English tray label aliases -> exe/app keywords.
    let aliases: &[&str] = if full_norm.contains("微信") || full_norm.contains("wechat") {
        &["wechat", "weixin", "微信"]
    } else if full_norm.contains("网易云") || full_norm.contains("cloudmusic") {
        &["cloudmusic", "网易云音乐", "网易云"]
    } else if full_norm.contains("qq音乐") || full_norm.contains("qqmusic") {
        &["qqmusic", "qq音乐"]
    } else if full_norm == "qq" || base_norm == "qq" || full_norm.contains("腾讯qq") {
        &["qq", "腾讯qq"]
    } else if full_norm.contains("钉钉") || full_norm.contains("dingtalk") {
        &["dingtalk", "钉钉"]
    } else if full_norm.contains("飞书") || full_norm.contains("feishu") || full_norm.contains("lark") {
        &["feishu", "lark", "飞书"]
    } else if full_norm.contains("clash") {
        &["clashverge", "clashnyanpasu", "clashforwindows", "clash"]
    } else if full_norm.contains("steam") {
        &["steam"]
    } else if full_norm.contains("discord") {
        &["discord"]
    } else if full_norm.contains("v2ray") {
        &["v2rayn", "v2ray"]
    } else if full_norm.contains("小黑盒") || full_norm.contains("heybox") {
        &["heybox", "小黑盒"]
    } else if full_norm.contains("snipaste") {
        &["snipaste"]
    } else if full_norm.contains("pixpin") {
        &["pixpin"]
    } else if full_norm.contains("potplayer") {
        &["potplayer"]
    } else if full_norm.contains("obs") {
        &["obs64", "obsstudio", "obs"]
    } else if full_norm.contains("nvidia") {
        &["nvidia", "nvcontainer"]
    } else if full_norm.contains("powertoys") {
        &["powertoys"]
    } else if full_norm.contains("oneDrive") || full_norm.contains("onedrive") {
        &["onedrive"]
    } else {
        &[]
    };

    let mut best: Option<(i32, &str)> = None;
    for (cand_name, cand_target) in candidates {
        if cand_target.trim().is_empty() {
            continue;
        }
        let cn = normalize_match_token(cand_name);
        let stem = std::path::Path::new(cand_target)
            .file_stem()
            .and_then(|s| s.to_str())
            .map(normalize_match_token)
            .unwrap_or_default();

        let mut score = 0i32;
        if !cn.is_empty() && (cn == base_norm || cn == full_norm) {
            score = 100;
        } else if !stem.is_empty() && (stem == base_norm || stem == full_norm) {
            score = 95;
        } else if !aliases.is_empty()
            && aliases.iter().any(|a| cn == *a || stem == *a)
        {
            score = 92;
        } else if !aliases.is_empty()
            && aliases
                .iter()
                .any(|a| a.len() >= 3 && (cn.contains(a) || stem.contains(a)))
        {
            score = 80;
        } else if base_norm.chars().count() >= 3
            && !cn.is_empty()
            && (cn.starts_with(&base_norm) || base_norm.starts_with(&cn))
        {
            score = 72;
        } else if base_norm.chars().count() >= 3
            && !stem.is_empty()
            && (stem.starts_with(&base_norm) || base_norm.starts_with(&stem))
        {
            score = 68;
        } else if base_norm.chars().count() >= 4
            && !cn.is_empty()
            && (cn.contains(&base_norm) || full_norm.contains(&cn))
        {
            score = 55;
        }

        if score > best.map(|b| b.0).unwrap_or(0) {
            best = Some((score, cand_target.as_str()));
        }
    }

    best.map(|(_, t)| t.to_string())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayProxyListResult {
    pub supported: bool,
    pub items: Vec<TrayProxyItem>,
    pub has_overflow: bool,
}

/// Filters out Windows system chrome buttons (Start, Search, Task View, Widgets, Clock,
/// Quick Settings, Overflow Chevron, and Lume Dock itself) so the tray proxy focuses cleanly
/// on third-party background app icons.
pub fn is_third_party_tray_button(auto_id: &str, name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return false;
    }
    let aid = auto_id.trim().to_ascii_lowercase();
    let low = trimmed.to_ascii_lowercase();

    if low.contains("lume dock") {
        return false;
    }
    if aid.starts_with("appid:")
        || matches!(
            aid.as_str(),
            "startbutton"
                | "searchbutton"
                | "taskviewbutton"
                | "widgetsbutton"
                | "showdesktop"
                | "systemtrayicon"
                | "clockbutton"
                | "notificationcenterbutton"
                | "controlcenterbutton"
                | "inputindicator"
        )
    {
        return false;
    }
    if aid.contains("chevron")
        || aid.contains("overflow")
        || low.contains("show hidden icons")
        || low.contains("显示隐藏的图标")
        || low.contains("通知区域")
        || low.contains("system clock")
        || low.contains("系统时钟")
        || low.contains("notification center")
        || low.contains("快速设置")
        || low.contains("quick settings")
        || low.contains("显示桌面")
        || low.contains("show desktop")
        || low.contains("任务视图")
        || low.contains("task view")
        || low == "开始"
        || low == "start"
        || low == "搜索"
        || low == "search"
    {
        return false;
    }
    true
}

#[cfg(windows)]
mod platform {
    use super::{
        expand_known_folder_guid_path, extract_tray_unread_count, is_third_party_tray_button,
        PromoteTrayResult, TrayProxyItem, TrayProxyListResult,
    };
    use std::collections::HashSet;
    use std::ffi::c_void;
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_READ, KEY_WRITE, REG_DWORD,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationInvokePattern, TreeScope_Descendants,
        UIA_ButtonControlTypeId, UIA_InvokePatternId,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS,
        KEYEVENTF_KEYUP, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_RIGHTDOWN,
        MOUSEEVENTF_RIGHTUP, MOUSEINPUT, VIRTUAL_KEY, VK_B, VK_LWIN,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetCursorPos, GetWindowRect, SetCursorPos,
    };

    #[link(name = "advapi32")]
    extern "system" {
        fn RegEnumKeyExW(
            h_key: *mut c_void,
            dw_index: u32,
            lp_name: *mut u16,
            lpcch_name: *mut u32,
            lp_reserved: *mut u32,
            lp_class: *mut u16,
            lpcch_class: *mut u32,
            lpft_last_write_time: *mut c_void,
        ) -> u32;
    }

    const NOTIFY_SETTINGS_ROOT: &str = "Control Panel\\NotifyIconSettings";

    fn wide_nul(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    fn query_reg_string(hkey: HKEY, name: &str) -> Option<String> {
        let val_name = wide_nul(name);
        let mut size = 0u32;
        unsafe {
            if RegQueryValueExW(hkey, PCWSTR(val_name.as_ptr()), None, None, None, Some(&mut size))
                .is_err()
                || size < 2
                || size > 32768
            {
                return None;
            }
            let mut buf = vec![0u16; (size as usize + 1) / 2];
            if RegQueryValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                None,
                None,
                Some(buf.as_mut_ptr() as *mut u8),
                Some(&mut size),
            )
            .is_err()
            {
                return None;
            }
            let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let s = String::from_utf16_lossy(&buf[..len]).trim().to_string();
            if s.is_empty() { None } else { Some(s) }
        }
    }

    fn query_reg_dword(hkey: HKEY, name: &str) -> Option<u32> {
        let val_name = wide_nul(name);
        let mut data = 0u32;
        let mut size = std::mem::size_of::<u32>() as u32;
        unsafe {
            if RegQueryValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                None,
                None,
                Some(&mut data as *mut u32 as *mut u8),
                Some(&mut size),
            )
            .is_ok()
            {
                Some(data)
            } else {
                None
            }
        }
    }

    /// Reads Windows 11 `HKCU\Control Panel\NotifyIconSettings` subkeys to map tray tooltips
    /// directly to exact `.exe` paths for sharp HD icons.
    fn read_notify_icon_candidates() -> Vec<(String, String)> {
        let mut out = Vec::new();
        let root_w = wide_nul(NOTIFY_SETTINGS_ROOT);
        let mut root_key = HKEY::default();
        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(root_w.as_ptr()),
                0,
                KEY_READ,
                &mut root_key,
            )
            .is_err()
            {
                return out;
            }
            let mut idx = 0u32;
            loop {
                let mut name_buf = [0u16; 256];
                let mut name_len = name_buf.len() as u32;
                let rc = RegEnumKeyExW(
                    root_key.0,
                    idx,
                    name_buf.as_mut_ptr(),
                    &mut name_len,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                );
                if rc != 0 || idx > 512 {
                    break;
                }
                idx += 1;
                let sub = String::from_utf16_lossy(&name_buf[..name_len as usize]);
                let sub_w = wide_nul(&sub);
                let mut sub_key = HKEY::default();
                if RegOpenKeyExW(root_key, PCWSTR(sub_w.as_ptr()), 0, KEY_READ, &mut sub_key).is_ok() {
                    if let Some(raw_exe) = query_reg_string(sub_key, "ExecutablePath") {
                        let exe = expand_known_folder_guid_path(&raw_exe);
                        if !exe.is_empty() && std::path::Path::new(&exe).exists() {
                            let tip = query_reg_string(sub_key, "InitialTooltip").unwrap_or_default();
                            if !tip.is_empty() {
                                out.push((tip, exe.clone()));
                            }
                            if let Some(stem) = std::path::Path::new(&exe)
                                .file_stem()
                                .and_then(|s| s.to_str())
                            {
                                out.push((stem.to_string(), exe));
                            }
                        }
                    }
                    let _ = RegCloseKey(sub_key);
                }
            }
            let _ = RegCloseKey(root_key);
        }
        out
    }

    /// Promotes all Windows 11 system tray entries (`IsPromoted = 1`) under
    /// `HKCU\Control Panel\NotifyIconSettings` so hidden overflow icons surface to the
    /// taskbar UIA tree and appear directly on Lume Dock's top status bar.
    pub fn promote_all_tray_icons() -> PromoteTrayResult {
        let root_w = wide_nul(NOTIFY_SETTINGS_ROOT);
        let mut root_key = HKEY::default();
        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(root_w.as_ptr()),
                0,
                KEY_READ,
                &mut root_key,
            )
            .is_err()
            {
                return PromoteTrayResult {
                    ok: false,
                    promoted: 0,
                    total: 0,
                    message: Some("当前系统未找到 Windows 11 托盘配置项（Win10 请在系统任务栏设置中开启“始终显示所有图标”）".into()),
                };
            }
            let mut idx = 0u32;
            let mut total = 0usize;
            let mut promoted = 0usize;
            let val_name = wide_nul("IsPromoted");
            let one_bytes = 1u32.to_le_bytes();
            loop {
                let mut name_buf = [0u16; 256];
                let mut name_len = name_buf.len() as u32;
                let rc = RegEnumKeyExW(
                    root_key.0,
                    idx,
                    name_buf.as_mut_ptr(),
                    &mut name_len,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                );
                if rc != 0 || idx > 512 {
                    break;
                }
                idx += 1;
                let sub = String::from_utf16_lossy(&name_buf[..name_len as usize]);
                let sub_w = wide_nul(&sub);
                let mut sub_key = HKEY::default();
                if RegOpenKeyExW(
                    root_key,
                    PCWSTR(sub_w.as_ptr()),
                    0,
                    KEY_READ | KEY_WRITE,
                    &mut sub_key,
                )
                .is_ok()
                {
                    let has_exe = query_reg_string(sub_key, "ExecutablePath").is_some();
                    if has_exe {
                        total += 1;
                        if query_reg_dword(sub_key, "IsPromoted").unwrap_or(0) != 1 {
                            if RegSetValueExW(
                                sub_key,
                                PCWSTR(val_name.as_ptr()),
                                0,
                                REG_DWORD,
                                Some(&one_bytes),
                            )
                            .is_ok()
                            {
                                promoted += 1;
                            }
                        }
                    }
                    let _ = RegCloseKey(sub_key);
                }
            }
            let _ = RegCloseKey(root_key);
            PromoteTrayResult {
                ok: true,
                promoted,
                total,
                message: Some(if promoted > 0 {
                    format!("已提升 {promoted} 个隐藏后台图标到顶栏可见区")
                } else {
                    format!("全部 {total} 个已登记后台图标均处于可见状态")
                }),
            }
        }
    }

    fn find_window_by_class(class_name: &str) -> Option<HWND> {
        let wide: Vec<u16> = class_name.encode_utf16().chain(Some(0)).collect();
        unsafe {
            let hwnd = FindWindowW(PCWSTR(wide.as_ptr()), PCWSTR::null()).ok()?;
            if hwnd.0.is_null() {
                None
            } else {
                Some(hwnd)
            }
        }
    }

    fn is_chevron_button(auto_id: &str, name: &str) -> bool {
        let aid = auto_id.trim().to_ascii_lowercase();
        let low = name.trim().to_ascii_lowercase();
        aid.contains("chevron")
            || aid.contains("overflow")
            || aid == "systemtrayicon"
            || low.contains("show hidden icons")
            || low.contains("显示隐藏的图标")
    }

    fn click_point(x: i32, y: i32, right_click: bool, restore_cursor: bool) {
        unsafe {
            let mut orig = POINT::default();
            let saved = GetCursorPos(&mut orig).is_ok().then_some(orig);
            let _ = SetCursorPos(x, y);
            std::thread::sleep(std::time::Duration::from_millis(18));
            let (down_flag, up_flag) = if right_click {
                (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP)
            } else {
                (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)
            };
            let inputs = [
                INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dwFlags: down_flag,
                            ..Default::default()
                        },
                    },
                },
                INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dwFlags: up_flag,
                            ..Default::default()
                        },
                    },
                },
            ];
            let _ = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
            if restore_cursor {
                std::thread::sleep(std::time::Duration::from_millis(24));
                if let Some(pt) = saved {
                    let _ = SetCursorPos(pt.x, pt.y);
                }
            }
        }
    }

    pub fn list_system_tray_icons() -> TrayProxyListResult {
        let Some(tray_hwnd) = find_window_by_class("Shell_TrayWnd") else {
            return TrayProxyListResult {
                supported: true,
                items: Vec::new(),
                has_overflow: false,
            };
        };
        unsafe {
            let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let result = (|| -> TrayProxyListResult {
                let Ok(automation): windows::core::Result<IUIAutomation> =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                else {
                    return TrayProxyListResult {
                        supported: true,
                        items: Vec::new(),
                        has_overflow: false,
                    };
                };
                let mut tray_rect = RECT::default();
                let has_tray_rect = GetWindowRect(tray_hwnd, &mut tray_rect).is_ok();
                let tray_w = tray_rect.right - tray_rect.left;
                let tray_h = tray_rect.bottom - tray_rect.top;
                let Ok(root) = automation.ElementFromHandle(tray_hwnd) else {
                    return TrayProxyListResult {
                        supported: true,
                        items: Vec::new(),
                        has_overflow: false,
                    };
                };
                let Ok(cond) = automation.CreateTrueCondition() else {
                    return TrayProxyListResult {
                        supported: true,
                        items: Vec::new(),
                        has_overflow: false,
                    };
                };
                let Ok(arr) = root.FindAll(TreeScope_Descendants, &cond) else {
                    return TrayProxyListResult {
                        supported: true,
                        items: Vec::new(),
                        has_overflow: false,
                    };
                };
                let len = arr.Length().unwrap_or(0).min(400);
                let mut items = Vec::new();
                let mut seen = HashSet::new();
                let mut has_overflow = false;
                for i in 0..len {
                    let Ok(el) = arr.GetElement(i) else { continue };
                    if el.CurrentControlType().ok() != Some(UIA_ButtonControlTypeId) {
                        continue;
                    }
                    let Ok(rect) = el.CurrentBoundingRectangle() else { continue };
                    let w = rect.right - rect.left;
                    let h = rect.bottom - rect.top;
                    if w < 12 || h < 12 || w > 96 || h > 96 {
                        continue;
                    }
                    let cx = rect.left + w / 2;
                    let cy = rect.top + h / 2;
                    let auto_id = el
                        .CurrentAutomationId()
                        .map(|b| b.to_string())
                        .unwrap_or_default();
                    let name = el
                        .CurrentName()
                        .map(|b| b.to_string())
                        .unwrap_or_default();
                    if is_chevron_button(&auto_id, &name) {
                        has_overflow = true;
                        continue;
                    }
                    if !is_third_party_tray_button(&auto_id, &name) {
                        continue;
                    }
                    let aid_low = auto_id.trim().to_ascii_lowercase();
                    let explicit_tray = aid_low == "notifyitemicon"
                        || aid_low.contains("notify")
                        || aid_low.contains("tray");
                    if !explicit_tray && has_tray_rect {
                        let horizontal = tray_w >= tray_h;
                        if horizontal && cx < tray_rect.left + tray_w / 2 {
                            continue;
                        }
                        if !horizontal && cy < tray_rect.top + tray_h / 2 {
                            continue;
                        }
                    }
                    let clean_name = name.trim().to_string();
                    let dedup = clean_name.to_ascii_lowercase();
                    if !seen.insert(dedup) {
                        continue;
                    }
                    let unread = extract_tray_unread_count(&clean_name);
                    items.push(TrayProxyItem {
                        id: format!("tray-{}", items.len()),
                        name: clean_name,
                        source: "taskbar".into(),
                        x: cx,
                        y: cy,
                        icon: None,
                        unread,
                    });
                    if items.len() >= 24 {
                        break;
                    }
                }
                if !items.is_empty() {
                    // Prioritize exact Win11 NotifyIconSettings ExecutablePath registry entries first
                    let mut candidates: Vec<(String, String)> = read_notify_icon_candidates();
                    let own_pid = std::process::id();
                    let win_res = crate::win_windows::list_windows(own_pid, "");
                    for w in win_res.windows {
                        if !w.exe.is_empty() {
                            candidates.push((w.app_name, w.exe));
                        }
                    }
                    let app_res = crate::win_apps::list_apps(&[], false);
                    for a in app_res.items {
                        if !a.target.is_empty() {
                            candidates.push((a.name, a.target));
                        }
                    }
                    for item in &mut items {
                        if let Some(target) = super::match_tray_name_to_target(&item.name, &candidates) {
                            item.icon = crate::win_icons::get_icon_cached(&target);
                        }
                    }
                }
                TrayProxyListResult {
                    supported: true,
                    items,
                    has_overflow,
                }
            })();
            if com_ok {
                CoUninitialize();
            }
            result
        }
    }

    pub fn activate_system_tray_icon(target_name: &str, right_click: bool) -> bool {
        let needle = target_name.trim().to_ascii_lowercase();
        if needle.is_empty() {
            return false;
        }
        let Some(tray_hwnd) = find_window_by_class("Shell_TrayWnd") else {
            return false;
        };
        unsafe {
            let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let ok = (|| -> bool {
                let Ok(automation): windows::core::Result<IUIAutomation> =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                else {
                    return false;
                };
                let Ok(root) = automation.ElementFromHandle(tray_hwnd) else {
                    return false;
                };
                let Ok(cond) = automation.CreateTrueCondition() else {
                    return false;
                };
                let Ok(arr) = root.FindAll(TreeScope_Descendants, &cond) else {
                    return false;
                };
                let len = arr.Length().unwrap_or(0).min(400);
                for i in 0..len {
                    let Ok(el) = arr.GetElement(i) else { continue };
                    if el.CurrentControlType().ok() != Some(UIA_ButtonControlTypeId) {
                        continue;
                    }
                    let name = el
                        .CurrentName()
                        .map(|b| b.to_string())
                        .unwrap_or_default();
                    if name.trim().to_ascii_lowercase() != needle {
                        continue;
                    }
                    let Ok(rect) = el.CurrentBoundingRectangle() else { continue };
                    let cx = rect.left + (rect.right - rect.left) / 2;
                    let cy = rect.top + (rect.bottom - rect.top) / 2;
                    if !right_click {
                        if let Ok(unk) = el.GetCurrentPattern(UIA_InvokePatternId) {
                            if let Ok(inv) = unk.cast::<IUIAutomationInvokePattern>() {
                                if inv.Invoke().is_ok() {
                                    return true;
                                }
                            }
                        }
                        click_point(cx, cy, false, true);
                        return true;
                    }
                    // For right-click, keep cursor near the spawned context menu so user can pick an item.
                    click_point(cx, cy, true, false);
                    return true;
                }
                false
            })();
            if com_ok {
                CoUninitialize();
            }
            ok
        }
    }

    pub fn open_native_tray_overflow() -> bool {
        // First try clicking the visible overflow chevron button cleanly via UIA.
        if let Some(tray_hwnd) = find_window_by_class("Shell_TrayWnd") {
            unsafe {
                let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
                let clicked = (|| -> bool {
                    let Ok(automation): windows::core::Result<IUIAutomation> =
                        CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                    else {
                        return false;
                    };
                    let Ok(root) = automation.ElementFromHandle(tray_hwnd) else {
                        return false;
                    };
                    let Ok(cond) = automation.CreateTrueCondition() else {
                        return false;
                    };
                    let Ok(arr) = root.FindAll(TreeScope_Descendants, &cond) else {
                        return false;
                    };
                    let len = arr.Length().unwrap_or(0).min(400);
                    for i in 0..len {
                        let Ok(el) = arr.GetElement(i) else { continue };
                        if el.CurrentControlType().ok() != Some(UIA_ButtonControlTypeId) {
                            continue;
                        }
                        let auto_id = el.CurrentAutomationId().map(|b| b.to_string()).unwrap_or_default();
                        let name = el.CurrentName().map(|b| b.to_string()).unwrap_or_default();
                        if !is_chevron_button(&auto_id, &name) {
                            continue;
                        }
                        if let Ok(unk) = el.GetCurrentPattern(UIA_InvokePatternId) {
                            if let Ok(inv) = unk.cast::<IUIAutomationInvokePattern>() {
                                if inv.Invoke().is_ok() {
                                    return true;
                                }
                            }
                        }
                        if let Ok(rect) = el.CurrentBoundingRectangle() {
                            let w = rect.right - rect.left;
                            let h = rect.bottom - rect.top;
                            if w >= 12 && h >= 12 {
                                click_point(rect.left + w / 2, rect.top + h / 2, false, false);
                                return true;
                            }
                        }
                    }
                    false
                })();
                if com_ok {
                    CoUninitialize();
                }
                if clicked {
                    return true;
                }
            }
        }
        // Fallback: send standard Win+B to reveal/focus Windows notification area.
        let make_key = |vk: VIRTUAL_KEY, up: bool| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let inputs = [
            make_key(VK_LWIN, false),
            make_key(VK_B, false),
            make_key(VK_B, true),
            make_key(VK_LWIN, true),
        ];
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) > 0 }
    }
}

#[cfg(windows)]
pub use platform::{
    activate_system_tray_icon, list_system_tray_icons, open_native_tray_overflow,
    promote_all_tray_icons,
};

#[cfg(not(windows))]
pub fn list_system_tray_icons() -> TrayProxyListResult {
    TrayProxyListResult {
        supported: false,
        items: Vec::new(),
        has_overflow: false,
    }
}

#[cfg(not(windows))]
pub fn activate_system_tray_icon(_target_name: &str, _right_click: bool) -> bool {
    false
}

#[cfg(not(windows))]
pub fn open_native_tray_overflow() -> bool {
    false
}

#[cfg(not(windows))]
pub fn promote_all_tray_icons() -> PromoteTrayResult {
    PromoteTrayResult {
        ok: false,
        promoted: 0,
        total: 0,
        message: Some("仅支持 Windows 11 系统托盘".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_proxy_filter_excludes_shell_chrome_and_keeps_third_party_apps() {
        assert!(!is_third_party_tray_button("StartButton", "开始"));
        assert!(!is_third_party_tray_button("SystemTrayIcon", "显示隐藏的图标"));
        assert!(!is_third_party_tray_button("NotifyItemIcon", "Lume Dock"));
        assert!(!is_third_party_tray_button("ClockButton", "系统时钟"));
        assert!(!is_third_party_tray_button("Appid:Chrome", "Google Chrome"));
        assert!(is_third_party_tray_button("NotifyItemIcon", "微信"));
        assert!(is_third_party_tray_button("NotifyItemIcon", "Clash Verge"));
        assert!(is_third_party_tray_button("", "v2rayN"));
    }

    #[test]
    fn tray_icon_matcher_resolves_chinese_english_and_suffixed_tray_labels() {
        let cands = vec![
            ("微信".into(), "C:\\Program Files\\Tencent\\Weixin\\Weixin.exe".into()),
            ("Clash Verge".into(), "C:\\Tools\\Clash Verge\\clash-verge.exe".into()),
            ("Steam".into(), "C:\\Program Files (x86)\\Steam\\steam.exe".into()),
            ("网易云音乐".into(), "C:\\Program Files\\Netease\\CloudMusic\\cloudmusic.exe".into()),
        ];
        assert_eq!(
            match_tray_name_to_target("微信 - 3条未读消息", &cands).as_deref(),
            Some("C:\\Program Files\\Tencent\\Weixin\\Weixin.exe")
        );
        assert_eq!(
            match_tray_name_to_target("Clash Verge v2.0.3", &cands).as_deref(),
            Some("C:\\Tools\\Clash Verge\\clash-verge.exe")
        );
        assert_eq!(
            match_tray_name_to_target("Steam (已登录)", &cands).as_deref(),
            Some("C:\\Program Files (x86)\\Steam\\steam.exe")
        );
        assert_eq!(
            match_tray_name_to_target("网易云音乐 - 正在播放", &cands).as_deref(),
            Some("C:\\Program Files\\Netease\\CloudMusic\\cloudmusic.exe")
        );
    }

    #[test]
    fn tray_unread_and_known_folder_guid_helpers_work() {
        assert_eq!(extract_tray_unread_count("微信 (15)"), 15);
        assert_eq!(extract_tray_unread_count("QQ - 27条新消息"), 27);
        assert_eq!(extract_tray_unread_count("(3) Discord"), 3);
        assert_eq!(extract_tray_unread_count("Clash Verge v2.0.3"), 0);
        assert_eq!(
            expand_known_folder_guid_path("C:\\Apps\\Tool.exe"),
            "C:\\Apps\\Tool.exe"
        );
        let expanded = expand_known_folder_guid_path(
            "{6D809377-6AF0-444B-8957-A3773F02200E}\\Tencent\\WeChat\\WeChat.exe",
        );
        assert!(expanded.ends_with("Tencent\\WeChat\\WeChat.exe"));
        assert!(!expanded.starts_with('{'));
    }
}
