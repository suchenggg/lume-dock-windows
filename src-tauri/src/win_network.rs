//! Native Windows Wi-Fi (WlanApi via dynamic `wlanapi.dll`) and Radio (WinRT `Windows.Devices.Radios`)
//! controller — zero PowerShell, zero admin rights, graceful fallback when WLAN service is absent.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WifiNetworkInfo {
    pub ssid: String,
    pub profile_name: String,
    pub signal: u8,
    pub secured: bool,
    pub connected: bool,
    pub has_profile: bool,
    pub auth: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiStateSnapshot {
    pub supported: bool,
    pub radio_on: bool,
    pub connected_ssid: Option<String>,
    pub signal: u8,
    pub networks: Vec<WifiNetworkInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RadioSnapshot {
    pub supported: bool,
    pub wifi_available: bool,
    pub wifi_on: Option<bool>,
    pub bluetooth_available: bool,
    pub bluetooth_on: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkActionResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

pub fn xml_escape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

pub fn ssid_to_hex(ssid: &str) -> String {
    let mut hex = String::with_capacity(ssid.len() * 2);
    for b in ssid.as_bytes() {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{:02X}", b);
    }
    hex
}

/// Builds a standard Windows Native Wi-Fi XML profile for connecting to a new Open / WPA2 / WPA3 network.
pub fn build_wlan_profile_xml(ssid: &str, auth: &str, password: Option<&str>) -> String {
    let esc_ssid = xml_escape(ssid);
    let hex_ssid = ssid_to_hex(ssid);
    let auth_block = match (auth, password) {
        (_, Some(pass)) if !pass.is_empty() => {
            let (auth_tag, enc_tag) = match auth {
                "WPA3SAE" => ("WPA3SAE", "AES"),
                "WPAPSK" => ("WPAPSK", "TKIP"),
                _ => ("WPA2PSK", "AES"),
            };
            let esc_pass = xml_escape(pass);
            format!(
                "<authEncryption><authentication>{auth_tag}</authentication><encryption>{enc_tag}</encryption><useOneX>false</useOneX></authEncryption><sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>{esc_pass}</keyMaterial></sharedKey>"
            )
        }
        _ => "<authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption>".to_string(),
    };
    format!(
        "<?xml version=\"1.0\"?><WLANProfile xmlns=\"http://www.microsoft.com/networking/WLAN/profile/v1\"><name>{esc_ssid}</name><SSIDConfig><SSID><hex>{hex_ssid}</hex><name>{esc_ssid}</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security>{auth_block}</security></MSM></WLANProfile>"
    )
}

/// Deduplicates multiple BSSIDs / duplicate profile entries for the same SSID, keeping the
/// connected or strongest-signal entry, then orders connected -> saved -> signal descending.
pub fn dedupe_and_sort_networks(raw: Vec<WifiNetworkInfo>) -> Vec<WifiNetworkInfo> {
    use std::collections::HashMap;
    let mut map: HashMap<String, WifiNetworkInfo> = HashMap::new();
    for item in raw {
        if item.ssid.trim().is_empty() {
            continue;
        }
        match map.get_mut(&item.ssid) {
            Some(existing) => {
                if item.connected {
                    existing.connected = true;
                }
                if item.has_profile && !existing.has_profile {
                    existing.has_profile = true;
                    if !item.profile_name.is_empty() {
                        existing.profile_name = item.profile_name;
                    }
                }
                if item.signal > existing.signal {
                    existing.signal = item.signal;
                    existing.secured = item.secured;
                    existing.auth = item.auth;
                }
            }
            None => {
                map.insert(item.ssid.clone(), item);
            }
        }
    }
    let mut list: Vec<WifiNetworkInfo> = map.into_values().collect();
    list.sort_by(|a, b| {
        b.connected
            .cmp(&a.connected)
            .then_with(|| b.has_profile.cmp(&a.has_profile))
            .then_with(|| b.signal.cmp(&a.signal))
            .then_with(|| a.ssid.to_ascii_lowercase().cmp(&b.ssid.to_ascii_lowercase()))
    });
    list.truncate(24);
    list
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use std::sync::OnceLock;
    use windows::core::{GUID, PCSTR, PCWSTR};
    use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        VIRTUAL_KEY, VK_A, VK_LWIN,
    };

    const WLAN_AVAILABLE_NETWORK_CONNECTED: u32 = 0x0000_0001;
    const WLAN_AVAILABLE_NETWORK_HAS_PROFILE: u32 = 0x0000_0002;
    const WLAN_AVAILABLE_NETWORK_INCLUDE_ALL_MANUAL_HIDDEN_PROFILES: u32 = 0x0000_0002;
    const WLAN_INTERFACE_STATE_CONNECTED: i32 = 1;
    const WLAN_CONNECTION_MODE_PROFILE: i32 = 0;
    const DOT11_BSS_TYPE_INFRASTRUCTURE: i32 = 1;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Dot11Ssid {
        u_ssid_length: u32,
        uc_ssid: [u8; 32],
    }

    #[allow(dead_code)]
    #[repr(C)]
    struct WlanInterfaceInfo {
        interface_guid: GUID,
        str_interface_description: [u16; 256],
        is_state: i32,
    }

    #[allow(dead_code)]
    #[repr(C)]
    struct WlanInterfaceInfoList {
        dw_number_of_items: u32,
        dw_index: u32,
        interface_info: [WlanInterfaceInfo; 1],
    }

    #[allow(dead_code)]
    #[repr(C)]
    struct WlanAvailableNetwork {
        str_profile_name: [u16; 256],
        dot11_ssid: Dot11Ssid,
        dot11_bss_type: i32,
        u_number_of_bssids: u32,
        b_network_connectable: i32,
        wlan_not_connectable_reason: u32,
        u_number_of_phy_types: u32,
        dot11_phy_types: [i32; 8],
        b_more_phy_types: i32,
        wlan_signal_quality: u32,
        b_security_enabled: i32,
        dot11_default_auth_algorithm: i32,
        dot11_default_cipher_algorithm: i32,
        dw_flags: u32,
        dw_reserved: u32,
    }

    #[allow(dead_code)]
    #[repr(C)]
    struct WlanAvailableNetworkList {
        dw_number_of_items: u32,
        dw_index: u32,
        network: [WlanAvailableNetwork; 1],
    }

    #[allow(dead_code)]
    #[repr(C)]
    struct WlanConnectionParameters {
        wlan_connection_mode: i32,
        str_profile: *const u16,
        p_dot11_ssid: *const Dot11Ssid,
        p_desired_bssid_list: *const c_void,
        dot11_bss_type: i32,
        dw_flags: u32,
    }

    type FnWlanOpenHandle = unsafe extern "system" fn(u32, *const c_void, *mut u32, *mut HANDLE) -> u32;
    type FnWlanCloseHandle = unsafe extern "system" fn(HANDLE, *const c_void) -> u32;
    type FnWlanFreeMemory = unsafe extern "system" fn(*mut c_void);
    type FnWlanEnumInterfaces = unsafe extern "system" fn(HANDLE, *const c_void, *mut *mut WlanInterfaceInfoList) -> u32;
    type FnWlanScan = unsafe extern "system" fn(HANDLE, *const GUID, *const Dot11Ssid, *const c_void, *const c_void) -> u32;
    type FnWlanGetAvailableNetworkList = unsafe extern "system" fn(HANDLE, *const GUID, u32, *const c_void, *mut *mut WlanAvailableNetworkList) -> u32;
    type FnWlanConnect = unsafe extern "system" fn(HANDLE, *const GUID, *const WlanConnectionParameters, *const c_void) -> u32;
    type FnWlanDisconnect = unsafe extern "system" fn(HANDLE, *const GUID, *const c_void) -> u32;
    type FnWlanSetProfile = unsafe extern "system" fn(HANDLE, *const GUID, u32, *const u16, *const u16, i32, *const c_void, *mut u32) -> u32;

    struct WlanApi {
        open_handle: FnWlanOpenHandle,
        close_handle: FnWlanCloseHandle,
        free_memory: FnWlanFreeMemory,
        enum_interfaces: FnWlanEnumInterfaces,
        scan: FnWlanScan,
        get_available_network_list: FnWlanGetAvailableNetworkList,
        connect: FnWlanConnect,
        disconnect: FnWlanDisconnect,
        set_profile: FnWlanSetProfile,
    }

    unsafe impl Send for WlanApi {}
    unsafe impl Sync for WlanApi {}

    static WLAN_API: OnceLock<Option<WlanApi>> = OnceLock::new();

    fn load_wlan_api() -> Option<&'static WlanApi> {
        WLAN_API
            .get_or_init(|| unsafe {
                let dll: Vec<u16> = "wlanapi.dll".encode_utf16().chain(Some(0)).collect();
                let hmod = LoadLibraryW(PCWSTR(dll.as_ptr())).ok()?;
                macro_rules! sym {
                    ($name:literal, $ty:ty) => {{
                        let ptr = GetProcAddress(hmod, PCSTR(concat!($name, "\0").as_ptr()))?;
                        std::mem::transmute::<unsafe extern "system" fn() -> isize, $ty>(ptr)
                    }};
                }
                Some(WlanApi {
                    open_handle: sym!("WlanOpenHandle", FnWlanOpenHandle),
                    close_handle: sym!("WlanCloseHandle", FnWlanCloseHandle),
                    free_memory: sym!("WlanFreeMemory", FnWlanFreeMemory),
                    enum_interfaces: sym!("WlanEnumInterfaces", FnWlanEnumInterfaces),
                    scan: sym!("WlanScan", FnWlanScan),
                    get_available_network_list: sym!("WlanGetAvailableNetworkList", FnWlanGetAvailableNetworkList),
                    connect: sym!("WlanConnect", FnWlanConnect),
                    disconnect: sym!("WlanDisconnect", FnWlanDisconnect),
                    set_profile: sym!("WlanSetProfile", FnWlanSetProfile),
                })
            })
            .as_ref()
    }

    fn utf16z_to_string(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len]).trim().to_string()
    }

    fn auth_algo_name(code: i32) -> &'static str {
        match code {
            1 => "OPEN",
            2 => "SHARED",
            3 => "WPA",
            4 => "WPAPSK",
            6 => "WPA2",
            7 => "WPA2PSK",
            8 => "WPA3",
            9 => "WPA3SAE",
            11 => "OWE",
            _ => "WPA2PSK",
        }
    }

    struct WlanSession {
        api: &'static WlanApi,
        handle: HANDLE,
    }

    impl WlanSession {
        fn open() -> Option<Self> {
            let api = load_wlan_api()?;
            let mut neg_ver = 0u32;
            let mut handle = HANDLE::default();
            let rc = unsafe { (api.open_handle)(2, std::ptr::null(), &mut neg_ver, &mut handle) };
            if rc != 0 || handle.is_invalid() {
                return None;
            }
            Some(Self { api, handle })
        }

        fn primary_interface(&self) -> Option<(GUID, i32)> {
            let mut list_ptr: *mut WlanInterfaceInfoList = std::ptr::null_mut();
            let rc = unsafe { (self.api.enum_interfaces)(self.handle, std::ptr::null(), &mut list_ptr) };
            if rc != 0 || list_ptr.is_null() {
                return None;
            }
            let out = unsafe {
                let list = &*list_ptr;
                let count = list.dw_number_of_items as usize;
                if count == 0 {
                    None
                } else {
                    let slice = std::slice::from_raw_parts(list.interface_info.as_ptr(), count);
                    // Prefer a connected wireless interface if multiple exist
                    let picked = slice
                        .iter()
                        .find(|i| i.is_state == WLAN_INTERFACE_STATE_CONNECTED)
                        .unwrap_or(&slice[0]);
                    Some((picked.interface_guid, picked.is_state))
                }
            };
            unsafe {
                (self.api.free_memory)(list_ptr as *mut c_void);
            }
            out
        }

        fn list_networks(&self, guid: &GUID, trigger_scan: bool) -> Vec<WifiNetworkInfo> {
            if trigger_scan {
                let _ = unsafe {
                    (self.api.scan)(
                        self.handle,
                        guid,
                        std::ptr::null(),
                        std::ptr::null(),
                        std::ptr::null(),
                    )
                };
            }
            let mut net_ptr: *mut WlanAvailableNetworkList = std::ptr::null_mut();
            let rc = unsafe {
                (self.api.get_available_network_list)(
                    self.handle,
                    guid,
                    WLAN_AVAILABLE_NETWORK_INCLUDE_ALL_MANUAL_HIDDEN_PROFILES,
                    std::ptr::null(),
                    &mut net_ptr,
                )
            };
            if rc != 0 || net_ptr.is_null() {
                return Vec::new();
            }
            let raw = unsafe {
                let list = &*net_ptr;
                let count = (list.dw_number_of_items as usize).min(128);
                let slice = std::slice::from_raw_parts(list.network.as_ptr(), count);
                let mut vec = Vec::with_capacity(count);
                for n in slice {
                    let ssid_len = (n.dot11_ssid.u_ssid_length as usize).min(32);
                    if ssid_len == 0 {
                        continue;
                    }
                    let ssid = String::from_utf8_lossy(&n.dot11_ssid.uc_ssid[..ssid_len])
                        .trim()
                        .to_string();
                    if ssid.is_empty() {
                        continue;
                    }
                    let profile_name = utf16z_to_string(&n.str_profile_name);
                    let connected = (n.dw_flags & WLAN_AVAILABLE_NETWORK_CONNECTED) != 0;
                    let has_profile =
                        (n.dw_flags & WLAN_AVAILABLE_NETWORK_HAS_PROFILE) != 0 || !profile_name.is_empty();
                    vec.push(WifiNetworkInfo {
                        ssid,
                        profile_name,
                        signal: n.wlan_signal_quality.min(100) as u8,
                        secured: n.b_security_enabled != 0,
                        connected,
                        has_profile,
                        auth: auth_algo_name(n.dot11_default_auth_algorithm).to_string(),
                    });
                }
                vec
            };
            unsafe {
                (self.api.free_memory)(net_ptr as *mut c_void);
            }
            dedupe_and_sort_networks(raw)
        }
    }

    impl Drop for WlanSession {
        fn drop(&mut self) {
            unsafe {
                let _ = (self.api.close_handle)(self.handle, std::ptr::null());
            }
        }
    }

    pub fn get_radio_states() -> RadioSnapshot {
        let mut snap = RadioSnapshot {
            supported: true,
            wifi_available: false,
            wifi_on: None,
            bluetooth_available: false,
            bluetooth_on: None,
        };
        let Ok(op) = Radio::GetRadiosAsync() else {
            return snap;
        };
        let Ok(radios) = op.get() else {
            return snap;
        };
        let count = radios.Size().unwrap_or(0);
        for i in 0..count {
            let Ok(r) = radios.GetAt(i) else { continue };
            let Ok(kind) = r.Kind() else { continue };
            let Ok(st) = r.State() else { continue };
            let is_on = st == RadioState::On;
            if kind == RadioKind::WiFi {
                snap.wifi_available = true;
                snap.wifi_on = Some(snap.wifi_on.unwrap_or(false) || is_on);
            } else if kind == RadioKind::Bluetooth {
                snap.bluetooth_available = true;
                snap.bluetooth_on = Some(snap.bluetooth_on.unwrap_or(false) || is_on);
            }
        }
        snap
    }

    pub fn set_radio_state(kind: &str, on: bool) -> NetworkActionResult {
        let target_kind = match kind.trim().to_ascii_lowercase().as_str() {
            "wifi" | "wi-fi" => RadioKind::WiFi,
            "bluetooth" | "bt" => RadioKind::Bluetooth,
            _ => {
                return NetworkActionResult {
                    ok: false,
                    message: Some("不支持的无线设备类型".into()),
                };
            }
        };
        if let Ok(req) = Radio::RequestAccessAsync() {
            if let Ok(status) = req.get() {
                if status != RadioAccessStatus::Allowed {
                    return NetworkActionResult {
                        ok: false,
                        message: Some("系统拒绝切换无线开关权限，请在系统设置中操作".into()),
                    };
                }
            }
        }
        let Ok(op) = Radio::GetRadiosAsync() else {
            return NetworkActionResult {
                ok: false,
                message: Some("无法读取系统无线设备".into()),
            };
        };
        let Ok(radios) = op.get() else {
            return NetworkActionResult {
                ok: false,
                message: Some("无法枚举系统无线设备".into()),
            };
        };
        let desired = if on { RadioState::On } else { RadioState::Off };
        let count = radios.Size().unwrap_or(0);
        let mut matched = false;
        let mut switched = false;
        for i in 0..count {
            let Ok(r) = radios.GetAt(i) else { continue };
            if r.Kind().ok() != Some(target_kind) {
                continue;
            }
            matched = true;
            if let Ok(set_op) = r.SetStateAsync(desired) {
                if set_op.get().ok() == Some(RadioAccessStatus::Allowed) {
                    switched = true;
                }
            }
        }
        if !matched {
            return NetworkActionResult {
                ok: false,
                message: Some(if target_kind == RadioKind::Bluetooth {
                    "未检测到可用的蓝牙适配器".into()
                } else {
                    "未检测到可用的 Wi-Fi 无线网卡".into()
                }),
            };
        }
        if switched {
            NetworkActionResult {
                ok: true,
                message: None,
            }
        } else {
            NetworkActionResult {
                ok: false,
                message: Some("无线状态切换未生效（可能受硬件开关限制）".into()),
            }
        }
    }

    pub fn get_wifi_state(trigger_scan: bool) -> WifiStateSnapshot {
        let radio = get_radio_states();
        let Some(session) = WlanSession::open() else {
            return WifiStateSnapshot {
                supported: radio.wifi_available,
                radio_on: radio.wifi_on.unwrap_or(false),
                connected_ssid: None,
                signal: 0,
                networks: Vec::new(),
                error: if radio.wifi_available {
                    None
                } else {
                    Some("未检测到无线网卡或 WLAN 服务未启动".into())
                },
            };
        };
        let Some((guid, _iface_state)) = session.primary_interface() else {
            return WifiStateSnapshot {
                supported: radio.wifi_available,
                radio_on: radio.wifi_on.unwrap_or(false),
                connected_ssid: None,
                signal: 0,
                networks: Vec::new(),
                error: Some("未检测到可用的 Wi-Fi 接口".into()),
            };
        };
        let radio_on = radio.wifi_on.unwrap_or(true);
        let networks = if radio_on {
            session.list_networks(&guid, trigger_scan)
        } else {
            Vec::new()
        };
        let connected = networks.iter().find(|n| n.connected);
        WifiStateSnapshot {
            supported: true,
            radio_on,
            connected_ssid: connected.map(|n| n.ssid.clone()),
            signal: connected.map(|n| n.signal).unwrap_or(0),
            networks,
            error: None,
        }
    }

    pub fn connect_wifi(ssid: &str, password: Option<&str>) -> NetworkActionResult {
        let target_ssid = ssid.trim();
        if target_ssid.is_empty() || target_ssid.len() > 32 {
            return NetworkActionResult {
                ok: false,
                message: Some("无效的 Wi-Fi 名称".into()),
            };
        }
        let Some(session) = WlanSession::open() else {
            return NetworkActionResult {
                ok: false,
                message: Some("WLAN 服务不可用".into()),
            };
        };
        let Some((guid, _)) = session.primary_interface() else {
            return NetworkActionResult {
                ok: false,
                message: Some("未找到无线网卡".into()),
            };
        };
        let nets = session.list_networks(&guid, false);
        let found = nets.iter().find(|n| n.ssid == target_ssid);
        let pass_clean = password.map(|s| s.trim()).filter(|s| !s.is_empty());

        // Helper to save a profile, trying all-user first then per-user (WLAN_PROFILE_USER = 2) for non-admin accounts
        let save_profile = |xml: &str| -> u32 {
            let wide_xml: Vec<u16> = xml.encode_utf16().chain(Some(0)).collect();
            let mut reason = 0u32;
            let rc = unsafe {
                (session.api.set_profile)(
                    session.handle,
                    &guid,
                    0,
                    wide_xml.as_ptr(),
                    std::ptr::null(),
                    1,
                    std::ptr::null(),
                    &mut reason,
                )
            };
            if rc == 0 {
                return 0;
            }
            unsafe {
                (session.api.set_profile)(
                    session.handle,
                    &guid,
                    2, // WLAN_PROFILE_USER
                    wide_xml.as_ptr(),
                    std::ptr::null(),
                    1,
                    std::ptr::null(),
                    &mut reason,
                )
            }
        };

        // Use existing profile directly when saved and user did not supply a replacement password
        let profile_to_use = if pass_clean.is_none() {
            if let Some(net) = found {
                if net.has_profile {
                    if !net.profile_name.is_empty() {
                        net.profile_name.clone()
                    } else {
                        net.ssid.clone()
                    }
                } else if net.secured {
                    return NetworkActionResult {
                        ok: false,
                        message: Some("NEED_PASSWORD".into()),
                    };
                } else {
                    // Open network without profile: register open XML profile first
                    let xml = build_wlan_profile_xml(target_ssid, "OPEN", None);
                    let rc = save_profile(&xml);
                    if rc != 0 {
                        return NetworkActionResult {
                            ok: false,
                            message: Some(format!("创建开放网络配置失败 (错误码 {rc})")),
                        };
                    }
                    target_ssid.to_string()
                }
            } else {
                target_ssid.to_string()
            }
        } else {
            let auth = found.map(|n| n.auth.as_str()).unwrap_or("WPA2PSK");
            let xml = build_wlan_profile_xml(target_ssid, auth, pass_clean);
            let rc = save_profile(&xml);
            if rc != 0 {
                return NetworkActionResult {
                    ok: false,
                    message: Some(format!("写入 Wi-Fi 密钥配置失败 (错误码 {rc})，请检查密码长度")),
                };
            }
            target_ssid.to_string()
        };

        let wide_profile: Vec<u16> = profile_to_use.encode_utf16().chain(Some(0)).collect();
        let params = WlanConnectionParameters {
            wlan_connection_mode: WLAN_CONNECTION_MODE_PROFILE,
            str_profile: wide_profile.as_ptr(),
            p_dot11_ssid: std::ptr::null(),
            p_desired_bssid_list: std::ptr::null(),
            dot11_bss_type: DOT11_BSS_TYPE_INFRASTRUCTURE,
            dw_flags: 0,
        };
        let rc = unsafe { (session.api.connect)(session.handle, &guid, &params, std::ptr::null()) };
        if rc == 0 {
            NetworkActionResult {
                ok: true,
                message: Some(format!("正在连接 {target_ssid}…")),
            }
        } else {
            NetworkActionResult {
                ok: false,
                message: Some(format!("连接 {target_ssid} 失败 (错误码 {rc})")),
            }
        }
    }

    pub fn disconnect_wifi() -> NetworkActionResult {
        let Some(session) = WlanSession::open() else {
            return NetworkActionResult {
                ok: false,
                message: Some("WLAN 服务不可用".into()),
            };
        };
        let Some((guid, _)) = session.primary_interface() else {
            return NetworkActionResult {
                ok: false,
                message: Some("未找到无线网卡".into()),
            };
        };
        let rc = unsafe { (session.api.disconnect)(session.handle, &guid, std::ptr::null()) };
        if rc == 0 {
            NetworkActionResult {
                ok: true,
                message: Some("已断开当前 Wi-Fi".into()),
            }
        } else {
            NetworkActionResult {
                ok: false,
                message: Some(format!("断开 Wi-Fi 失败 (错误码 {rc})")),
            }
        }
    }

    /// Triggers Windows 11 Quick Settings flyout (`Win+A`).
    pub fn open_quick_settings() -> bool {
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
            make_key(VK_A, false),
            make_key(VK_A, true),
            make_key(VK_LWIN, true),
        ];
        unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) > 0 }
    }
}

#[cfg(windows)]
pub use platform::{
    connect_wifi, disconnect_wifi, get_radio_states, get_wifi_state, open_quick_settings,
    set_radio_state,
};

#[cfg(not(windows))]
pub fn get_radio_states() -> RadioSnapshot {
    RadioSnapshot {
        supported: false,
        wifi_available: false,
        wifi_on: None,
        bluetooth_available: false,
        bluetooth_on: None,
    }
}

#[cfg(not(windows))]
pub fn set_radio_state(_kind: &str, _on: bool) -> NetworkActionResult {
    NetworkActionResult {
        ok: false,
        message: Some("无线开关控制仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn get_wifi_state(_trigger_scan: bool) -> WifiStateSnapshot {
    WifiStateSnapshot {
        supported: false,
        radio_on: false,
        connected_ssid: None,
        signal: 0,
        networks: Vec::new(),
        error: None,
    }
}

#[cfg(not(windows))]
pub fn connect_wifi(_ssid: &str, _password: Option<&str>) -> NetworkActionResult {
    NetworkActionResult {
        ok: false,
        message: Some("Wi-Fi 连接仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn disconnect_wifi() -> NetworkActionResult {
    NetworkActionResult {
        ok: false,
        message: Some("Wi-Fi 控制仅支持 Windows".into()),
    }
}

#[cfg(not(windows))]
pub fn open_quick_settings() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wlan_profile_xml_escapes_special_chars_and_hex_encodes_ssid() {
        let xml = build_wlan_profile_xml("TG_plus & <5G>", "WPA2PSK", Some("p@ss<1>&2\""));
        assert!(xml.contains("<name>TG_plus &amp; &lt;5G&gt;</name>"));
        assert!(xml.contains("<authentication>WPA2PSK</authentication>"));
        assert!(xml.contains("<keyMaterial>p@ss&lt;1&gt;&amp;2&quot;</keyMaterial>"));
        assert!(xml.contains(&format!("<hex>{}</hex>", ssid_to_hex("TG_plus & <5G>"))));

        let open_xml = build_wlan_profile_xml("CafeGuest", "OPEN", None);
        assert!(open_xml.contains("<authentication>open</authentication>"));
        assert!(!open_xml.contains("<sharedKey>"));
    }

    #[test]
    fn dedupe_and_sort_networks_prioritizes_connected_then_saved_then_signal() {
        let list = dedupe_and_sort_networks(vec![
            WifiNetworkInfo {
                ssid: "Office".into(),
                profile_name: String::new(),
                signal: 62,
                secured: true,
                connected: false,
                has_profile: false,
                auth: "WPA2PSK".into(),
            },
            WifiNetworkInfo {
                ssid: "TG_plus".into(),
                profile_name: "TG_plus".into(),
                signal: 78,
                secured: true,
                connected: true,
                has_profile: true,
                auth: "WPA2PSK".into(),
            },
            WifiNetworkInfo {
                ssid: "Office".into(),
                profile_name: "Office".into(),
                signal: 88,
                secured: true,
                connected: false,
                has_profile: true,
                auth: "WPA2PSK".into(),
            },
            WifiNetworkInfo {
                ssid: "Guest".into(),
                profile_name: String::new(),
                signal: 95,
                secured: false,
                connected: false,
                has_profile: false,
                auth: "OPEN".into(),
            },
        ]);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].ssid, "TG_plus");
        assert!(list[0].connected);
        assert_eq!(list[1].ssid, "Office");
        assert_eq!(list[1].signal, 88);
        assert!(list[1].has_profile);
        assert_eq!(list[2].ssid, "Guest");
    }
}
