use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowRecord {
    pub hwnd: String,
    pub pid: u32,
    pub title: String,
    pub exe: String,
    pub exe_key: String,
    pub app_name: String,
    pub minimized: bool,
    pub active: bool,
    pub topmost_external: bool,
    #[serde(default)]
    pub topmost: bool,
    #[serde(default)]
    pub attention: bool,
    #[serde(default)]
    pub unread_count: u32,
}

/// Computes target `(x, y, width, height)` inside a monitor work area for quick snap modes.
pub fn compute_snap_rect(
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    mode: &str,
) -> Option<(i32, i32, i32, i32)> {
    let w = right - left;
    let h = bottom - top;
    if w < 120 || h < 120 {
        return None;
    }
    match mode {
        "snap-left" => Some((left, top, w / 2, h)),
        "snap-right" => {
            let half = w / 2;
            Some((left + half, top, w - half, h))
        }
        "snap-center" => {
            let cw = ((w as f64) * 0.72).round() as i32;
            let ch = ((h as f64) * 0.82).round() as i32;
            let cw = cw.clamp(720.min(w), w);
            let ch = ch.clamp(500.min(h), h);
            Some((left + (w - cw) / 2, top + (h - ch) / 2, cw, ch))
        }
        _ => None,
    }
}

/// Computes non-overlapping tile rectangles `(x, y, width, height)` for 1–4 windows in a work area.
pub fn compute_tile_rects(
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    count: usize,
) -> Vec<(i32, i32, i32, i32)> {
    let w = right - left;
    let h = bottom - top;
    if count == 0 || w < 200 || h < 160 {
        return Vec::new();
    }
    let hw = w / 2;
    let hh = h / 2;
    match count {
        1 => compute_snap_rect(left, top, right, bottom, "snap-center")
            .into_iter()
            .collect(),
        2 => vec![(left, top, hw, h), (left + hw, top, w - hw, h)],
        3 => vec![
            (left, top, hw, h),
            (left + hw, top, w - hw, hh),
            (left + hw, top + hh, w - hw, h - hh),
        ],
        _ => vec![
            (left, top, hw, hh),
            (left + hw, top, w - hw, hh),
            (left, top + hh, hw, h - hh),
            (left + hw, top + hh, w - hw, h - hh),
        ],
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowListResult {
    pub windows: Vec<WindowRecord>,
    #[serde(default)]
    pub attention_exes: Vec<String>,
    pub supported: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowActionPayload {
    pub action: String,
    pub hwnd: Option<String>,
    pub hwnds: Option<Vec<String>>,
    pub target: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowActionResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closed: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

pub fn summarize_close_all_results(
    total: usize,
    results: &[WindowActionResult],
) -> WindowActionResult {
    let closed = results.iter().filter(|r| r.ok).count();
    let first_error = results
        .iter()
        .filter(|r| !r.ok)
        .find_map(|r| r.message.as_ref().filter(|m| !m.trim().is_empty()).cloned());
    let message = if closed == 0 {
        first_error.or_else(|| Some("没有可关闭的窗口".into()))
    } else if closed < total {
        first_error
    } else {
        None
    };
    WindowActionResult {
        ok: closed > 0,
        action: Some("close-all".into()),
        closed: Some(closed),
        total: Some(total),
        message,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningTargetsResult {
    pub targets: Vec<String>,
    pub resolved: HashMap<String, String>,
    pub supported: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub fn expand_env_vars(value: &str) -> String {
    if !value.contains('%') {
        return value.to_string();
    }
    let mut out = String::with_capacity(value.len());
    let bytes = value.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if let Some(rel_end) = value[i + 1..].find('%') {
                let var_name = &value[i + 1..i + 1 + rel_end];
                if !var_name.is_empty()
                    && var_name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'(' || b == b')' || b == b' ')
                {
                    if let Ok(val) = std::env::var(var_name) {
                        out.push_str(&val);
                        i += rel_end + 2;
                        continue;
                    }
                }
            }
        }
        let ch = value[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub fn extract_squirrel_process_start(args: &str) -> Option<String> {
    let lower = args.to_ascii_lowercase();
    let idx = lower.find("--processstart")?;
    let rest = args[idx + "--processstart".len()..].trim_start();
    let rest = rest.strip_prefix('=').unwrap_or(rest).trim_start();
    if rest.is_empty() {
        return None;
    }
    let token = if let Some(after) = rest.strip_prefix('"') {
        after.split('"').next().unwrap_or("")
    } else {
        rest.split_whitespace().next().unwrap_or("")
    }
    .trim();
    if token.is_empty() {
        return None;
    }
    let base = token.replace('/', "\\");
    let fname = base.rsplit('\\').next().unwrap_or(&base).trim();
    if fname.to_ascii_lowercase().ends_with(".exe") {
        Some(fname.to_ascii_lowercase())
    } else if !fname.contains('.') {
        Some(format!("{}.exe", fname.to_ascii_lowercase()))
    } else {
        None
    }
}

pub fn executable_key(value: &str) -> String {
    let expanded = expand_env_vars(value.trim());
    let trimmed = expanded.trim().trim_matches('"');
    let stripped = trimmed
        .strip_prefix("\\\\?\\")
        .unwrap_or(trimmed);
    if stripped.is_empty() {
        return String::new();
    }
    let norm = stripped.replace('/', "\\");
    let lower = norm.to_ascii_lowercase();
    if (lower.len() >= 3 && lower.as_bytes()[1] == b':' && lower.as_bytes()[2] == b'\\'
        || lower.starts_with("\\\\"))
        && lower.ends_with(".exe")
    {
        lower
    } else {
        String::new()
    }
}

pub fn is_valid_hwnd(value: &str) -> bool {
    let t = value.trim();
    !t.is_empty() && t.len() <= 20 && t != "0" && t.bytes().all(|b| b.is_ascii_digit())
}

pub fn is_noise_executable(exe_path: &str, class_name: &str, own_exe: &str) -> bool {
    let key = executable_key(exe_path);
    if key.is_empty() {
        return true;
    }
    if !own_exe.is_empty() && key == executable_key(own_exe) {
        return true;
    }
    let base = key.rsplit('\\').next().unwrap_or("");
    const NOISE: &[&str] = &[
        "searchhost.exe",
        "searchapp.exe",
        "shellexperiencehost.exe",
        "startmenuexperiencehost.exe",
        "textinputhost.exe",
        "lockapp.exe",
        "runtimebroker.exe",
        "systemsettingsbroker.exe",
        "widgets.exe",
        "widgetservice.exe",
        "applicationframehost.exe",
        "nvidia overlay.exe",
        "nvcontainer.exe",
    ];
    if NOISE.contains(&base) {
        return true;
    }
    if base == "explorer.exe" {
        return class_name != "CabinetWClass" && class_name != "ExploreWClass";
    }
    false
}

pub fn clean_title(raw: &str, max: usize) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max)
        .collect()
}

/// Extracts a safe unread message count (1..=999) from common chat/mail window titles such as
/// `(3) Discord`, `[12] 飞书`, `微信 (2)`, or `QQ（5）`, while ignoring years, versions & `(x64)`.
pub fn extract_unread_count_from_title(title: &str) -> u32 {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return 0;
    }
    let parse_bounded = |s: &str| -> u32 {
        let t = s.trim();
        if t.is_empty() || t.len() > 4 || !t.bytes().all(|b| b.is_ascii_digit()) {
            return 0;
        }
        let n = t.parse::<u32>().unwrap_or(0);
        if (1..=999).contains(&n) { n } else { 0 }
    };
    let strip_prefix_bullet = trimmed
        .trim_start_matches(['•', '·', '*', '●', ' ']);
    for (open, close) in [('(', ')'), ('[', ']'), ('（', '）'), ('【', '】')] {
        if let Some(rest) = strip_prefix_bullet.strip_prefix(open) {
            if let Some((num_part, after)) = rest.split_once(close) {
                if !after.trim().is_empty() {
                    let n = parse_bounded(num_part);
                    if n > 0 {
                        return n;
                    }
                }
            }
        }
        if let Some(before) = trimmed.strip_suffix(close) {
            if let Some((lead, num_part)) = before.rsplit_once(open) {
                if !lead.trim().is_empty() {
                    let n = parse_bounded(num_part);
                    if n > 0 {
                        return n;
                    }
                }
            }
        }
    }
    0
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn fallback_app_name(exe: &str, class_name: &str) -> String {
    let base = exe.replace('/', "\\");
    let file = base.rsplit('\\').next().unwrap_or(&base);
    if file.eq_ignore_ascii_case("explorer.exe")
        && (class_name == "CabinetWClass" || class_name == "ExploreWClass")
    {
        return "文件资源管理器".to_string();
    }
    Path::new(file)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| file.to_string())
}

fn exe_basename(key: &str) -> &str {
    key.rsplit('\\').next().unwrap_or(key)
}

fn is_generic_shared_exe(base: &str) -> bool {
    matches!(
        base,
        "explorer.exe"
            | "cmd.exe"
            | "powershell.exe"
            | "pwsh.exe"
            | "rundll32.exe"
            | "msiexec.exe"
            | "update.exe"
            | "javaw.exe"
            | "java.exe"
            | "python.exe"
            | "pythonw.exe"
            | "node.exe"
            | "conhost.exe"
            | "wscript.exe"
            | "cscript.exe"
            | "mshta.exe"
            | "applicationframehost.exe"
    )
}

pub fn app_install_dir_prefix_pub(exe_key: &str) -> Option<String> {
    app_install_dir_prefix(exe_key)
}

fn is_version_or_runtime_subdir(seg: &str) -> bool {
    let s = seg.trim().to_ascii_lowercase();
    if s.is_empty() {
        return false;
    }
    if matches!(
        s.as_str(),
        "versions"
            | "version"
            | "office6"
            | "bin"
            | "bin64"
            | "bin32"
            | "x64"
            | "x86"
            | "win64"
            | "win32"
            | "current"
            | "current_new"
            | "apps"
            | "application"
            | "main"
            | "program"
            | "release"
    ) {
        return true;
    }
    if let Some(rest) = s.strip_prefix("app-").or_else(|| s.strip_prefix('v')) {
        if rest.chars().next().is_some_and(|c| c.is_ascii_digit())
            && rest.contains('.')
            && rest
                .chars()
                .all(|c| c.is_ascii_digit() || c == '.' || c == '-' || c == '_')
        {
            return true;
        }
    }
    // Pure numeric version directory like `4.0.3.22`, `12.1.0.17827`, `9.9.18-32920`.
    s.chars().next().is_some_and(|c| c.is_ascii_digit())
        && s.contains('.')
        && s.chars()
            .all(|c| c.is_ascii_digit() || c == '.' || c == '-' || c == '_')
}

fn app_install_dir_prefix(exe_key: &str) -> Option<String> {
    let parts: Vec<&str> = exe_key.split('\\').filter(|s| !s.is_empty()).collect();
    if parts.len() < 4 || parts[0].len() != 2 || !parts[0].ends_with(':') {
        return None;
    }
    let mut dirs = parts[..parts.len() - 1].to_vec();
    // Strip up to 3 trailing version/runtime subdirectories (e.g. `Weixin\4.0.3.22`,
    // `WPS Office\12.1.0.17827\office6`, `QQNT\versions\9.9.18-32920`, `Discord\app-1.0.9167`)
    // while keeping at least the concrete `<Vendor>\<App>` or `Program Files\<App>` folder.
    for _ in 0..3 {
        if dirs.len() < 4 {
            break;
        }
        let Some(&last) = dirs.last() else {
            break;
        };
        if !is_version_or_runtime_subdir(last) {
            break;
        }
        let next_len = dirs.len() - 1;
        let second = dirs[1];
        if next_len == 2 {
            break;
        }
        if next_len == 3
            && (second == "windows" || second == "users" || second == "programdata")
        {
            break;
        }
        if second == "users" && next_len <= 5 && dirs.get(3).copied() == Some("appdata") {
            break;
        }
        dirs.pop();
    }
    if dirs.len() < 3 {
        return None;
    }
    let joined = format!("{}\\", dirs.join("\\"));
    let second = dirs[1];
    if dirs.len() == 2
        || (dirs.len() == 3
            && (second == "windows"
                || second == "program files"
                || second == "program files (x86)"
                || second == "programdata"))
    {
        // Only reject shallow system roots like C:\Windows\System32\, keep real C:\Program Files\<App>\
        if second == "windows" {
            return None;
        }
    }
    if dirs[1] == "users" && dirs.len() <= 4 {
        if let Some(sub) = dirs.get(3).copied() {
            if matches!(sub, "desktop" | "downloads" | "documents" | "appdata") {
                return None;
            }
        }
    }
    if dirs[1] == "users" && dirs.len() == 5 && dirs[3] == "appdata" {
        if matches!(dirs[4], "local" | "roaming" | "locallow") {
            return None;
        }
    }
    Some(joined)
}

/// Matches a running process executable against a pinned Dock target executable using:
/// 1) exact normalized path, 2) safe non-generic basename, or 3) same non-system app install directory.
pub fn exe_matches_target(candidate_exe: &str, target_exe: &str) -> bool {
    let cand = executable_key(candidate_exe);
    let targ = executable_key(target_exe);
    if cand.is_empty() || targ.is_empty() {
        return false;
    }
    if cand == targ {
        return true;
    }
    let cb = exe_basename(&cand);
    let tb = exe_basename(&targ);
    if !cb.is_empty() && cb == tb && cb.ends_with(".exe") && !is_generic_shared_exe(cb) {
        return true;
    }
    if let Some(prefix) = app_install_dir_prefix(&targ) {
        if cand.starts_with(&prefix) {
            return true;
        }
    }
    false
}

/// Scores a hidden (`!IsWindowVisible`) top-level window belonging to a running app to decide
/// whether it is the real tray-minimized main window (e.g. WeChat/QQ/NetEase Music after closing
/// with X) while strictly rejecting invisible helper/message/splash/login windows.
pub fn score_hidden_tray_window(
    class_name: &str,
    title: &str,
    width: i32,
    height: i32,
    has_frame_style: bool,
    is_app_window: bool,
) -> Option<i64> {
    if title.trim().is_empty() || width < 240 || height < 160 {
        return None;
    }
    let cls_low = class_name.to_ascii_lowercase();
    if matches!(
        cls_low.as_str(),
        "ime"
            | "msctfime ui"
            | "gdi+ hook window class"
            | "cicmarshalwndclass"
            | "olechannelwnd"
            | "progman"
            | "workerw"
            | "shell_traywnd"
            | "shell_secondarytraywnd"
            | "notifyiconoverflowwindow"
            | "tooltips_class32"
            | "combolbox"
    ) {
        return None;
    }
    // Never force-show hidden auxiliary/login/splash/toast/shadow/overlay windows (e.g. WeChatLoginWndForPC).
    for reject in [
        "loginwnd",
        "splash",
        "toast",
        "trayicon",
        "messageonly",
        "tooltip",
        "shadow",
        "ghost",
        "snapshot",
        "overlay",
        "popup",
    ] {
        if cls_low.contains(reject) {
            return None;
        }
    }
    let known_main_class = cls_low.contains("mainwnd")
        || cls_low.contains("txguifoundation")
        || cls_low.contains("orpheusbrowserhost")
        || cls_low.contains("qwindowicon")
        || cls_low.contains("chrome_widgetwin")
        || cls_low.contains("wechat")
        || cls_low.contains("weixin");
    if !has_frame_style && !is_app_window && !known_main_class {
        return None;
    }
    let mut score = (width as i64).saturating_mul(height as i64);
    if cls_low.contains("mainwnd") || cls_low.contains("txguifoundation") || cls_low.contains("orpheusbrowserhost") {
        score += 5_000_000;
    } else if known_main_class {
        score += 1_000_000;
    }
    if is_app_window {
        score += 500_000;
    }
    if has_frame_style {
        score += 200_000;
    }
    if cls_low.contains("login") || cls_low.contains("updater") || cls_low.contains("notify") {
        score -= 2_000_000;
    }
    Some(score)
}

/// Identifies WeChat desktop executables (`Weixin.exe` 4.x / `WeChat.exe` 3.x).
pub fn is_wechat_executable(exe_key: &str) -> bool {
    let norm = executable_key(exe_key);
    let base = exe_basename(&norm);
    matches!(base, "weixin.exe" | "wechat.exe" | "wechatapp.exe")
}

/// Returns true for Qt/WeChat tray-hosted windows where forcing Win32 `ShowWindow` from outside
/// leaves Qt's internal `QWidget::isVisible()` state false and freezes the repainted frame.
pub fn is_qt_or_wechat_tray_app(exe_key: &str, class_name: &str) -> bool {
    if is_wechat_executable(exe_key) {
        return true;
    }
    let cls = class_name.to_ascii_lowercase();
    cls.contains("qwindowicon")
        || cls.contains("mmui::")
        || cls.contains("wechatmainwnd")
        || cls.starts_with("qt5")
        || cls.starts_with("qt6")
}

/// Builds normalized candidate tooltip names used to locate an application's own system tray icon.
pub fn build_tray_match_candidates(exe_key: &str, hidden_title: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push_unique = |raw: &str| {
        let norm = raw.trim().to_ascii_lowercase();
        if !norm.is_empty() && !out.contains(&norm) {
            out.push(norm);
        }
    };
    let clean_hidden = hidden_title.trim();
    if !clean_hidden.is_empty() && clean_hidden.chars().count() <= 40 {
        push_unique(clean_hidden);
    }
    let norm_exe = executable_key(exe_key);
    let base = exe_basename(&norm_exe);
    let aliases: &[&str] = match base {
        "weixin.exe" | "wechat.exe" | "wechatapp.exe" => &["微信", "wechat", "weixin"],
        "qq.exe" | "qqsclauncher.exe" => &["qq"],
        "wxwork.exe" => &["企业微信", "wecom", "wxwork"],
        "dingtalk.exe" | "dingtalklauncher.exe" => &["钉钉", "dingtalk"],
        "feishu.exe" | "lark.exe" => &["飞书", "feishu", "lark"],
        "cloudmusic.exe" => &["网易云音乐", "cloudmusic"],
        "qqmusic.exe" => &["qq音乐", "qqmusic"],
        "kugou.exe" => &["酷狗音乐", "kugou"],
        "steam.exe" => &["steam"],
        "discord.exe" => &["discord"],
        "telegram.exe" => &["telegram"],
        "baidunetdisk.exe" => &["百度网盘"],
        "thunder.exe" | "thunderstart.exe" => &["迅雷", "thunder"],
        "heybox.exe" | "xiaoheihe.exe" => &["小黑盒", "heybox"],
        _ => &[],
    };
    for &alias in aliases {
        push_unique(alias);
    }
    if let Some(stem) = Path::new(base).file_stem().and_then(|s| s.to_str()) {
        let low = stem.to_ascii_lowercase();
        if low.len() >= 2
            && !matches!(
                low.as_str(),
                "launcher" | "start" | "update" | "updater" | "app" | "main" | "client" | "bin"
            )
        {
            push_unique(&low);
        }
    }
    out
}

/// Scores whether a system tray icon's accessible tooltip name belongs to one of `candidates`.
pub fn tray_button_matches_candidates(button_name: &str, candidates: &[String]) -> Option<i32> {
    let raw = button_name.trim().to_ascii_lowercase();
    if raw.is_empty() {
        return None;
    }
    let mut best: Option<i32> = None;
    for cand in candidates {
        if cand.is_empty() {
            continue;
        }
        let score = if raw == *cand {
            Some(100)
        } else if let Some(rest) = raw.strip_prefix(cand.as_str()) {
            let next = rest.chars().next();
            if matches!(
                next,
                Some(' ' | '(' | '（' | '-' | ':' | '：' | '[' | '【' | '\n' | '\r')
            ) {
                Some(85)
            } else {
                None
            }
        } else {
            None
        };
        if let Some(s) = score {
            if best.map(|b| s > b).unwrap_or(true) {
                best = Some(s);
            }
        }
    }
    best
}

/// Matches the Windows 11 / Windows 10 "Show hidden icons" chevron button in `Shell_TrayWnd`.
pub fn is_overflow_chevron_button(automation_id: &str, name: &str) -> bool {
    let aid = automation_id.trim().to_ascii_lowercase();
    if aid == "systemtrayicon" || aid == "chevron" || aid == "notificationchevron" {
        return true;
    }
    let low = name.trim().to_ascii_lowercase();
    low.contains("显示隐藏的图标")
        || low.contains("show hidden icons")
        || low.contains("notification chevron")
        || low.contains("隐藏图标")
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::sync::Mutex;
    use windows::core::{Interface, GUID, HSTRING, PCWSTR};
    use windows::Win32::Foundation::{
        BOOL, CloseHandle, E_ACCESSDENIED, HWND, LPARAM, POINT, RECT, WPARAM,
    };
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, InvalidateRect, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ,
    };
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Threading::{
        AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationInvokePattern, TreeScope_Descendants,
        UIA_ButtonControlTypeId, UIA_InvokePatternId,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, IsWindowEnabled, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE,
        KEYBDINPUT, KEYEVENTF_KEYUP, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT,
        VIRTUAL_KEY, VK_CONTROL, VK_ESCAPE, VK_LEFT, VK_LWIN, VK_MENU, VK_RIGHT, VK_RWIN,
        VK_SHIFT, VK_TAB,
    };
    use windows::Win32::UI::Shell::PropertiesSystem::PROPERTYKEY;
    use windows::Win32::UI::Shell::{IShellItem2, IShellLinkW, SHCreateItemFromParsingName, ShellLink};
    use windows::Win32::UI::WindowsAndMessaging::{
        AllowSetForegroundWindow, BringWindowToTop, EnumChildWindows, EnumWindows, FindWindowW,
        GetClassNameW, GetCursorPos, GetForegroundWindow, GetLastActivePopup, GetWindow,
        GetWindowLongW, GetWindowPlacement, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, PostMessageW, SetCursorPos,
        SetForegroundWindow, SetWindowPos, ShowWindowAsync, ASFW_ANY, GWL_EXSTYLE, GWL_STYLE,
        GW_OWNER, HWND_NOTOPMOST, HWND_TOPMOST, SC_CLOSE, SC_RESTORE, SWP_ASYNCWINDOWPOS,
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
        SW_MINIMIZE, SW_RESTORE, SW_SHOWNORMAL, WINDOWPLACEMENT, WM_ACTIVATEAPP, WM_CLOSE,
        WM_SYSCOMMAND, WS_CAPTION, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_MINIMIZEBOX, WS_SYSMENU, WS_THICKFRAME,
    };

    static APP_NAME_CACHE: std::sync::OnceLock<Mutex<HashMap<String, String>>> =
        std::sync::OnceLock::new();
    static LNK_CACHE: std::sync::OnceLock<
        Mutex<HashMap<String, (std::time::Instant, Option<(String, String, String)>)>>,
    > = std::sync::OnceLock::new();
    static LNK_APPID_CACHE: std::sync::OnceLock<
        Mutex<HashMap<String, (std::time::Instant, Option<String>)>>,
    > = std::sync::OnceLock::new();

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn query_process_path(pid: u32) -> String {
        if pid == 0 {
            return String::new();
        }
        unsafe {
            let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return String::new();
            };
            let mut buf = vec![0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if ok && len > 0 {
                String::from_utf16_lossy(&buf[..len as usize])
            } else {
                String::new()
            }
        }
    }

    fn is_cloaked(hwnd: HWND) -> bool {
        unsafe {
            let mut cloaked: u32 = 0;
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

    fn resolve_uwp_child_pid(hwnd: HWND, frame_pid: u32) -> u32 {
        struct Ctx {
            frame_pid: u32,
            child_pid: u32,
        }
        unsafe extern "system" fn cb(child: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut Ctx);
            let mut pid = 0u32;
            GetWindowThreadProcessId(child, Some(&mut pid));
            if pid != 0 && pid != ctx.frame_pid {
                ctx.child_pid = pid;
                return BOOL(0);
            }
            BOOL(1)
        }
        let mut ctx = Ctx {
            frame_pid,
            child_pid: 0,
        };
        unsafe {
            let _ = EnumChildWindows(hwnd, Some(cb), LPARAM(&mut ctx as *mut Ctx as isize));
        }
        if ctx.child_pid != 0 {
            ctx.child_pid
        } else {
            frame_pid
        }
    }

    fn read_file_description(exe: &str) -> Option<String> {
        let wide = to_wide(exe);
        unsafe {
            let size = GetFileVersionInfoSizeW(PCWSTR(wide.as_ptr()), None);
            if size == 0 {
                return None;
            }
            let mut data = vec![0u8; size as usize];
            if GetFileVersionInfoW(PCWSTR(wide.as_ptr()), 0, size, data.as_mut_ptr() as *mut _)
                .is_err()
            {
                return None;
            }
            let mut trans_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
            let mut trans_len = 0u32;
            let trans_query = to_wide("\\VarFileInfo\\Translation");
            let (lang, cp) = if VerQueryValueW(
                data.as_ptr() as *const _,
                PCWSTR(trans_query.as_ptr()),
                &mut trans_ptr,
                &mut trans_len,
            )
            .as_bool()
                && !trans_ptr.is_null()
                && trans_len >= 4
            {
                let pair = std::slice::from_raw_parts(trans_ptr as *const u16, 2);
                (pair[0], pair[1])
            } else {
                (0x0409u16, 0x04b0u16)
            };

            for field in ["FileDescription", "ProductName"] {
                let sub = to_wide(&format!("\\StringFileInfo\\{lang:04x}{cp:04x}\\{field}"));
                let mut val_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
                let mut val_len = 0u32;
                if VerQueryValueW(
                    data.as_ptr() as *const _,
                    PCWSTR(sub.as_ptr()),
                    &mut val_ptr,
                    &mut val_len,
                )
                .as_bool()
                    && !val_ptr.is_null()
                    && val_len > 1
                {
                    let slice = std::slice::from_raw_parts(
                        val_ptr as *const u16,
                        (val_len as usize).saturating_sub(1),
                    );
                    let text = clean_title(&String::from_utf16_lossy(slice), 60);
                    if !text.is_empty() {
                        return Some(text);
                    }
                }
            }
        }
        None
    }

    fn resolve_app_name(exe: &str, class_name: &str) -> String {
        let fallback = fallback_app_name(exe, class_name);
        if fallback == "文件资源管理器" {
            return fallback;
        }
        let cache = APP_NAME_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
        let key = exe.to_ascii_lowercase();
        if let Ok(guard) = cache.lock() {
            if let Some(name) = guard.get(&key) {
                return name.clone();
            }
        }
        let name = read_file_description(exe).unwrap_or(fallback);
        if let Ok(mut guard) = cache.lock() {
            if guard.len() > 512 {
                guard.clear();
            }
            guard.insert(key, name.clone());
        }
        name
    }

    pub fn query_process_exe_key_for_hwnd(hwnd_raw: usize) -> Option<String> {
        if hwnd_raw == 0 {
            return None;
        }
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        unsafe {
            if !IsWindow(hwnd).as_bool() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 {
                return None;
            }
            let raw_exe = query_process_path(pid);
            let k = executable_key(&raw_exe);
            if k.is_empty() { None } else { Some(k) }
        }
    }

    pub fn list_windows(own_pid: u32, own_exe: &str) -> WindowListResult {
        list_windows_with_attention(own_pid, own_exe, &HashSet::new(), &HashSet::new())
    }

    pub fn list_windows_with_attention(
        own_pid: u32,
        own_exe: &str,
        flashing_hwnds: &HashSet<usize>,
        flashing_exes: &HashSet<String>,
    ) -> WindowListResult {
        struct Ctx<'a> {
            own_pid: u32,
            own_exe: String,
            fg: HWND,
            assigned_frontmost: bool,
            seen: HashSet<isize>,
            flashing_hwnds: &'a HashSet<usize>,
            results: Vec<WindowRecord>,
        }

        unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut Ctx<'_>);
            if ctx.results.len() >= 120 {
                return BOOL(0);
            }
            if !IsWindowVisible(hwnd).as_bool() || !ctx.seen.insert(hwnd.0 as isize) {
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
            if !is_app {
                if let Ok(owner) = GetWindow(hwnd, GW_OWNER) {
                    if !owner.0.is_null() && IsWindowVisible(owner).as_bool() {
                        return BOOL(1);
                    }
                }
            }
            let title_len = GetWindowTextLengthW(hwnd);
            if title_len <= 0 || is_cloaked(hwnd) {
                return BOOL(1);
            }
            let mut cls_buf = [0u16; 256];
            let cls_len = GetClassNameW(hwnd, &mut cls_buf);
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len.max(0) as usize]);
            if matches!(
                cls.as_str(),
                "Progman"
                    | "WorkerW"
                    | "Shell_TrayWnd"
                    | "Shell_SecondaryTrayWnd"
                    | "Windows.UI.Core.CoreWindow"
            ) {
                return BOOL(1);
            }
            let mut title_buf = vec![0u16; (title_len as usize).min(512) + 2];
            let got = GetWindowTextW(hwnd, &mut title_buf);
            let title = clean_title(&String::from_utf16_lossy(&title_buf[..got.max(0) as usize]), 160);
            if title.is_empty() {
                return BOOL(1);
            }

            let raw_exe = query_process_path(pid);
            let base_raw = raw_exe.replace('/', "\\");
            let eff_pid = if base_raw
                .rsplit('\\')
                .next()
                .unwrap_or("")
                .eq_ignore_ascii_case("ApplicationFrameHost.exe")
            {
                resolve_uwp_child_pid(hwnd, pid)
            } else {
                pid
            };
            let exe = if eff_pid != pid {
                let child_exe = query_process_path(eff_pid);
                if child_exe.is_empty() { raw_exe } else { child_exe }
            } else {
                raw_exe
            };
            if is_noise_executable(&exe, &cls, &ctx.own_exe) {
                return BOOL(1);
            }
            let exe_key = executable_key(&exe);
            let app_name = resolve_app_name(&exe, &cls);
            let minimized = IsIconic(hwnd).as_bool();
            let active = hwnd == ctx.fg;
            let topmost_external = !minimized && !ctx.assigned_frontmost;
            if topmost_external {
                ctx.assigned_frontmost = true;
            }
            let unread_count = extract_unread_count_from_title(&title);
            let is_flashing = !active && ctx.flashing_hwnds.contains(&(hwnd.0 as usize));
            let attention = is_flashing || unread_count > 0;
            ctx.results.push(WindowRecord {
                hwnd: (hwnd.0 as usize).to_string(),
                pid: eff_pid,
                title,
                exe,
                exe_key,
                app_name,
                minimized,
                active,
                topmost_external,
                topmost: (ex & WS_EX_TOPMOST.0) != 0,
                attention,
                unread_count,
            });
            BOOL(1)
        }

        let fg = unsafe { GetForegroundWindow() };
        let fg_exe = query_process_exe_key_for_hwnd(fg.0 as usize).unwrap_or_default();
        let mut ctx = Ctx {
            own_pid,
            own_exe: own_exe.to_string(),
            fg,
            assigned_frontmost: false,
            seen: HashSet::new(),
            flashing_hwnds,
            results: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(Some(cb), LPARAM(&mut ctx as *mut Ctx<'_> as isize));
        }
        let attention_exes: Vec<String> = flashing_exes
            .iter()
            .filter(|k| *k != &fg_exe)
            .cloned()
            .collect();
        WindowListResult {
            windows: ctx.results,
            attention_exes,
            supported: true,
            error: None,
        }
    }

    fn parse_hwnd(raw: &str) -> Option<HWND> {
        if !is_valid_hwnd(raw) {
            return None;
        }
        let val = raw.trim().parse::<usize>().ok()?;
        let hwnd = HWND(val as *mut std::ffi::c_void);
        if unsafe { IsWindow(hwnd).as_bool() } {
            Some(hwnd)
        } else {
            None
        }
    }

    /// Non-blocking restoration sequence for tray-hidden main windows (e.g. WeChat / QQ / Qt).
    /// Avoids synchronous cross-process `ShowWindow` and `AttachThreadInput` deadlocks while
    /// sending `SW_RESTORE`, `WM_SYSCOMMAND(SC_RESTORE)`, `WM_ACTIVATEAPP`, `SWP_FRAMECHANGED`,
    /// and `InvalidateRect` so the target app's own UI loop wakes up and repaints cleanly.
    unsafe fn reveal_hwnd_async(hwnd: HWND) {
        let _ = AllowSetForegroundWindow(ASFW_ANY);
        let _ = ShowWindowAsync(hwnd, SW_SHOWNORMAL);
        let _ = ShowWindowAsync(hwnd, SW_RESTORE);
        let _ = PostMessageW(hwnd, WM_SYSCOMMAND, WPARAM(SC_RESTORE as usize), LPARAM(0));
        let _ = PostMessageW(hwnd, WM_ACTIVATEAPP, WPARAM(1), LPARAM(0));
        let _ = SetWindowPos(
            hwnd,
            HWND::default(),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_FRAMECHANGED | SWP_ASYNCWINDOWPOS,
        );
        let _ = InvalidateRect(hwnd, None, true);
        std::thread::sleep(std::time::Duration::from_millis(35));
        let _ = AllowSetForegroundWindow(ASFW_ANY);
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
    }

    unsafe fn focus_hwnd(hwnd: HWND) {
        let _ = AllowSetForegroundWindow(ASFW_ANY);
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindowAsync(hwnd, SW_RESTORE);
        }
        let fg = GetForegroundWindow();
        let cur_thread = GetCurrentThreadId();
        let fg_thread = if !fg.0.is_null() {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let target_thread = GetWindowThreadProcessId(hwnd, None);
        let attach_fg = fg_thread != 0
            && fg_thread != cur_thread
            && AttachThreadInput(cur_thread, fg_thread, true).as_bool();
        let attach_target = target_thread != 0
            && target_thread != cur_thread
            && AttachThreadInput(cur_thread, target_thread, true).as_bool();
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        if attach_target {
            let _ = AttachThreadInput(cur_thread, target_thread, false);
        }
        if attach_fg {
            let _ = AttachThreadInput(cur_thread, fg_thread, false);
        }
    }

    pub fn activate_window(raw: &str) -> WindowActionResult {
        let Some(hwnd) = parse_hwnd(raw) else {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("窗口已关闭".into()),
            };
        };
        unsafe {
            focus_hwnd(hwnd);
        }
        WindowActionResult {
            ok: true,
            action: Some("activated".into()),
            closed: None,
            total: None,
            message: None,
        }
    }

    /// Checks whether the target application already has a real, visible top-level window.
    fn find_visible_app_window(own_pid: u32, own_exe: &str, target_exe: &str) -> Option<HWND> {
        struct VisCtx {
            own_pid: u32,
            own_exe: String,
            target_exe: String,
            found: Option<(i64, HWND)>,
        }
        unsafe extern "system" fn vis_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut VisCtx);
            if !IsWindowVisible(hwnd).as_bool() || is_cloaked(hwnd) {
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
            let raw_exe = query_process_path(pid);
            if raw_exe.is_empty() || !exe_matches_target(&raw_exe, &ctx.target_exe) {
                return BOOL(1);
            }
            let mut cls_buf = [0u16; 256];
            let cls_len = GetClassNameW(hwnd, &mut cls_buf);
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len.max(0) as usize]);
            if is_noise_executable(&raw_exe, &cls, &ctx.own_exe) {
                return BOOL(1);
            }
            let cls_low = cls.to_ascii_lowercase();
            if cls_low.contains("trayicon")
                || cls_low.contains("shadow")
                || cls_low.contains("tooltip")
                || cls_low.contains("toast")
                || cls_low.contains("popup")
            {
                return BOOL(1);
            }
            let mut rect = RECT::default();
            let (w, h) = if GetWindowRect(hwnd, &mut rect).is_ok() {
                (rect.right - rect.left, rect.bottom - rect.top)
            } else {
                (0, 0)
            };
            let is_iconic = IsIconic(hwnd).as_bool();
            if !is_iconic && (w < 180 || h < 120) {
                return BOOL(1);
            }
            let area = (w.max(1) as i64).saturating_mul(h.max(1) as i64);
            if ctx.found.map(|(best, _)| area > best).unwrap_or(true) {
                ctx.found = Some((area, hwnd));
            }
            BOOL(1)
        }
        let mut ctx = VisCtx {
            own_pid,
            own_exe: own_exe.to_string(),
            target_exe: target_exe.to_string(),
            found: None,
        };
        unsafe {
            let _ = EnumWindows(Some(vis_cb), LPARAM(&mut ctx as *mut VisCtx as isize));
        }
        ctx.found.map(|(_, h)| h)
    }

    fn wait_for_visible_app_window(
        own_pid: u32,
        own_exe: &str,
        target_exe: &str,
        timeout_ms: u64,
    ) -> Option<HWND> {
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms);
        loop {
            if let Some(hwnd) = find_visible_app_window(own_pid, own_exe, target_exe) {
                unsafe {
                    if IsIconic(hwnd).as_bool() {
                        let _ = ShowWindowAsync(hwnd, SW_RESTORE);
                    }
                    let _ = AllowSetForegroundWindow(ASFW_ANY);
                    let _ = BringWindowToTop(hwnd);
                    let _ = SetForegroundWindow(hwnd);
                }
                return Some(hwnd);
            }
            if std::time::Instant::now() >= deadline {
                return None;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
    }

    fn click_screen_point_and_restore_cursor(cx: i32, cy: i32, restore: Option<POINT>) {
        let down = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: 0,
                    dwFlags: MOUSEEVENTF_LEFTDOWN,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let up = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: 0,
                    dwFlags: MOUSEEVENTF_LEFTUP,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        unsafe {
            let _ = SetCursorPos(cx, cy);
            std::thread::sleep(std::time::Duration::from_millis(12));
            let _ = SendInput(&[down], std::mem::size_of::<INPUT>() as i32);
            std::thread::sleep(std::time::Duration::from_millis(15));
            let _ = SendInput(&[up], std::mem::size_of::<INPUT>() as i32);
            std::thread::sleep(std::time::Duration::from_millis(20));
            if let Some(pt) = restore {
                let _ = SetCursorPos(pt.x, pt.y);
            }
        }
    }

    fn send_escape_key() {
        let inputs = [
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VK_ESCAPE,
                        wScan: 0,
                        dwFlags: Default::default(),
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            },
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VK_ESCAPE,
                        wScan: 0,
                        dwFlags: KEYEVENTF_KEYUP,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            },
        ];
        unsafe {
            let _ = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
    }

    /// Sends WeChat's official default global reveal hotkey (`Ctrl + Alt + W`) when WeChat is
    /// verified running in the background with no visible main window.
    fn try_wake_wechat_hotkey(own_pid: u32, own_exe: &str, target_exe: &str) -> Option<HWND> {
        unsafe {
            let shift_down = (GetAsyncKeyState(VK_SHIFT.0 as i32) as u16 & 0x8000) != 0;
            let win_down = ((GetAsyncKeyState(VK_LWIN.0 as i32) as u16 & 0x8000) != 0)
                || ((GetAsyncKeyState(VK_RWIN.0 as i32) as u16 & 0x8000) != 0);
            if shift_down || win_down {
                return None;
            }
            let key_w = VIRTUAL_KEY(0x57); // 'W'
            let make_key = |vk: VIRTUAL_KEY, up: bool| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        wScan: 0,
                        dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() },
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            };
            let inputs = [
                make_key(VK_CONTROL, false),
                make_key(VK_MENU, false),
                make_key(key_w, false),
                make_key(key_w, true),
                make_key(VK_MENU, true),
                make_key(VK_CONTROL, true),
            ];
            let _ = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
        wait_for_visible_app_window(own_pid, own_exe, target_exe, 300)
    }

    fn find_window_by_class(class_name: &str) -> Option<HWND> {
        let wide = to_wide(class_name);
        unsafe {
            let hwnd = FindWindowW(PCWSTR(wide.as_ptr()), PCWSTR::null()).ok()?;
            if hwnd.0.is_null() {
                None
            } else {
                Some(hwnd)
            }
        }
    }

    /// Scans a taskbar or overflow container via UI Automation for a matching tray icon button
    /// (never pinned taskbar app buttons) and optionally returns the overflow chevron position.
    fn scan_tray_container_uia(
        automation: &IUIAutomation,
        container_hwnd: HWND,
        candidates: &[String],
        inside_main_taskbar: bool,
    ) -> (Option<(i32, i32, bool)>, Option<(i32, i32)>) {
        let mut best_match: Option<(i32, i32, i32, bool)> = None;
        let mut chevron: Option<(i32, i32)> = None;
        unsafe {
            let mut tray_rect = RECT::default();
            let has_tray_rect = GetWindowRect(container_hwnd, &mut tray_rect).is_ok();
            let tray_w = tray_rect.right - tray_rect.left;
            let tray_h = tray_rect.bottom - tray_rect.top;
            let Ok(root) = automation.ElementFromHandle(container_hwnd) else {
                return (None, None);
            };
            let Ok(cond) = automation.CreateTrueCondition() else {
                return (None, None);
            };
            let Ok(arr) = root.FindAll(TreeScope_Descendants, &cond) else {
                return (None, None);
            };
            let len = arr.Length().unwrap_or(0).min(400);
            for i in 0..len {
                let Ok(el) = arr.GetElement(i) else {
                    continue;
                };
                if el.CurrentControlType().ok() != Some(UIA_ButtonControlTypeId) {
                    continue;
                }
                let Ok(rect) = el.CurrentBoundingRectangle() else {
                    continue;
                };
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

                if inside_main_taskbar && chevron.is_none() && is_overflow_chevron_button(&auto_id, &name) {
                    chevron = Some((cx, cy));
                    continue;
                }

                let aid_low = auto_id.trim().to_ascii_lowercase();
                if inside_main_taskbar {
                    if aid_low.starts_with("appid:")
                        || matches!(
                            aid_low.as_str(),
                            "startbutton"
                                | "searchbutton"
                                | "taskviewbutton"
                                | "widgetsbutton"
                                | "showdesktop"
                                | "systemtrayicon"
                        )
                    {
                        continue;
                    }
                    let explicit_tray_id = aid_low == "notifyitemicon"
                        || aid_low.contains("notify")
                        || aid_low.contains("tray");
                    if !explicit_tray_id && has_tray_rect {
                        let horizontal = tray_w >= tray_h;
                        if horizontal && cx < tray_rect.left + tray_w / 2 {
                            continue;
                        }
                        if !horizontal && cy < tray_rect.top + tray_h / 2 {
                            continue;
                        }
                    }
                }

                if let Some(mut score) = tray_button_matches_candidates(&name, candidates) {
                    if aid_low == "notifyitemicon" {
                        score += 50;
                    }
                    let can_invoke = el
                        .GetCurrentPattern(UIA_InvokePatternId)
                        .ok()
                        .and_then(|u| u.cast::<IUIAutomationInvokePattern>().ok())
                        .is_some();
                    if best_match.map(|(bs, _, _, _)| score > bs).unwrap_or(true) {
                        best_match = Some((score, cx, cy, can_invoke));
                    }
                }
            }
            if let Some((_, cx, cy, can_invoke)) = best_match {
                let mut did_invoke = false;
                if can_invoke {
                    for i in 0..len {
                        let Ok(el) = arr.GetElement(i) else { continue };
                        let Ok(rect) = el.CurrentBoundingRectangle() else { continue };
                        let rcx = rect.left + (rect.right - rect.left) / 2;
                        let rcy = rect.top + (rect.bottom - rect.top) / 2;
                        if rcx == cx && rcy == cy {
                            if let Ok(unk) = el.GetCurrentPattern(UIA_InvokePatternId) {
                                if let Ok(inv) = unk.cast::<IUIAutomationInvokePattern>() {
                                    did_invoke = inv.Invoke().is_ok();
                                }
                            }
                            break;
                        }
                    }
                }
                return (Some((cx, cy, did_invoke)), chevron);
            }
        }
        (None, chevron)
    }

    /// Tries waking a tray-hidden app via its real visible tray icon in `Shell_TrayWnd` (zero flicker),
    /// returning `(woke_hwnd, chevron_pos_for_overflow_fallback)`.
    fn try_wake_visible_tray_uia(
        own_pid: u32,
        own_exe: &str,
        target_exe: &str,
        candidates: &[String],
    ) -> (Option<HWND>, Option<(i32, i32)>) {
        if candidates.is_empty() {
            return (None, None);
        }
        let Some(tray_hwnd) = find_window_by_class("Shell_TrayWnd") else {
            return (None, None);
        };
        unsafe {
            let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let res = (|| -> (Option<HWND>, Option<(i32, i32)>) {
                let automation: windows::core::Result<IUIAutomation> =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER);
                let Ok(automation) = automation else {
                    return (None, None);
                };
                let (matched, chevron) =
                    scan_tray_container_uia(&automation, tray_hwnd, candidates, true);
                if let Some((cx, cy, invoked)) = matched {
                    if invoked {
                        if let Some(woke) =
                            wait_for_visible_app_window(own_pid, own_exe, target_exe, 150)
                        {
                            return (Some(woke), chevron);
                        }
                    }
                    let mut orig = POINT::default();
                    let saved = GetCursorPos(&mut orig).is_ok().then_some(orig);
                    click_screen_point_and_restore_cursor(cx, cy, saved);
                    if let Some(woke) =
                        wait_for_visible_app_window(own_pid, own_exe, target_exe, 280)
                    {
                        return (Some(woke), chevron);
                    }
                }
                (None, chevron)
            })();
            if com_ok {
                CoUninitialize();
            }
            res
        }
    }

    /// Opens the Windows 11/10 hidden-icon overflow flyout, clicks the matching app tray icon,
    /// restores the cursor immediately, and verifies the target app's main window became visible.
    fn try_wake_overflow_tray_uia(
        own_pid: u32,
        own_exe: &str,
        target_exe: &str,
        candidates: &[String],
        chevron_pos: Option<(i32, i32)>,
    ) -> Option<HWND> {
        let (chev_x, chev_y) = chevron_pos?;
        if candidates.is_empty() {
            return None;
        }
        unsafe {
            let mut orig = POINT::default();
            let saved = GetCursorPos(&mut orig).is_ok().then_some(orig);
            click_screen_point_and_restore_cursor(chev_x, chev_y, None);
            std::thread::sleep(std::time::Duration::from_millis(110));

            let overflow_hwnd = find_window_by_class("TopLevelWindowForOverflowXamlIsland")
                .or_else(|| find_window_by_class("NotifyIconOverflowWindow"));
            let Some(ov_hwnd) = overflow_hwnd else {
                if let Some(pt) = saved {
                    let _ = SetCursorPos(pt.x, pt.y);
                }
                return None;
            };

            let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let matched = (|| -> Option<(i32, i32, bool)> {
                let automation: IUIAutomation =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
                let (m, _) = scan_tray_container_uia(&automation, ov_hwnd, candidates, false);
                m
            })();
            if com_ok {
                CoUninitialize();
            }

            if let Some((cx, cy, invoked)) = matched {
                if invoked {
                    if let Some(pt) = saved {
                        let _ = SetCursorPos(pt.x, pt.y);
                    }
                    if let Some(woke) =
                        wait_for_visible_app_window(own_pid, own_exe, target_exe, 160)
                    {
                        return Some(woke);
                    }
                }
                click_screen_point_and_restore_cursor(cx, cy, saved);
                if let Some(woke) = wait_for_visible_app_window(own_pid, own_exe, target_exe, 320) {
                    return Some(woke);
                }
                send_escape_key();
                None
            } else {
                send_escape_key();
                if let Some(pt) = saved {
                    let _ = SetCursorPos(pt.x, pt.y);
                }
                None
            }
        }
    }

    /// Finds and restores a tray-hidden main window for an already-running desktop application
    /// (e.g. WeChat 4.x Qt / WeChat 3.x / QQ / NetEase Music minimized to system tray via X).
    /// Prefers the application's own native wake paths (UIA tray icon click, WeChat Ctrl+Alt+W,
    /// overflow tray click) and NEVER force-shows Qt/WeChat HWNDs with raw `ShowWindow` (which
    /// leaves Qt's internal state hidden and freezes the old frame).
    pub fn reveal_hidden_app_window(own_pid: u32, own_exe: &str, raw_target: &str) -> WindowActionResult {
        let trimmed = raw_target.trim();
        if trimmed.is_empty() {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: None,
            };
        }
        let target_exe = if trimmed.to_ascii_lowercase().ends_with(".lnk") {
            resolve_lnk_details(trimmed)
                .map(|(t, args, _)| {
                    let k = executable_key(&t);
                    if k.ends_with("\\update.exe") {
                        if let Some(sq) = extract_squirrel_process_start(&args) {
                            let parent = k.rsplit_once('\\').map(|(d, _)| d).unwrap_or("");
                            if !parent.is_empty() {
                                return format!("{parent}\\{sq}");
                            }
                        }
                    }
                    k
                })
                .unwrap_or_default()
        } else {
            executable_key(trimmed)
        };
        if target_exe.is_empty() || !target_exe.ends_with(".exe") {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: None,
            };
        }

        // If the app already has a real visible window, simply focus it.
        if let Some(vis_hwnd) = find_visible_app_window(own_pid, own_exe, &target_exe) {
            unsafe {
                focus_hwnd(vis_hwnd);
            }
            return WindowActionResult {
                ok: true,
                action: Some("activated".into()),
                closed: None,
                total: None,
                message: None,
            };
        }

        struct Ctx {
            own_pid: u32,
            own_exe: String,
            target_exe: String,
            best: Option<(i64, HWND, String, String)>,
        }

        unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut Ctx);
            if IsWindowVisible(hwnd).as_bool() || !IsWindowEnabled(hwnd).as_bool() {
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
            if !is_app {
                if let Ok(owner) = GetWindow(hwnd, GW_OWNER) {
                    if !owner.0.is_null() && IsWindowVisible(owner).as_bool() {
                        return BOOL(1);
                    }
                }
            }
            let raw_exe = query_process_path(pid);
            if raw_exe.is_empty() || !exe_matches_target(&raw_exe, &ctx.target_exe) {
                return BOOL(1);
            }
            let mut cls_buf = [0u16; 256];
            let cls_len = GetClassNameW(hwnd, &mut cls_buf);
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len.max(0) as usize]);
            if is_noise_executable(&raw_exe, &cls, &ctx.own_exe) {
                return BOOL(1);
            }
            let title_len = GetWindowTextLengthW(hwnd);
            if title_len <= 0 {
                return BOOL(1);
            }
            let mut title_buf = vec![0u16; (title_len as usize).min(256) + 2];
            let got = GetWindowTextW(hwnd, &mut title_buf);
            let title = clean_title(&String::from_utf16_lossy(&title_buf[..got.max(0) as usize]), 120);
            if title.is_empty() {
                return BOOL(1);
            }

            let mut cur_rect = RECT::default();
            let (cw, ch) = if GetWindowRect(hwnd, &mut cur_rect).is_ok() {
                (cur_rect.right - cur_rect.left, cur_rect.bottom - cur_rect.top)
            } else {
                (0, 0)
            };
            let mut wp = WINDOWPLACEMENT {
                length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                ..Default::default()
            };
            let (nw, nh) = if GetWindowPlacement(hwnd, &mut wp).is_ok() {
                let nr = wp.rcNormalPosition;
                (nr.right - nr.left, nr.bottom - nr.top)
            } else {
                (0, 0)
            };
            let eff_w = cw.max(nw);
            let eff_h = ch.max(nh);
            let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
            let has_frame_style =
                (style & (WS_CAPTION.0 | WS_THICKFRAME.0 | WS_MINIMIZEBOX.0 | WS_SYSMENU.0)) != 0;

            if let Some(score) = score_hidden_tray_window(&cls, &title, eff_w, eff_h, has_frame_style, is_app) {
                if ctx.best.as_ref().map(|(best_score, _, _, _)| score > *best_score).unwrap_or(true) {
                    ctx.best = Some((score, hwnd, cls, title));
                }
            }
            BOOL(1)
        }

        let mut ctx = Ctx {
            own_pid,
            own_exe: own_exe.to_string(),
            target_exe: target_exe.clone(),
            best: None,
        };
        unsafe {
            let _ = EnumWindows(Some(cb), LPARAM(&mut ctx as *mut Ctx as isize));
        }

        let running_match = ctx.best.is_some()
            || running_process_paths()
                .iter()
                .any(|p| exe_matches_target(p, &target_exe));
        if !running_match {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: None,
            };
        }

        let hidden_title = ctx.best.as_ref().map(|(_, _, _, t)| t.as_str()).unwrap_or("");
        let hidden_cls = ctx.best.as_ref().map(|(_, _, c, _)| c.as_str()).unwrap_or("");
        let candidates = build_tray_match_candidates(&target_exe, hidden_title);

        // Path 1: Click the app's own visible notification area icon via UIA (zero flicker).
        let (woke_visible, chevron_pos) =
            try_wake_visible_tray_uia(own_pid, own_exe, &target_exe, &candidates);
        if woke_visible.is_some() {
            return WindowActionResult {
                ok: true,
                action: Some("revealed".into()),
                closed: None,
                total: None,
                message: None,
            };
        }

        // Path 2: For WeChat (3.x & 4.x Qt), send its official global hotkey Ctrl+Alt+W (zero flicker,
        // works even when the WeChat icon is tucked inside the Win11 overflow tray).
        if is_wechat_executable(&target_exe)
            && try_wake_wechat_hotkey(own_pid, own_exe, &target_exe).is_some()
        {
            return WindowActionResult {
                ok: true,
                action: Some("revealed".into()),
                closed: None,
                total: None,
                message: None,
            };
        }

        // Path 3: Expand the Windows 11/10 overflow tray chevron and click the matching app icon.
        if try_wake_overflow_tray_uia(own_pid, own_exe, &target_exe, &candidates, chevron_pos)
            .is_some()
        {
            return WindowActionResult {
                ok: true,
                action: Some("revealed".into()),
                closed: None,
                total: None,
                message: None,
            };
        }

        // Path 4: Classic Win32 async reveal ONLY for non-Qt / non-WeChat apps.
        // Never force-show Qt/WeChat HWNDs with ShowWindow because Qt ignores input while hidden.
        if let Some((_, best_hwnd, _, _)) = ctx.best {
            if !is_qt_or_wechat_tray_app(&target_exe, hidden_cls) {
                unsafe {
                    reveal_hwnd_async(best_hwnd);
                }
                return WindowActionResult {
                    ok: true,
                    action: Some("revealed".into()),
                    closed: None,
                    total: None,
                    message: None,
                };
            }
        }

        if is_wechat_executable(&target_exe) {
            return WindowActionResult {
                ok: true,
                action: Some("tray_hint".into()),
                closed: None,
                total: None,
                message: Some("微信已在后台托盘运行，请点击右下角托盘图标打开（或检查快捷键 Ctrl+Alt+W）".into()),
            };
        }

        WindowActionResult {
            ok: false,
            action: None,
            closed: None,
            total: None,
            message: None,
        }
    }

    pub fn minimize_window(raw: &str) -> WindowActionResult {
        let Some(hwnd) = parse_hwnd(raw) else {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("窗口已关闭".into()),
            };
        };
        unsafe {
            let _ = ShowWindowAsync(hwnd, SW_MINIMIZE);
        }
        WindowActionResult {
            ok: true,
            action: Some("minimized".into()),
            closed: None,
            total: None,
            message: None,
        }
    }

    pub fn close_window(raw: &str) -> WindowActionResult {
        let Some(hwnd) = parse_hwnd(raw) else {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("窗口已关闭".into()),
            };
        };
        // Match Windows Taskbar's native Close behavior first (`WM_SYSCOMMAND` + `SC_CLOSE`),
        // which UWP (`ApplicationFrameHost`), WinUI 3, Qt, and Electron windows handle reliably.
        let sys_res = unsafe {
            PostMessageW(hwnd, WM_SYSCOMMAND, WPARAM(SC_CLOSE as usize), LPARAM(0))
        };
        if let Err(err) = sys_res {
            if err.code() == E_ACCESSDENIED {
                return WindowActionResult {
                    ok: false,
                    action: Some("access_denied".into()),
                    closed: None,
                    total: None,
                    message: Some(
                        "该程序以管理员权限运行，受 Windows 安全限制无法直接关闭，请在系统任务栏关闭"
                            .into(),
                    ),
                };
            }
            if let Err(close_err) = unsafe { PostMessageW(hwnd, WM_CLOSE, WPARAM(0), LPARAM(0)) } {
                let msg = if close_err.code() == E_ACCESSDENIED {
                    "该程序以管理员权限运行，受 Windows 安全限制无法直接关闭，请在系统任务栏关闭"
                } else {
                    "发送关闭请求失败，请重试"
                };
                return WindowActionResult {
                    ok: false,
                    action: None,
                    closed: None,
                    total: None,
                    message: Some(msg.into()),
                };
            }
        }

        // Poll briefly (up to 120ms in 30ms steps) to see whether the window closed, hid to tray,
        // popped up a modal "Save changes?" dialog, or ignored SC_CLOSE (needs WM_CLOSE fallback).
        for _ in 0..4 {
            std::thread::sleep(std::time::Duration::from_millis(30));
            let alive = unsafe { IsWindow(hwnd).as_bool() };
            if !alive || !unsafe { IsWindowVisible(hwnd).as_bool() } {
                return WindowActionResult {
                    ok: true,
                    action: Some("closed".into()),
                    closed: None,
                    total: None,
                    message: None,
                };
            }
            let popup = unsafe { GetLastActivePopup(hwnd) };
            let enabled = unsafe { IsWindowEnabled(hwnd).as_bool() };
            if (!popup.0.is_null() && popup != hwnd) || !enabled {
                unsafe {
                    focus_hwnd(if !popup.0.is_null() && popup != hwnd {
                        popup
                    } else {
                        hwnd
                    });
                }
                return WindowActionResult {
                    ok: true,
                    action: Some("closed".into()),
                    closed: None,
                    total: None,
                    message: None,
                };
            }
        }

        // Window is still alive, visible, and enabled without a modal popup — send WM_CLOSE fallback
        // for borderless/custom-chrome apps that do not handle WM_SYSCOMMAND(SC_CLOSE).
        let _ = unsafe { PostMessageW(hwnd, WM_CLOSE, WPARAM(0), LPARAM(0)) };
        WindowActionResult {
            ok: true,
            action: Some("closed".into()),
            closed: None,
            total: None,
            message: None,
        }
    }

    pub fn snap_window(raw: &str, mode: &str) -> WindowActionResult {
        let Some(hwnd) = parse_hwnd(raw) else {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("窗口已关闭".into()),
            };
        };
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let hmon = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
        if !unsafe { GetMonitorInfoW(hmon, &mut mi).as_bool() } {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("无法读取当前屏幕工作区".into()),
            };
        }
        let rc = mi.rcWork;
        let Some((x, y, w, h)) = compute_snap_rect(rc.left, rc.top, rc.right, rc.bottom, mode) else {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("不支持的分屏模式".into()),
            };
        };
        let mut wp = WINDOWPLACEMENT {
            length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
            ..Default::default()
        };
        let is_max = unsafe { GetWindowPlacement(hwnd, &mut wp).is_ok() } && wp.showCmd == 3;
        if unsafe { IsIconic(hwnd).as_bool() } || is_max {
            unsafe {
                let _ = ShowWindowAsync(hwnd, SW_RESTORE);
            }
            std::thread::sleep(std::time::Duration::from_millis(28));
        }
        let res = unsafe {
            SetWindowPos(
                hwnd,
                HWND::default(),
                x,
                y,
                w,
                h,
                SWP_NOZORDER | SWP_SHOWWINDOW | SWP_FRAMECHANGED | SWP_ASYNCWINDOWPOS,
            )
        };
        if res.is_err() {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("该窗口以管理员权限运行或不支持调整位置".into()),
            };
        }
        unsafe {
            focus_hwnd(hwnd);
        }
        WindowActionResult {
            ok: true,
            action: Some(mode.to_string()),
            closed: None,
            total: None,
            message: None,
        }
    }

    pub fn toggle_window_topmost(raw: &str) -> WindowActionResult {
        let Some(hwnd) = parse_hwnd(raw) else {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("窗口已关闭".into()),
            };
        };
        let ex = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 };
        let currently_topmost = (ex & WS_EX_TOPMOST.0) != 0;
        let insert_after = if currently_topmost {
            HWND_NOTOPMOST
        } else {
            HWND_TOPMOST
        };
        let res = unsafe {
            SetWindowPos(
                hwnd,
                insert_after,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
        };
        if res.is_err() {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("该窗口以管理员权限运行，无法切换置顶".into()),
            };
        }
        WindowActionResult {
            ok: true,
            action: Some(if currently_topmost { "unpinned" } else { "pinned" }.into()),
            closed: None,
            total: None,
            message: None,
        }
    }

    pub fn tile_windows(raw_hwnds: &[String]) -> WindowActionResult {
        let valid: Vec<HWND> = raw_hwnds
            .iter()
            .filter_map(|raw| parse_hwnd(raw))
            .take(4)
            .collect();
        if valid.len() < 2 {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: Some(valid.len()),
                message: Some("需要至少 2 个有效窗口才能并排平铺".into()),
            };
        }
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let hmon = unsafe { MonitorFromWindow(valid[0], MONITOR_DEFAULTTONEAREST) };
        if !unsafe { GetMonitorInfoW(hmon, &mut mi).as_bool() } {
            return WindowActionResult {
                ok: false,
                action: None,
                closed: None,
                total: None,
                message: Some("无法读取当前屏幕工作区".into()),
            };
        }
        let rc = mi.rcWork;
        let rects = compute_tile_rects(rc.left, rc.top, rc.right, rc.bottom, valid.len());
        let mut tiled = 0usize;
        for (hwnd, (x, y, w, h)) in valid.iter().copied().zip(rects.into_iter()) {
            let mut wp = WINDOWPLACEMENT {
                length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                ..Default::default()
            };
            let is_max = unsafe { GetWindowPlacement(hwnd, &mut wp).is_ok() } && wp.showCmd == 3;
            if unsafe { IsIconic(hwnd).as_bool() } || is_max {
                unsafe {
                    let _ = ShowWindowAsync(hwnd, SW_RESTORE);
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            if unsafe {
                SetWindowPos(
                    hwnd,
                    HWND::default(),
                    x,
                    y,
                    w,
                    h,
                    SWP_NOZORDER | SWP_SHOWWINDOW | SWP_FRAMECHANGED | SWP_ASYNCWINDOWPOS,
                )
            }
            .is_ok()
            {
                tiled += 1;
            }
        }
        if let Some(&first) = valid.first() {
            unsafe {
                focus_hwnd(first);
            }
        }
        WindowActionResult {
            ok: tiled > 0,
            action: Some("tiled".into()),
            closed: Some(tiled),
            total: Some(valid.len()),
            message: if tiled > 0 {
                None
            } else {
                Some("窗口受权限保护，无法调整平铺位置".into())
            },
        }
    }

    pub fn minimize_other_windows(
        own_pid: u32,
        own_exe: &str,
        keep_exe_key: &str,
        keep_hwnd: Option<&str>,
    ) -> WindowActionResult {
        let keep_key = keep_exe_key.trim().to_ascii_lowercase();
        let keep_hw = keep_hwnd.unwrap_or("").trim();
        let listed = list_windows(own_pid, own_exe);
        let mut count = 0usize;
        for w in listed.windows {
            if w.minimized {
                continue;
            }
            if !keep_hw.is_empty() && w.hwnd == keep_hw {
                continue;
            }
            if !keep_key.is_empty() && w.exe_key.eq_ignore_ascii_case(&keep_key) {
                continue;
            }
            if let Some(hwnd) = parse_hwnd(&w.hwnd) {
                unsafe {
                    let _ = ShowWindowAsync(hwnd, SW_MINIMIZE);
                }
                count += 1;
            }
        }
        WindowActionResult {
            ok: true,
            action: Some("minimized-others".into()),
            closed: Some(count),
            total: None,
            message: None,
        }
    }

    /// Triggers the native Windows Start button right-click menu (`Win + X`) via standard `SendInput`.
    pub fn open_winx_menu() -> bool {
        let make_key = |vk: VIRTUAL_KEY, up: bool| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        windows::Win32::UI::Input::KeyboardAndMouse::KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let inputs = [
            make_key(VK_LWIN, false),
            make_key(VIRTUAL_KEY(0x58), false), // 'X'
            make_key(VIRTUAL_KEY(0x58), true),
            make_key(VK_LWIN, true),
        ];
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) > 0 }
    }

    /// Triggers Windows Task View / Virtual Desktop overview (`Win + Tab`).
    pub fn open_task_view() -> bool {
        let make_key = |vk: VIRTUAL_KEY, up: bool| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        windows::Win32::UI::Input::KeyboardAndMouse::KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let inputs = [
            make_key(VK_LWIN, false),
            make_key(VK_TAB, false),
            make_key(VK_TAB, true),
            make_key(VK_LWIN, true),
        ];
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) > 0 }
    }

    /// Switches to the previous (`direction < 0`) or next (`direction > 0`) Windows Virtual Desktop
    /// via standard `Ctrl + Win + Left/Right`.
    pub fn switch_virtual_desktop(direction: i32) -> bool {
        let arrow = if direction < 0 { VK_LEFT } else { VK_RIGHT };
        let make_key = |vk: VIRTUAL_KEY, up: bool| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        windows::Win32::UI::Input::KeyboardAndMouse::KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let inputs = [
            make_key(VK_CONTROL, false),
            make_key(VK_LWIN, false),
            make_key(arrow, false),
            make_key(arrow, true),
            make_key(VK_LWIN, true),
            make_key(VK_CONTROL, true),
        ];
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) > 0 }
    }

    pub fn resolve_lnk_app_id(lnk_path: &str) -> Option<String> {
        const PKEY_APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY {
            fmtid: GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3),
            pid: 5,
        };

        let cache = LNK_APPID_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
        let key = lnk_path.trim().to_ascii_lowercase();
        if let Ok(guard) = cache.lock() {
            if let Some((at, val)) = guard.get(&key) {
                if at.elapsed() < std::time::Duration::from_secs(300) {
                    return val.clone();
                }
            }
        }
        let resolved = unsafe {
            let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let res = (|| -> Option<String> {
                let wide = HSTRING::from(lnk_path);
                let item: IShellItem2 = SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None).ok()?;
                let pw = item.GetString(&PKEY_APP_USER_MODEL_ID).ok()?;
                let s = pw.to_string().ok();
                CoTaskMemFree(Some(pw.0 as *const _));
                s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
            })();
            if com_ok {
                CoUninitialize();
            }
            res
        };
        if let Ok(mut guard) = cache.lock() {
            if guard.len() >= 512 {
                guard.clear();
            }
            guard.insert(key, (std::time::Instant::now(), resolved.clone()));
        }
        resolved
    }

    pub fn resolve_lnk_details(lnk_path: &str) -> Option<(String, String, String)> {
        let cache = LNK_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
        let key = lnk_path.trim().to_ascii_lowercase();
        if let Ok(guard) = cache.lock() {
            if let Some((at, val)) = guard.get(&key) {
                if at.elapsed() < std::time::Duration::from_secs(300) {
                    return val.clone();
                }
            }
        }
        let resolved = unsafe {
            let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let res = (|| -> Option<(String, String, String)> {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
                let persist: IPersistFile = link.cast().ok()?;
                let wide = HSTRING::from(lnk_path);
                persist.Load(PCWSTR(wide.as_ptr()), STGM_READ).ok()?;
                let mut target_buf = [0u16; 1024];
                let mut fd = std::mem::zeroed();
                // Flag 0 resolves full expanded long path (not raw short/unexpanded env paths).
                let mut raw_target = if link.GetPath(&mut target_buf, &mut fd, 0).is_ok() {
                    let t_len = target_buf.iter().position(|&c| c == 0).unwrap_or(target_buf.len());
                    String::from_utf16_lossy(&target_buf[..t_len]).trim().to_string()
                } else {
                    String::new()
                };
                // Fallback for MSI advertised shortcuts / modern shell links where GetPath returns empty.
                if raw_target.is_empty() {
                    const PKEY_LINK_TARGET_PARSING_PATH: PROPERTYKEY = PROPERTYKEY {
                        fmtid: GUID::from_u128(0xB9B4B3FC_2B51_4A42_B5D8_324146AFCF25),
                        pid: 2,
                    };
                    let item: windows::core::Result<IShellItem2> =
                        SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None);
                    if let Ok(item) = item {
                        if let Ok(pw) = item.GetString(&PKEY_LINK_TARGET_PARSING_PATH) {
                            let s = pw.to_string().unwrap_or_default();
                            CoTaskMemFree(Some(pw.0 as *const _));
                            raw_target = s.trim().to_string();
                        }
                    }
                }
                let expanded_target = expand_env_vars(&raw_target);
                let target = std::fs::canonicalize(&expanded_target)
                    .map(|p| {
                        let s = p.to_string_lossy().to_string();
                        s.strip_prefix("\\\\?\\").unwrap_or(&s).to_string()
                    })
                    .unwrap_or(expanded_target);

                let mut args_buf = [0u16; 1024];
                let _ = link.GetArguments(&mut args_buf);
                let a_len = args_buf.iter().position(|&c| c == 0).unwrap_or(args_buf.len());
                let args = String::from_utf16_lossy(&args_buf[..a_len]).trim().to_string();

                let mut wd_buf = [0u16; 1024];
                let _ = link.GetWorkingDirectory(&mut wd_buf);
                let w_len = wd_buf.iter().position(|&c| c == 0).unwrap_or(wd_buf.len());
                let wd = String::from_utf16_lossy(&wd_buf[..w_len]).trim().to_string();
                Some((target, args, wd))
            })();
            if com_ok {
                CoUninitialize();
            }
            res
        };
        if let Ok(mut guard) = cache.lock() {
            if guard.len() >= 512 {
                guard.clear();
            }
            guard.insert(key, (std::time::Instant::now(), resolved.clone()));
        }
        resolved
    }

    pub fn running_process_paths() -> HashSet<String> {
        let mut set = HashSet::new();
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
                return set;
            };
            let mut entry = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            if Process32FirstW(snap, &mut entry).is_ok() {
                loop {
                    let p = query_process_path(entry.th32ProcessID);
                    let key = executable_key(&p);
                    if !key.is_empty() {
                        set.insert(key);
                    }
                    if Process32NextW(snap, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        set
    }

    pub fn get_running_targets(targets: &[String]) -> RunningTargetsResult {
        let running = running_process_paths();
        let mut resolved = HashMap::new();
        let mut matched = Vec::new();
        let mut seen = HashSet::new();
        for raw in targets.iter().take(500) {
            let trimmed = raw.trim();
            if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
                continue;
            }
            let (mut exe, squirrel_name) = if trimmed.to_ascii_lowercase().ends_with(".lnk") {
                resolve_lnk_details(trimmed)
                    .map(|(t, args, _)| {
                        let k = executable_key(&t);
                        let sq = if k.ends_with("\\update.exe") {
                            extract_squirrel_process_start(&args)
                        } else {
                            None
                        };
                        (k, sq)
                    })
                    .unwrap_or_default()
            } else {
                (executable_key(trimmed), None)
            };
            // Resolve Squirrel Update.exe --processStart <RealApp.exe> to the actual running child exe
            if let Some(sq_name) = squirrel_name {
                let parent_dir = exe
                    .rsplit_once('\\')
                    .map(|(d, _)| format!("{d}\\"))
                    .unwrap_or_default();
                let needle = format!("\\{sq_name}");
                if let Some(actual) = running
                    .iter()
                    .find(|p| p.ends_with(&needle) && (parent_dir.is_empty() || p.starts_with(&parent_dir)))
                {
                    exe = actual.clone();
                } else if !parent_dir.is_empty() {
                    // Best-effort locate latest app-*\<sq_name> on disk even before launch
                    if let Ok(rd) = std::fs::read_dir(parent_dir.trim_end_matches('\\')) {
                        for ent in rd.flatten() {
                            let cand = ent.path().join(&sq_name);
                            if cand.is_file() {
                                let ck = executable_key(&cand.to_string_lossy());
                                if !ck.is_empty() {
                                    exe = ck;
                                    break;
                                }
                            }
                        }
                    }
                }
            }
            if !exe.is_empty() {
                if running.contains(&exe) {
                    matched.push(trimmed.to_string());
                }
                resolved.insert(trimmed.to_string(), exe);
            }
        }
        RunningTargetsResult {
            targets: matched,
            resolved,
            supported: true,
            error: None,
        }
    }
}

#[cfg(windows)]
pub use platform::{
    activate_window, close_window, get_running_targets, list_windows,
    list_windows_with_attention, minimize_other_windows, minimize_window,
    query_process_exe_key_for_hwnd, resolve_lnk_app_id,
    resolve_lnk_details, reveal_hidden_app_window, snap_window, tile_windows,
    toggle_window_topmost,
};

#[cfg(not(windows))]
#[allow(dead_code)]
pub fn list_windows(_own_pid: u32, _own_exe: &str) -> WindowListResult {
    WindowListResult {
        windows: Vec::new(),
        attention_exes: Vec::new(),
        supported: false,
        error: None,
    }
}

#[cfg(not(windows))]
pub fn list_windows_with_attention(
    _own_pid: u32,
    _own_exe: &str,
    _flashing_hwnds: &HashSet<usize>,
    _flashing_exes: &HashSet<String>,
) -> WindowListResult {
    WindowListResult {
        windows: Vec::new(),
        attention_exes: Vec::new(),
        supported: false,
        error: None,
    }
}

#[cfg(not(windows))]
#[allow(dead_code)]
pub fn query_process_exe_key_for_hwnd(_hwnd_raw: usize) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn activate_window(_raw: &str) -> WindowActionResult {
    WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: Some("窗口切换仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn minimize_window(_raw: &str) -> WindowActionResult {
    WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: Some("窗口控制仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn close_window(_raw: &str) -> WindowActionResult {
    WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: Some("窗口控制仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn snap_window(_raw: &str, _mode: &str) -> WindowActionResult {
    WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: Some("窗口分屏仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn toggle_window_topmost(_raw: &str) -> WindowActionResult {
    WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: Some("窗口置顶仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn tile_windows(_raw_hwnds: &[String]) -> WindowActionResult {
    WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: Some("窗口并排平铺仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn minimize_other_windows(
    _own_pid: u32,
    _own_exe: &str,
    _keep_exe_key: &str,
    _keep_hwnd: Option<&str>,
) -> WindowActionResult {
    WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: Some("专注隐藏其他窗口仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn get_running_targets(_targets: &[String]) -> RunningTargetsResult {
    RunningTargetsResult {
        targets: Vec::new(),
        resolved: HashMap::new(),
        supported: false,
        error: None,
    }
}

#[cfg(not(windows))]
pub fn resolve_lnk_details(_lnk_path: &str) -> Option<(String, String, String)> {
    None
}

#[cfg(not(windows))]
pub fn resolve_lnk_app_id(_lnk_path: &str) -> Option<String> {
    None
}

#[cfg(windows)]
pub use platform::{open_task_view, open_winx_menu, switch_virtual_desktop};

#[cfg(not(windows))]
pub fn open_winx_menu() -> bool {
    false
}

#[cfg(not(windows))]
pub fn open_task_view() -> bool {
    false
}

#[cfg(not(windows))]
pub fn switch_virtual_desktop(_direction: i32) -> bool {
    false
}

#[cfg(not(windows))]
pub fn reveal_hidden_app_window(_own_pid: u32, _own_exe: &str, _raw_target: &str) -> WindowActionResult {
    WindowActionResult {
        ok: false,
        action: None,
        closed: None,
        total: None,
        message: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noise_and_hwnd_validators_work_cross_platform() {
        assert!(is_valid_hwnd("123456"));
        assert!(!is_valid_hwnd("0"));
        assert!(!is_valid_hwnd("12a"));
        assert!(is_noise_executable("C:\\Windows\\explorer.exe", "Progman", ""));
        assert!(!is_noise_executable("C:\\Windows\\explorer.exe", "CabinetWClass", ""));
        assert!(is_noise_executable("C:\\Apps\\Lume Dock.exe", "W", "C:\\Apps\\Lume Dock.exe"));
        assert!(!is_noise_executable("C:\\Apps\\Code.exe", "Chrome_WidgetWin_1", "C:\\Apps\\Lume Dock.exe"));
        assert_eq!(fallback_app_name("C:\\Windows\\explorer.exe", "CabinetWClass"), "文件资源管理器");
        assert_eq!(fallback_app_name("C:\\Apps\\Code.exe", "Chrome_WidgetWin_1"), "Code");
    }

    #[test]
    fn executable_key_and_squirrel_arg_parsing() {
        assert_eq!(
            executable_key("\\\\?\\C:/Program Files/App/App.exe"),
            "c:\\program files\\app\\app.exe"
        );
        assert_eq!(
            extract_squirrel_process_start("--processStart Discord.exe").as_deref(),
            Some("discord.exe")
        );
        assert_eq!(
            extract_squirrel_process_start("--processStart=\"Postman.exe\" --foo").as_deref(),
            Some("postman.exe")
        );
        assert_eq!(extract_squirrel_process_start("--foo bar"), None);
    }

    #[test]
    fn hidden_tray_window_matcher_prefers_main_chat_window_and_rejects_login_or_blank() {
        assert!(exe_matches_target(
            "D:\\Program Files\\Tencent\\WeChat\\WeChat.exe",
            "D:\\Program Files\\Tencent\\WeChat\\WeChat.exe"
        ));
        assert!(exe_matches_target(
            "D:\\Program Files\\Tencent\\WeChat\\WeChat.exe",
            "D:\\Program Files\\Tencent\\WeChat\\WeChatStart.exe"
        ));
        assert!(!exe_matches_target(
            "C:\\Windows\\System32\\notepad.exe",
            "C:\\Windows\\System32\\calc.exe"
        ));

        let main_score = score_hidden_tray_window("WeChatMainWndForPC", "微信", 900, 680, true, false)
            .expect("WeChat main window must score high");
        let qt_score = score_hidden_tray_window("Qt51514QWindowIcon", "微信", 960, 700, true, false)
            .expect("WeChat 4.0 Qt main window must match");
        assert!(main_score > qt_score);
        assert!(score_hidden_tray_window("WeChatLoginWndForPC", "微信", 280, 400, true, false).is_none());
        assert!(score_hidden_tray_window("Chrome_WidgetWin_0", "", 800, 600, true, false).is_none());
        assert!(score_hidden_tray_window("Chrome_WidgetWin_1", "Hidden Helper", 0, 0, true, false).is_none());
        assert!(score_hidden_tray_window("IME", "Default IME", 400, 300, false, false).is_none());
    }

    #[test]
    fn tray_wake_classifiers_and_versioned_install_roots_stay_precise() {
        // Versioned & runtime subdirectories collapse to the single app root
        assert_eq!(
            app_install_dir_prefix_pub("c:\\program files\\tencent\\weixin\\4.0.3.22\\weixin.exe").as_deref(),
            Some("c:\\program files\\tencent\\weixin\\")
        );
        assert_eq!(
            app_install_dir_prefix_pub("c:\\users\\alice\\appdata\\local\\kingsoft\\wps office\\12.1.0.17827\\office6\\wps.exe").as_deref(),
            Some("c:\\users\\alice\\appdata\\local\\kingsoft\\wps office\\")
        );
        assert_eq!(
            app_install_dir_prefix_pub("c:\\program files\\tencent\\qqnt\\versions\\9.9.18-32920\\qq.exe").as_deref(),
            Some("c:\\program files\\tencent\\qqnt\\")
        );

        // Qt / WeChat detection prevents raw ShowWindow freeze
        assert!(is_wechat_executable("C:\\Program Files\\Tencent\\Weixin\\Weixin.exe"));
        assert!(is_qt_or_wechat_tray_app("C:\\Program Files\\Tencent\\Weixin\\Weixin.exe", "Qt51514QWindowIcon"));
        assert!(is_qt_or_wechat_tray_app("C:\\Apps\\Tool\\Tool.exe", "mmui::MainWindow"));
        assert!(!is_qt_or_wechat_tray_app("C:\\Apps\\Music\\Orpheus.exe", "OrpheusBrowserHost"));

        // Tray tooltip candidate generation and strict boundary matching
        let wechat_cands = build_tray_match_candidates("C:\\Program Files\\Tencent\\Weixin\\Weixin.exe", "微信");
        assert!(wechat_cands.contains(&"微信".to_string()));
        assert!(wechat_cands.contains(&"wechat".to_string()));
        assert_eq!(tray_button_matches_candidates("微信", &wechat_cands), Some(100));
        assert_eq!(tray_button_matches_candidates("微信 (2条新消息)", &wechat_cands), Some(85));
        let qq_cands = build_tray_match_candidates("C:\\Program Files\\Tencent\\QQNT\\QQ.exe", "QQ");
        assert_eq!(tray_button_matches_candidates("QQ", &qq_cands), Some(100));
        assert_eq!(tray_button_matches_candidates("QQ音乐", &qq_cands), None);
        assert_eq!(tray_button_matches_candidates("QQBrowser", &qq_cands), None);

        assert!(is_overflow_chevron_button("SystemTrayIcon", ""));
        assert!(is_overflow_chevron_button("", "显示隐藏的图标"));
        assert!(!is_overflow_chevron_button("NotifyItemIcon", "微信"));

        assert_eq!(extract_unread_count_from_title("(3) Discord"), 3);
        assert_eq!(extract_unread_count_from_title("[12] 飞书"), 12);
        assert_eq!(extract_unread_count_from_title("微信 (5)"), 5);
        assert_eq!(extract_unread_count_from_title("QQ（18）"), 18);
        assert_eq!(extract_unread_count_from_title("• (2) Slack"), 2);
        assert_eq!(extract_unread_count_from_title("Report (2026)"), 0);
        assert_eq!(extract_unread_count_from_title("App (x64)"), 0);
        assert_eq!(extract_unread_count_from_title("WeChat (0)"), 0);
    }

    #[test]
    fn close_all_summary_propagates_uipi_denial_and_partial_failures() {
        let denied = WindowActionResult {
            ok: false,
            action: Some("access_denied".into()),
            closed: None,
            total: None,
            message: Some("该程序以管理员权限运行，受 Windows 安全限制无法直接关闭，请在系统任务栏关闭".into()),
        };
        let ok_res = WindowActionResult {
            ok: true,
            action: Some("closed".into()),
            closed: None,
            total: None,
            message: None,
        };

        let all_denied = summarize_close_all_results(1, &[denied.clone()]);
        assert!(!all_denied.ok);
        assert_eq!(all_denied.closed, Some(0));
        assert!(all_denied.message.as_deref().unwrap_or("").contains("管理员权限"));

        let partial = summarize_close_all_results(2, &[ok_res.clone(), denied]);
        assert!(partial.ok);
        assert_eq!(partial.closed, Some(1));
        assert_eq!(partial.total, Some(2));
        assert!(partial.message.as_deref().unwrap_or("").contains("管理员权限"));

        let all_ok = summarize_close_all_results(2, &[ok_res.clone(), ok_res]);
        assert!(all_ok.ok);
        assert_eq!(all_ok.closed, Some(2));
        assert!(all_ok.message.is_none());

        let empty = summarize_close_all_results(0, &[]);
        assert!(!empty.ok);
        assert_eq!(empty.message.as_deref(), Some("没有可关闭的窗口"));
    }

    #[test]
    fn compute_snap_rect_splits_and_centers_work_area() {
        assert_eq!(compute_snap_rect(0, 0, 1920, 1040, "snap-left"), Some((0, 0, 960, 1040)));
        assert_eq!(compute_snap_rect(0, 0, 1920, 1040, "snap-right"), Some((960, 0, 960, 1040)));
        let center = compute_snap_rect(100, 40, 2020, 1080, "snap-center").unwrap();
        assert_eq!(center.2, 1382);
        assert_eq!(center.3, 853);
        assert_eq!(center.0, 100 + (1920 - 1382) / 2);
        assert_eq!(center.1, 40 + (1040 - 853) / 2);
        assert_eq!(compute_snap_rect(0, 0, 100, 100, "snap-left"), None);
        assert_eq!(compute_snap_rect(0, 0, 1920, 1080, "unknown"), None);
    }

    #[test]
    fn compute_tile_rects_handles_two_three_and_four_windows() {
        let two = compute_tile_rects(0, 0, 1920, 1040, 2);
        assert_eq!(two, vec![(0, 0, 960, 1040), (960, 0, 960, 1040)]);
        let three = compute_tile_rects(0, 0, 1920, 1040, 3);
        assert_eq!(three, vec![(0, 0, 960, 1040), (960, 0, 960, 520), (960, 520, 960, 520)]);
        let four = compute_tile_rects(0, 0, 1920, 1040, 4);
        assert_eq!(four.len(), 4);
        assert_eq!(four[3], (960, 520, 960, 520));
        assert!(compute_tile_rects(0, 0, 100, 100, 2).is_empty());
    }
}
