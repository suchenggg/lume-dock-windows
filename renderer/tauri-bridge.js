// Thin Tauri v2 adapter implementing the exact window.dockAPI contract used by
// renderer/app.js and renderer/launcher.js. When running inside Electron (where
// preload.js already exposes window.dockAPI) or a plain browser preview, this
// file is a complete no-op.
(() => {
  if (window.dockAPI || !window.__TAURI__?.core?.invoke) return;

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const eventApi = window.__TAURI__.event;
  const webviewApi = window.__TAURI__.webview;

  function subscribe(eventName, handler) {
    if (!eventApi?.listen) return () => {};
    let disposed = false;
    let unlisten = null;
    void eventApi.listen(eventName, (event) => {
      if (!disposed) handler(event?.payload);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      if (typeof unlisten === 'function') {
        try { unlisten(); } catch {}
        unlisten = null;
      }
    };
  }

  window.dockAPI = {
    openSettings: () => invoke('cmd_open_settings'),
    closeSettings: () => invoke('cmd_close_settings').catch(() => {}),
    notifySharedState: (settingsJson) => {
      void invoke('cmd_notify_shared_state', {
        settingsJson: typeof settingsJson === 'string' && settingsJson ? settingsJson : null,
      }).catch(() => {});
    },
    onSharedStateSync: (cb) => subscribe('dock:state-sync', (payload) => cb(payload)),
    getWindowLabel: () => {
      try {
        return webviewApi?.getCurrentWebview?.()?.label || '';
      } catch {
        return '';
      }
    },
    setWindowBackdrop: (backdrop, dark) => invoke('cmd_set_window_backdrop', { backdrop: String(backdrop || 'mica'), dark: dark === true }),
    setLanguage: (lang) => {
      void invoke('cmd_set_language', { lang: String(lang || 'zh-CN') }).catch(() => {});
    },
    onSettingsPreview: (cb) => subscribe('settings:preview', () => cb()),
    openTarget: (target) => invoke('cmd_open_target', { target }),
    openTargetWith: (target, paths) => invoke('cmd_open_target_with', { target, paths }),
    revealTarget: (target) => invoke('cmd_reveal_target', { target }),
    listFolder: (target, options) => invoke('cmd_list_folder', { target, options: options || null }),
    showDockContextMenu: (descriptor) => invoke('cmd_show_dock_context_menu', { descriptor }),
    openRecycleBin: () => invoke('cmd_open_recycle_bin'),
    queryRecycleBin: () => invoke('cmd_query_recycle_bin'),
    trashFiles: (paths) => invoke('cmd_trash_files', { paths }),
    emptyRecycleBin: () => invoke('cmd_empty_recycle_bin'),
    scanDesktop: () => invoke('cmd_scan_desktop'),
    scanTaskbarPinned: () => invoke('cmd_scan_taskbar_pinned'),
    openWinXMenu: () => invoke('cmd_open_winx_menu'),
    openTaskView: () => invoke('cmd_open_task_view'),
    switchVirtualDesktop: (direction) => invoke('cmd_switch_virtual_desktop', { direction: Number(direction) || 1 }),
    listSystemTrayIcons: () => invoke('cmd_list_system_tray_icons'),
    activateSystemTrayIcon: (name, rightClick = false) => invoke('cmd_activate_system_tray_icon', { name: String(name || ''), rightClick: rightClick === true }),
    openNativeTrayOverflow: () => invoke('cmd_open_native_tray_overflow'),
    promoteTrayIcons: () => invoke('cmd_promote_tray_icons'),
    getWifiState: (scan = false) => invoke('cmd_get_wifi_state', { scan: scan === true }),
    connectWifi: (ssid, password = null) => invoke('cmd_connect_wifi', { ssid: String(ssid || ''), password: password ? String(password) : null }),
    disconnectWifi: () => invoke('cmd_disconnect_wifi'),
    getRadioStates: () => invoke('cmd_get_radio_states'),
    setRadioState: (kind, on) => invoke('cmd_set_radio_state', { kind: String(kind || ''), on: on === true }),
    openQuickSettings: () => invoke('cmd_open_quick_settings'),
    setTopBar: (enabled) => invoke('cmd_set_top_bar', { enabled: enabled === true }),
    setTopBarHeight: (height) => invoke('cmd_set_top_bar_height', { height: Number(height) || 32 }),
    openLauncherFromBar: () => invoke('cmd_open_launcher'),
    listApps: (options) => invoke('cmd_list_apps', { options: options || null }),
    pickTarget: (kind) => invoke('cmd_pick_target', { kind }),
    getIcon: (target) => invoke('cmd_get_icon', { target }),
    pickCustomIcon: () => invoke('cmd_pick_custom_icon'),
    getPathForFile: (file) => (file && typeof file.path === 'string' ? file.path : ''),
    getDefaultTargets: () => invoke('cmd_get_default_targets'),
    exportConfig: (payload) => invoke('cmd_export_config', { payload }),
    getDiagnostics: (summary) => invoke('cmd_get_diagnostics', { summary: summary || null }),
    exportDiagnostics: (summary) => invoke('cmd_export_diagnostics', { summary: summary || null }),
    reportRuntimeError: (source, message) => {
      void invoke('cmd_report_runtime_error', { source: String(source || 'renderer'), message: String(message || '') }).catch(() => {});
    },
    importConfig: () => invoke('cmd_import_config'),
    getBattery: () => invoke('cmd_get_battery'),
    getSystemMonitor: () => invoke('cmd_get_system_monitor'),
    adjustVolume: (delta, mute = false) => invoke('cmd_adjust_volume', { delta: Number(delta) || 0, mute: mute === true }),
    setHeight: (height) => invoke('cmd_set_height', { height: Number(height) || 188 }),
    setPopoverOpen: (open) => invoke('cmd_set_popover_open', { open: open === true }),
    setHitRects: (rects) => {
      void invoke('cmd_set_hit_rects', { rects: Array.isArray(rects) ? rects : [] }).catch(() => {});
    },
    setLayout: (layout) => invoke('cmd_set_layout', { layout }),
    setDesktopOnly: (enabled) => invoke('cmd_set_desktop_only', { enabled: enabled === true }),
    setFullscreenHide: (enabled) => invoke('cmd_set_fullscreen_hide', { enabled: enabled === true }),
    setDodgeWindow: (enabled) => invoke('cmd_set_dodge_window', { enabled: enabled === true }),
    getRunningTargets: (targets) => invoke('cmd_get_running_targets', { targets: Array.isArray(targets) ? targets : [] }),
    listWindows: () => invoke('cmd_list_windows'),
    onWindowsDirty: (cb) => subscribe('dock:windows-dirty', (seq) => cb(seq)),
    windowAction: (payload) => invoke('cmd_window_action', { payload }),
    onVisibilityChanged: (cb) => subscribe('dock:visibility', (v) => cb(v === true)),
    onResized: (cb) => subscribe('dock:resized', () => cb()),
    onPowerStateChanged: (cb) => subscribe('dock:power-state', (v) => cb(v === true)),
    setAutoHide: (enabled) => invoke('cmd_set_auto_hide', { enabled: Boolean(enabled) }),
    getDisplays: () => invoke('cmd_get_displays'),
    setDisplayMode: (mode) => invoke('cmd_set_display_mode', { mode: String(mode || 'primary') }),
    onDisplaysChanged: (cb) => subscribe('displays:changed', (snap) => cb(snap)),
    setLoginItem: (enabled) => invoke('cmd_set_login_item', { enabled: Boolean(enabled) }),
    setLauncherShortcut: (accelerator) => invoke('cmd_set_launcher_shortcut', { accelerator: String(accelerator || '') }),
    setSlotShortcutMode: (mode) => invoke('cmd_set_slot_shortcut_mode', { mode: String(mode || 'off') }),
    checkForUpdates: () => invoke('cmd_check_for_updates'),
    installUpdate: (info) => invoke('cmd_install_update', { info }),
    cancelUpdate: () => invoke('cmd_cancel_update').catch(() => {}),
    onUpdateProgress: (cb) => subscribe('update:progress', (payload) => cb(payload)),
    setMediaEnabled: (enabled) => invoke('cmd_set_media_enabled', { enabled: enabled === true }),
    controlMedia: (action) => invoke('cmd_control_media', { action: String(action || '') }),
    getMediaState: () => invoke('cmd_get_media_state'),
    onMediaStateChanged: (cb) => subscribe('dock:media-state', (state) => cb(state)),
    integrationStatus: () => invoke('cmd_integration_status'),
    setDesktopIntegration: (enabled) => invoke('cmd_set_desktop_integration', { enabled: Boolean(enabled) }),
    pendingDesktopImports: () => invoke('cmd_pending_desktop_imports'),
    acknowledgeDesktopImport: (id, trashSource = false) => invoke('cmd_acknowledge_desktop_import', { id: String(id || ''), trashSource: trashSource === true }),
    onTrayOpenSettings: (cb) => subscribe('tray:open-settings', () => cb()),
    onTrayDesktopOnly: (cb) => subscribe('tray:desktop-only', (v) => cb(Boolean(v))),
    onTrayAutoHide: (cb) => subscribe('tray:auto-hide', (v) => cb(Boolean(v))),
    onTrayDodgeWindow: (cb) => subscribe('tray:dodge-window', (v) => cb(Boolean(v))),
    onTrayHideTaskbar: (cb) => subscribe('tray:hide-taskbar', (v) => cb(Boolean(v))),
    onTrayTaskbarMode: (cb) => subscribe('tray:taskbar-mode', (v) => cb(String(v || 'off'))),
    onTrayDockPosition: (cb) => subscribe('tray:dock-position', (v) => cb(String(v || 'bottom'))),
    onTrayDisplayMode: (cb) => subscribe('tray:display-mode', (v) => cb(String(v || 'primary'))),
    onShortcutOpenLauncher: (cb) => subscribe('shortcut:open-launcher', () => cb()),
    onShortcutActivateSlot: (cb) => subscribe('shortcut:activate-slot', (idx) => cb(Number(idx))),
    onDesktopImportsChanged: (cb) => subscribe('desktop-imports-changed', () => cb()),
    taskbarStatus: () => invoke('cmd_taskbar_status'),
    setTaskbarAutoHide: (enabled) => invoke('cmd_set_taskbar_auto_hide', { enabled: enabled === true }),
    setTaskbarMode: (mode) => invoke('cmd_set_taskbar_mode', { mode: String(mode || 'off') }),
    detectLegacyConfig: () => invoke('cmd_detect_legacy_config'),
    migrateLegacyConfig: () => invoke('cmd_migrate_legacy_config'),
    getSystemVolume: () => invoke('cmd_get_system_volume'),
    setSystemVolume: (percent, muted) => invoke('cmd_set_system_volume', {
      percent: percent !== undefined && percent !== null ? Math.max(0, Math.min(100, Math.round(Number(percent)))) : null,
      muted: typeof muted === 'boolean' ? muted : null,
    }),
    getSystemTheme: () => invoke('cmd_get_system_theme'),
    setSystemTheme: (dark) => invoke('cmd_set_system_theme', { dark: Boolean(dark) }),
    extractWallpaperAccent: () => invoke('cmd_extract_wallpaper_accent'),
    runSystemAction: (action) => invoke('cmd_run_system_action', { action: String(action || '') }),
    importIconPack: (targets) => invoke('cmd_import_icon_pack', { targets: Array.isArray(targets) ? targets : [] }),
    setClipboardHistory: (enabled) => invoke('cmd_set_clipboard_history', { enabled: enabled === true }),
    listClipboardHistory: (query = '') => invoke('cmd_list_clipboard_history', { query: String(query || '') }),
    copyClipboardText: (text) => invoke('cmd_copy_clipboard_text', { text: String(text || '') }),
    clearClipboardHistory: () => invoke('cmd_clear_clipboard_history'),
    setBossKey: (accelerator) => invoke('cmd_set_boss_key', { accelerator: String(accelerator || '') }),
    getKeepAwake: () => invoke('cmd_get_keep_awake'),
    setKeepAwake: (enabled, minutes = 0) => invoke('cmd_set_keep_awake', { enabled: enabled === true, minutes: Number(minutes) || 0 }),
    sampleCursorPixel: () => invoke('cmd_sample_cursor_pixel'),
    searchLocalFiles: (query = '', limit = 8, refresh = false) => invoke('cmd_search_local_files', { query: String(query || ''), limit: Number(limit) || 8, refresh: refresh === true }),
    getDisplayBrightness: () => invoke('cmd_get_display_brightness'),
    setDisplayBrightness: (percent) => invoke('cmd_set_display_brightness', { percent: Math.max(0, Math.min(100, Math.round(Number(percent) || 0))) }),
    scheduleShutdown: (minutes = 0) => invoke('cmd_schedule_shutdown', { minutes: Number(minutes) > 0 ? Math.round(Number(minutes)) : null }),
    listAudioSessions: () => invoke('cmd_list_audio_sessions'),
    setAppAudioVolume: (pid, percent = null, muted = null) => invoke('cmd_set_app_audio_volume', {
      pid: Number(pid) || 0,
      percent: percent === null || percent === undefined ? null : Math.max(0, Math.min(100, Math.round(Number(percent) || 0))),
      muted: typeof muted === 'boolean' ? muted : null,
    }),
    listRemovableDrives: () => invoke('cmd_list_removable_drives'),
    ejectRemovableDrive: (letter) => invoke('cmd_eject_removable_drive', { letter: String(letter || '') }),
    fetchWebsiteFavicon: (url) => invoke('cmd_fetch_website_favicon', { url: String(url || '') }),
    fetchWeather: (city) => invoke('cmd_fetch_weather', { city: String(city || '') }),
    quit: () => invoke('cmd_quit'),
  };

  // Native WebView2 drag-drop events provide full local file paths in Tauri v2.
  try {
    const current = webviewApi?.getCurrentWebview?.();
    if (current?.onDragDropEvent) {
      void current.onDragDropEvent((event) => {
        const payload = event?.payload;
        if (!payload) return;
        const dpr = window.devicePixelRatio || 1;
        const pos = payload.position;
        const target = pos
          ? document.elementFromPoint(pos.x / dpr, pos.y / dpr)
          : null;
        if (payload.type === 'enter' || payload.type === 'over') {
          window.__lumeExternalDrag?.over(target);
        } else if (payload.type === 'leave') {
          window.__lumeExternalDrag?.leave();
        } else if (payload.type === 'drop') {
          const paths = Array.isArray(payload.paths) ? payload.paths.filter(Boolean) : [];
          void window.__lumeExternalDrag?.drop(target, paths);
        }
      });
    }
  } catch {}
})();
