(function (root) {
  const SUPPORTED_PREFS = new Set(['zh-CN', 'en-US', 'system']);

  function normalizeLanguagePref(value) {
    return SUPPORTED_PREFS.has(value) ? value : 'zh-CN';
  }

  function resolveLocale(pref, navLang) {
    const clean = normalizeLanguagePref(pref);
    if (clean === 'zh-CN' || clean === 'en-US') return clean;
    const raw = typeof navLang === 'string'
      ? navLang
      : (typeof navigator !== 'undefined' ? (navigator.language || '') : '');
    return /^zh\b/i.test(raw.trim()) ? 'zh-CN' : 'en-US';
  }

  const STRINGS = {
    'zh-CN': {
      'dock.apps': '全部应用',
      'dock.recycleBin': '回收站',
      'dock.recycleBinCount': '回收站（{count}）',
      'dock.settings': '设置',
      'dock.separator': '分隔线',
      'dock.dropHint': '释放以添加到程序坞',
      'dock.dropTrash': '释放以移入回收站',
      'dock.dropOpenWith': '用 {name} 打开',
      'dock.dropAddGroup': '释放以添加到分组“{name}”',
      'dock.openAppsAria': '打开全部应用',
      'dock.openSettingsAria': '打开设置',
      'dock.openRecycleAria': '打开回收站',
      'dock.openRecycleCountAria': '打开回收站（{count} 项）',
      'dock.openItemAria': '打开 {name}',
      'dock.openGroupAria': '打开分组 {name}',
      'dock.switchRunningAria': '切换到 {name}（{count} 个窗口）',
      'dock.statusPinned': '已固定 {count} 个应用',
      'stack.folder': '文件夹',
      'stack.empty': '这个文件夹目前是空的',
      'stack.count': '{total} 项',
      'stack.truncated': '显示前 {shown} / {total} 项',
      'group.title': '应用分组',
      'group.count': '{count} 个应用',
      'group.manageSub': '{count} 个应用 · 应用分组',
      'group.dialogCreate': '新建应用分组',
      'group.dialogCreateMove': '新建分组并移入',
      'group.dialogRename': '重命名应用分组',
      'group.ejectTitle': '移出到主程序坞',
      'group.addHeading': '添加到分组“{name}”',
      'group.addSubmit': '添加到分组',
      'add.heading': '添加一个入口',
      'add.submit': '添加到程序坞',
      'profile.dialogCreate': '新建场景',
      'profile.dialogRename': '重命名场景',
      'manage.separatorSub': '拖动调整分组位置',
      'manage.pendingTarget': '等待设置打开位置',
      'manage.rename': '重命名',
      'manage.ungroup': '解散',
      'manage.icon': '图标',
      'display.primary': '主显示器',
      'display.cursor': '跟随鼠标所在显示器',
      'display.all': '全部显示器（每屏独立显示）',
      'toast.languageChanged': '已切换界面语言为简体中文',
      'toast.switchedProfile': '已切换场景：{name}',
      'toast.createdGroup': '已创建分组“{name}”',
      'toast.movedToGroup': '已将 {item} 移入分组“{group}”',
      'toast.ejectedFromGroup': '已将 {name} 移出到程序坞',
      'toast.ungrouped': '已解散分组“{name}”，{count} 个应用已放回程序坞',
      'toast.ungroupedEmpty': '已解散空分组“{name}”',
      'toast.taskbarHidden': '已自动隐藏 Windows 任务栏（退出后将自动恢复）',
      'toast.taskbarRestored': '已恢复 Windows 任务栏原状态',
      'toast.recycleEmptied': '回收站已清空',
      'toast.configExported': '配置已导出',
      'toast.diagnosticsExported': '诊断报告已导出（已脱敏，未上传）',
      'toast.upToDate': '当前已是最新版本',
      'toast.slotShortcutSet': '已启用数字快捷键：{label}',
      'toast.slotShortcutOff': '已关闭数字键切换应用快捷键',
      'update.metaInstaller': '安装版静默覆盖 · {size} · SHA-256 校验',
      'update.metaPortable': '便携版原地替换 · {size} · SHA-256 校验',
      'update.later': '稍后再说',
      'update.cancelDownload': '取消下载',
      'update.installNow': '一键更新并重启',
      'update.installing': '正在更新…',
      'update.retry': '重试更新',
      'update.buttonAvailable': '更新 v{version}',
      'update.buttonManual': '下载 v{version} ↗',
    },
    'en-US': {
      'dock.apps': 'All Apps',
      'dock.recycleBin': 'Recycle Bin',
      'dock.recycleBinCount': 'Recycle Bin ({count})',
      'dock.settings': 'Settings',
      'dock.separator': 'Separator',
      'dock.dropHint': 'Drop to pin to Dock',
      'dock.dropTrash': 'Drop to move to Recycle Bin',
      'dock.dropOpenWith': 'Open with {name}',
      'dock.dropAddGroup': 'Drop to add to group "{name}"',
      'dock.openAppsAria': 'Open All Apps',
      'dock.openSettingsAria': 'Open Settings',
      'dock.openRecycleAria': 'Open Recycle Bin',
      'dock.openRecycleCountAria': 'Open Recycle Bin ({count} items)',
      'dock.openItemAria': 'Open {name}',
      'dock.openGroupAria': 'Open group {name}',
      'dock.switchRunningAria': 'Switch to {name} ({count} windows)',
      'dock.statusPinned': '{count} pinned',
      'stack.folder': 'Folder',
      'stack.empty': 'This folder is empty',
      'stack.count': '{total} items',
      'stack.truncated': 'Showing {shown} of {total}',
      'group.title': 'App Group',
      'group.count': '{count} apps',
      'group.manageSub': '{count} apps · App Group',
      'group.dialogCreate': 'New App Group',
      'group.dialogCreateMove': 'New Group & Move',
      'group.dialogRename': 'Rename App Group',
      'group.ejectTitle': 'Move back to Dock',
      'group.addHeading': 'Add to "{name}"',
      'group.addSubmit': 'Add to Group',
      'add.heading': 'Add Shortcut',
      'add.submit': 'Add to Dock',
      'profile.dialogCreate': 'New Profile',
      'profile.dialogRename': 'Rename Profile',
      'manage.separatorSub': 'Drag to reorder divider',
      'manage.pendingTarget': 'Target not set yet',
      'manage.rename': 'Rename',
      'manage.ungroup': 'Ungroup',
      'manage.icon': 'Icon',
      'display.primary': 'Primary Display',
      'display.cursor': 'Follow Cursor Display',
      'display.all': 'All Displays (Independent Docks)',
      'toast.languageChanged': 'Language switched to English',
      'toast.switchedProfile': 'Switched profile: {name}',
      'toast.createdGroup': 'Created group "{name}"',
      'toast.movedToGroup': 'Moved {item} to "{group}"',
      'toast.ejectedFromGroup': 'Moved {name} back to Dock',
      'toast.ungrouped': 'Ungrouped "{name}" ({count} apps returned to Dock)',
      'toast.ungroupedEmpty': 'Removed empty group "{name}"',
      'toast.taskbarHidden': 'Windows taskbar auto-hidden (restores on exit)',
      'toast.taskbarRestored': 'Restored original Windows taskbar state',
      'toast.recycleEmptied': 'Recycle Bin emptied',
      'toast.configExported': 'Configuration exported',
      'toast.diagnosticsExported': 'Diagnostics exported (redacted, offline)',
      'toast.upToDate': 'Lume Dock is up to date',
      'toast.slotShortcutSet': 'App slot shortcuts enabled: {label}',
      'toast.slotShortcutOff': 'App slot shortcuts disabled',
      'update.metaInstaller': 'Silent installer update · {size} · SHA-256 verified',
      'update.metaPortable': 'In-place portable update · {size} · SHA-256 verified',
      'update.later': 'Later',
      'update.cancelDownload': 'Cancel',
      'update.installNow': 'Update & Restart',
      'update.installing': 'Updating…',
      'update.retry': 'Retry Update',
      'update.buttonAvailable': 'Update v{version}',
      'update.buttonManual': 'Download v{version} ↗',
    },
  };

  // Static DOM selector -> English translation rules. Original Chinese text is snapshotted
  // automatically on first pass so switching back to zh-CN restores exact original wording.
  const EN_TEXT_RULES = [
    ['#settingsPanel .panel-header h1', 'Dock Settings'],
    ['.settings-drag-hint', 'Drag title bar to move · Changes preview live'],
    ['#folderStackBack', '‹ Back'],
    ['[data-stack-view="grid"]', 'Grid'],
    ['[data-stack-view="list"]', 'List'],
    ['[data-stack-sort="recent"]', 'Recent'],
    ['[data-stack-sort="name"]', 'Name'],
    ['#folderStackOpenExplorer', 'Open Folder'],
    ['#groupPopoverAdd', '+ Add App'],
    ['#groupPopoverRename', 'Rename'],
    ['#groupPopoverUngroup', 'Ungroup'],
    ['#groupPopoverEmpty', 'This group is empty. Click "+ Add App" or right-click a Dock icon to move it here.'],
    ['#launcherTitle', 'All Apps'],
    ['.launcher-search kbd', 'Enter to open'],
    ['[data-filter="all"]', 'All'],
    ['[data-filter="pinned"]', 'Pinned'],
    ['[data-filter="recent"]', 'Recent'],
    ['#refreshApps', 'Refresh'],
    ['#launcherAdd', '+ Add Manually'],
    ['.launcher-bottom span:first-child', 'Click to open · ☆ Pin · Right-click icon'],
    ['.launcher-bottom span:last-child', 'Esc to close'],
    ['#dockSizeTitle', 'Dock Size'],
    ['#compactDockSize', '14" Compact'],
    ['#resetDockSize', 'Reset'],
    ['#presetTitle', 'Appearance Presets'],
    ['[data-preset="macos-dark"] span:last-child', 'Dark Slate'],
    ['[data-preset="macos-light"] span:last-child', 'Silver Light'],
    ['[data-preset="liquid-glass"] span:last-child', 'Liquid Glass'],
    ['[data-preset="aurora-glass"] span:last-child', 'Aurora Liquid'],
    ['[data-preset="crisp-contrast"] span:last-child', 'Crisp Contrast'],
    ['[data-preset="floating-reflection"] span:last-child', 'Floating Reflection'],
    ['#materialTitle', 'Glass Dock & Effects'],
    ['#clickEffectSelect option[value="bounce"]', 'Classic Bounce'],
    ['#clickEffectSelect option[value="ripple"]', 'Water Ripple'],
    ['#clickEffectSelect option[value="jelly"]', 'Jelly Spring'],
    ['#clickEffectSelect option[value="glow"]', 'Glow Pulse'],
    ['#clickEffectSelect option[value="off"]', 'Off'],
    ['#launcherStyleTitle', 'All Apps & Launchpad'],
    ['#resetLauncherStyle', 'Reset'],
    ['#launcherModeSelect option[value="panel"]', 'Floating Panel'],
    ['#launcherModeSelect option[value="fullscreen"]', 'Fullscreen Launchpad (macOS Style)'],
    ['#launcherGridModeSelect option[value="auto"]', 'Auto-Fit Display Aspect Ratio'],
    ['#launcherGridModeSelect option[value="custom"]', 'Custom Columns & Rows'],
    ['#editLyricsButton', 'Edit Lyrics'],
    ['#legacyMigrationBanner strong', 'Legacy Electron Config Detected'],
    ['#runLegacyMigrationBtn', 'Migrate Now'],
    ['#dismissLegacyBannerBtn', 'Later'],
    ['#addProfileButton', '+ New Profile'],
    ['#renameProfileButton', 'Rename'],
    ['#deleteProfileButton', 'Delete'],
    ['#importTaskbarButton', 'Import Taskbar'],
    ['#importButton', 'Rescan Desktop'],
    ['#exportConfigButton', 'Export'],
    ['#importConfigButton', 'Import'],
    ['#addGroupButton', '+ App Group'],
    ['#addSeparator', '+ Divider'],
    ['#addButton', '+ Add'],
    ['#sponsorButton', 'Support Author'],
    ['#migrateLegacyButton', 'Migrate Legacy'],
    ['#checkUpdateButton', 'Check Updates'],
    ['#exportDiagnosticsButton', 'Diagnostics'],
    ['#quitButton', 'Quit Lume Dock'],
    ['#sponsorDialogTitle', 'Support Lume Dock'],
    ['#sponsorDialogDesc', 'Lume Dock is free and open-source. If it makes your Windows desktop calmer and faster, feel free to buy the author a coffee.'],
    ['#sponsorWechatHint', 'Scan with WeChat'],
    ['#sponsorAlipayHint', 'Scan with Alipay'],
    ['#sponsorDialogNote', 'Completely voluntary — all features stay free forever. Thank you!'],
    ['#updateDialogTitle', 'Update Available'],
    ['#updateManualButton', 'Download in Browser ↗'],
    ['#updateCancelButton', 'Later'],
    ['#updateInstallButton', 'Update & Restart'],
    ['#pickFileButton', 'Choose App / Shortcut'],
    ['#pickFolderButton', 'Choose Folder'],
    ['.picker-hint', 'Or type a local path or https:// URL directly'],
    ['#resetCustomIcon', 'Restore Default'],
    ['#chooseCustomIcon', 'Choose Image…'],
    ['#iconDialogTitle', 'Custom Icon'],
    ['#iconDialogCopy', 'Choose a PNG, JPG, or ICO image (square with transparency recommended). Saved inside your config.'],
    ['.icon-dialog-hint', 'Saved immediately and synced across Dock & All Apps.'],
    ['#bluetoothStatus', 'Bluetooth'],
    ['#displayStatus', 'Display'],
    ['#soundStatus', '⌁ Audio'],
    ['#trayProxyBtn', '⌃ Tray'],
    ['#taskViewStatus', '⧉ Desktops'],
    ['#winxStatus', '⊞ System'],
    ['#tbLauncherBtn', 'Launchpad'],
    ['#tbTaskViewBtn', 'Desktops'],
    ['#trayProxyTitle', 'Background Tray Apps'],
    ['#trayProxyHint', 'Left-click to activate · Right-click for app menu · Synced to top bar'],
    ['#trayProxyPromote', 'Show Hidden Icons'],
    ['#trayProxyRefresh', 'Refresh'],
    ['#trayProxyOverflow', 'System Overflow'],
    ['#wifiListHeading', 'Nearby Networks'],
    ['#wifiDisconnectBtn', 'Disconnect'],
    ['#wifiQuickSettingsBtn', 'Quick Settings (Win+A)'],
    ['#wifiOpenSettingsBtn', 'Wi-Fi Settings…'],
    ['#wallpaperAccentBtn', 'From Wallpaper'],
    ['#toggleSystemThemeBtn', 'Toggle OS Theme'],
    ['#calTodayBtn', 'Today'],
    ['#calOpenSettingsBtn', 'Date Settings'],
    ['#calFooterHint', 'Lunar & Holidays'],
    ['#volFlyoutTitle', 'System Volume'],
    ['#volHint', 'Drag slider or scroll wheel'],
    ['#volOpenSettingsBtn', 'Sound Settings'],
    ['#perfFlyoutTitle', 'System Performance'],
    ['#perfOpenTaskMgrBtn', 'Task Manager'],
    ['#copyThemeCodeBtn', 'Copy Theme Code'],
    ['#importThemeCodeBtn', 'Import Theme Code'],
    ['#themeCodeDialogTitle', 'Import Theme Share Code'],
    ['#applyThemeCodeBtn', 'Apply Theme'],
    ['#addClockWidgetBtn', '+ Live Clock'],
    ['#addMediaDiscBtn', '+ Media Disc'],
    ['#taskbarModeSelect option[value="off"]', 'Keep Native Taskbar'],
    ['#taskbarModeSelect option[value="auto-hide"]', 'Auto-Hide (Edge Reveal)'],
    ['#taskbarModeSelect option[value="full-hide"]', 'Full Hide (No Edge Conflict)'],
    ['#themeSelect option[value="system"]', 'Follow System'],
    ['#themeSelect option[value="light"]', 'Light'],
    ['#themeSelect option[value="dark"]', 'Dark'],
    ['#languageSelect option[value="system"]', 'Follow System'],
    ['#nativeBackdropSelect option[value="mica"]', 'Mica (Win11)'],
    ['#nativeBackdropSelect option[value="acrylic"]', 'Acrylic (Win11)'],
    ['#nativeBackdropSelect option[value="none"]', 'Solid Opaque'],
    ['#dockPositionSelect option[value="bottom"]', 'Bottom (Horizontal)'],
    ['#dockPositionSelect option[value="top"]', 'Top (Horizontal)'],
    ['#dockPositionSelect option[value="left"]', 'Left (Vertical)'],
    ['#dockPositionSelect option[value="right"]', 'Right (Vertical)'],
    ['#hoverEffectSelect option[value="magnify"]', 'Wave Magnification (macOS)'],
    ['#hoverEffectSelect option[value="lift"]', 'Gentle Lift (No Neighbor Push)'],
    ['#hoverEffectSelect option[value="glow"]', 'Accent Glow Highlight'],
    ['#hoverEffectSelect option[value="none"]', 'Off'],
    ['#launcherShortcutSelect option[value=""]', 'Disabled'],
    ['#recordShortcutButton', 'Record'],
    ['#slotShortcutModeSelect option[value="off"]', 'Off'],
    ['#slotShortcutModeSelect option[value="alt"]', 'Alt + 1~9'],
    ['#slotShortcutModeSelect option[value="ctrl-alt"]', 'Ctrl + Alt + 1~9'],
    ['#slotShortcutModeSelect option[value="win"]', 'Win + 1~9 (Experimental Taskbar Override)'],
    ['#bossKeySelect option[value=""]', 'Off'],
    ['#iconShapeSelect option[value="original"]', 'Original Shape'],
    ['#iconShapeSelect option[value="squircle"]', 'Uniform Squircle'],
    ['#iconShapeSelect option[value="circle"]', 'Uniform Circle'],
    ['#clickSoundSelect option[value="off"]', 'Muted'],
    ['#clickSoundSelect option[value="bubble"]', 'Soft Bubble'],
    ['#clickSoundSelect option[value="wood"]', 'Warm Wood Tap'],
    ['#clickSoundSelect option[value="click"]', 'Crisp Click'],
    ['#clearClipboardBtn', 'Clear'],
    ['#importIconPackBtn', 'Import Icon Pack'],
    ['#addSystemActionSelect option[value=""]', '+ System Action'],
    ['#addSystemActionSelect option[value="lock"]', 'Lock Screen'],
    ['#addSystemActionSelect option[value="screenshot"]', 'Screenshot'],
    ['#addSystemActionSelect option[value="show-desktop"]', 'Show Desktop'],
    ['#addSystemActionSelect option[value="task-view"]', 'Task View'],
    ['#addSystemActionSelect option[value="toggle-mute"]', 'Toggle Mute'],
    ['#addSystemActionSelect option[value="toggle-theme"]', 'Light / Dark Theme'],
    ['#addSystemActionSelect option[value="keep-awake"]', 'Keep Awake (Caffeine)'],
    ['#addSystemActionSelect option[value="color-picker"]', 'Screen Color Picker'],
    ['#addSystemActionSelect option[value="pomodoro"]', 'Pomodoro Focus Timer'],
    ['#addSystemActionSelect option[value="notes"]', 'Quick Notes'],
    ['#addSystemActionSelect option[value="sleep"]', 'Sleep PC'],
    ['#screenColorPickerBtn', 'Pick Screen Color'],
    ['#focusHubTitle', 'Focus & Notes'],
    ['#focusTabPomo', '🍅 Timer'],
    ['#focusTabNotes', '📝 Notes'],
    ['#pomoResetBtn', 'Reset'],
    ['#clearDoneNotesBtn', 'Clear Done'],
    ['#eyedropperTitle', 'Screen Eyedropper'],
    ['#eyedropperLockBtn', 'Copy #HEX'],
    ['#eyedropperApplyAccentBtn', 'Set Accent'],
    ['#glassTextureSelect option[value="none"]', 'Native Frosted Glass'],
    ['#glassTextureSelect option[value="aurora"]', 'Aurora Gradient'],
    ['#glassTextureSelect option[value="sunset"]', 'Warm Sunset'],
    ['#glassTextureSelect option[value="ocean"]', 'Deep Ocean'],
    ['#glassTextureSelect option[value="cyber"]', 'Cyber Neon Grid'],
    ['#glassTextureSelect option[value="paper"]', 'Warm Paper Grain'],
    ['#glassTextureSelect option[value="custom"]', 'Custom 2-Color Gradient'],
    ['[data-preset="minimal-clear"] span:last-child', 'Minimal Clear'],
    ['[data-preset="cyber-neon"] span:last-child', 'Cyber Neon'],
    ['[data-preset="warm-paper"] span:last-child', 'Warm Paper'],
    ['[data-preset="deep-ocean"] span:last-child', 'Deep Ocean'],
    ['#volFlyoutTitle', 'Control Center'],
    ['#ccBtTitle', 'Bluetooth'],
    ['#ccBrightnessLabel', 'Display'],
    ['#ccSoundLabel', 'Sound'],
    ['#ccTileAwake small', 'Awake'],
    ['#ccTileTheme small', 'Theme'],
    ['#ccTileScreenshot small', 'Capture'],
    ['#ccTileEyedropper small', 'Color'],
    ['#ccFocusLabel', 'Focus'],
    ['#ccQuickSettingsLabel', 'Quick Panel'],
    ['#ccOpenSettingsBtn', 'Dock Settings'],
    ['#ccShutdownLabel', 'Auto Shutdown'],
    ['#ccShutdownCancelBtn', 'Cancel'],
    ['#ccMixerTitle', '🎚 App Volume Mixer'],
    ['#addWebShortcutBtn', '+ Web App'],
    ['#exportConfigButton', 'Full Backup'],
    ['#importConfigButton', 'Restore Backup'],
    ['#weatherFetchNowBtn', 'Fetch'],
    ['#weatherRefreshBtn', 'Refresh'],
    ['#weatherConfigBtn', 'Change City'],
    ['#resetAllCustomIconsBtn', 'Reset Icons'],
    ['#profileRuleLabel', 'Auto-switch triggers for current profile (comma-separated process or title keywords)'],
  ];

  // Setting row labels mapped by control ID for crisp two-line (strong + small) translation
  const EN_SETTING_ROWS = [
    ['desktopOnlyToggle', 'Desktop Only (Never Cover Apps)', 'Show Dock & Top Bar only on the desktop (Win+D or all apps minimized); never pop up over browsers or fullscreen videos'],
    ['autoHideToggle', 'Auto-Hide Dock', 'Reveal when pointer touches the screen edge'],
    ['dodgeWindowToggle', 'Smart Window Dodge', 'Hide only when a window overlaps the Dock; stay visible on empty desktop'],
    ['launchToggle', 'Launch at Startup', 'Start automatically when signing in to Windows'],
    ['magnifyToggle', 'Icon Magnification', 'Smoothly magnify icons on hover'],
    ['hoverEffectSelect', 'Hover Animation Style', 'Choose wave magnification, gentle lift, accent glow, or off'],
    ['topBarToggle', 'Standalone Top Status Bar', 'Show a minimal macOS-style bar across the top of the screen (auto-hides in fullscreen games)'],
    ['dynamicIconsToggle', 'Dynamic Live Icons', 'Show live weekday/date on Calendar, moving hands on Clock, and spinning vinyl on Media Disc'],
    ['wheelSwitchDesktopToggle', 'Scroll Empty Dock to Switch Virtual Desktops', 'Scroll mouse wheel on empty Dock space to switch Windows virtual desktops (Ctrl+Win+Left/Right)'],
    ['runningIndicatorsToggle', 'Running Indicators', 'Show indicator dots under active desktop apps'],
    ['notificationBadgesToggle', 'Unread Badges & Flash Alerts', 'Show red notification badge when apps like WeChat/QQ/Discord flash or have unread counts'],
    ['showRunningAppsToggle', 'Show Unpinned Running Apps', 'List open unpinned apps dynamically on the right side of the Dock'],
    ['showRemovableDrivesToggle', 'Show Removable USB Drives', 'Show plugged-in USB drives on the Dock; click to open, right-click to eject safely'],
    ['windowFocusOnClickToggle', 'Click Icon to Switch Windows', 'Focus, minimize, or cycle open windows (Shift/middle-click for new window; scroll wheel on icon to cycle)'],
    ['hideOnFullscreenToggle', 'Auto-Hide in Fullscreen', 'Hide automatically when a fullscreen game or video runs on this monitor'],
    ['taskbarModeSelect', 'Hide Windows Taskbar', 'Auto-hide or fully hide the native taskbar without edge conflicts (auto-restores on exit)'],
    ['displayModeSelect', 'Dock Monitor', 'Primary display, specific monitor, follow cursor, or independent Dock on all displays'],
    ['dockPositionSelect', 'Dock Position', 'Horizontal at bottom, or vertical on left/right edge'],
    ['launcherShortcutSelect', 'Launcher Shortcut', 'Open All Apps from anywhere using a preset or custom key combo'],
    ['slotShortcutModeSelect', 'Number Key App Switcher', 'Launch or focus the first 9 pinned Dock apps (Win + 1~9 overrides Windows taskbar experimentally)'],
    ['bossKeySelect', 'Global Boss Key (Instant Hide)', 'Instantly hide or restore Dock & Top Bar from anywhere'],
    ['themeSelect', 'Theme', 'Light, dark, or match Windows appearance'],
    ['languageSelect', 'Language', 'Switch between Simplified Chinese, English, or follow system'],
    ['nativeBackdropSelect', 'Settings Window Backdrop', 'Enable native Windows 11 Mica or Acrylic backdrop'],
    ['recycleBinToggle', 'Show Recycle Bin', 'Click to open, drag files to delete, right-click to empty'],
    ['hideDockBackgroundToggle', 'Hide Dock Background (Floating)', 'Remove the glass pill background and borders so icons float cleanly over wallpaper'],
    ['iconReflectionToggle', 'App Icon Reflection', 'Render a soft live mirror reflection beneath horizontal Dock icons'],
    ['clickEffectSelect', 'Icon Click Animation', 'Choose click feedback animation when launching or switching apps'],
    ['iconShapeSelect', 'Uniform Icon Shape', 'Unify icon masks into macOS squircle or clean circle (off by default)'],
    ['clickSoundSelect', 'Click Sound FX (0KB Synth)', 'Subtle synthesized Web Audio click feedback with zero audio files (off by default)'],
    ['liquidGlassToggle', 'Liquid Glass Specular Refraction', 'Enable translucent double-rim optical highlight & hover droplet glow'],
    ['glassTextureSelect', 'Dock Gradient & Texture Slot', 'Overlay 0KB CSS gradients, cyber grid, warm paper grain, or custom 2-color gradient'],
    ['systemInfoToggle', 'Show System Status Bar', 'Display clock, battery, Wi-Fi, Bluetooth, display, and audio chips (scroll audio to adjust volume, middle-click to mute)'],
    ['showSystemMonitorToggle', 'Show Live Network & CPU/RAM', 'Display live download/upload speed and CPU/RAM usage above Dock (click for Task Manager)'],
    ['showWeatherToggle', 'Show Minimal Weather Capsule (On-Demand)', 'Off by default with zero network traffic; fetches weather every 30 min via Open-Meteo once a city is set'],
    ['lyricsToggle', 'Show Status Lyrics', 'Display custom scrolling lyrics above the Dock'],
    ['mediaBarToggle', 'Show Now Playing (SMTC)', 'Display live Windows media track and playback controls'],
    ['desktopIntegrationToggle', 'Desktop Context Menu', 'Right-click desktop shortcuts to collect into Lume Dock'],
    ['trashCollectedShortcutsToggle', 'Clean Desktop Shortcut After Collecting', 'Move original desktop shortcut to Recycle Bin after collecting (off by default)'],
    ['launcherModeSelect', 'Launcher Presentation', 'Fullscreen Launchpad fills the screen with aspect-ratio grid & pagination'],
    ['launcherGridModeSelect', 'Fullscreen Grid Layout', 'Automatically divide the screen by its display aspect ratio or set custom rows/columns'],
    ['clipboardHistoryToggle', 'In-Memory Clipboard History', 'Off by default; keeps last 30 plain-text items in RAM only, skips password managers (type cb in Launcher)'],
    ['autoProfileSwitchToggle', 'Auto-Switch Profile by Active App', 'Automatically switch profile when foreground app matches rules below (30s cooldown after manual switch)'],
  ];

  const EN_SECTION_HEADINGS = [
    ['外观与行为', 'Appearance & Behavior'],
    ['调整程序坞在桌面上的存在方式', 'Control how Lume Dock behaves on your desktop'],
    ['一键切换成套磨砂与主题，仍可继续微调', 'One-click theme & glass presets, still fully customizable'],
    ['调节透明浮空、应用倒影、点击动效与磨砂光影质感', 'Configure floating frameless mode, icon reflections, click effects, and glass shading'],
    ['支持悬浮面板与 macOS 风格全屏启动台（按屏幕比例自动分格 + 20%–80% 格内图标缩放）', 'Switch between Floating Panel and macOS-style Fullscreen Launchpad (aspect-ratio grid + 20%–80% icon scale)'],
    ['强调色', 'Accent Color'],
    ['场景模式', 'Dock Profiles'],
    ['按工作 / 游戏 / 日常一键切换整套固定应用（右键设置图标也可快速切换）', 'Switch pinned app sets for Work / Gaming / Daily (also via right-click Settings)'],
    ['固定应用', 'Pinned Apps'],
    ['拖动图标调整顺序，或移除不常用的入口', 'Drag items to reorder, group, or remove entries'],
    ['更改会自动保存在这台电脑上', 'Changes are saved automatically on this PC'],
  ];

  const EN_PLACEHOLDERS = [
    ['#appSearch', 'Search apps, commands, or math (e.g. 12*8)…'],
    ['#profileNameInput', 'e.g. Work, Gaming, Studio'],
    ['#groupNameInput', 'e.g. Office, Dev Tools, Design'],
    ['#addForm input[name="name"]', 'e.g. Work Folder'],
    ['#addForm input[name="target"]', 'Local path or https:// URL'],
  ];

  let currentLocale = 'zh-CN';

  function swapText(el, enText, isEn) {
    if (!el) return;
    if (el.dataset.i18nZh === undefined) el.dataset.i18nZh = el.textContent;
    el.textContent = isEn ? enText : el.dataset.i18nZh;
  }

  function swapPlaceholder(el, enText, isEn) {
    if (!el) return;
    if (el.dataset.i18nPhZh === undefined) el.dataset.i18nPhZh = el.getAttribute('placeholder') || '';
    el.setAttribute('placeholder', isEn ? enText : el.dataset.i18nPhZh);
  }

  function applyDOM(locale, doc = typeof document !== 'undefined' ? document : null) {
    const resolved = resolveLocale(locale);
    currentLocale = resolved;
    if (!doc) return resolved;
    const isEn = resolved === 'en-US';
    if (doc.documentElement) doc.documentElement.lang = resolved;

    for (const [selector, enText] of EN_TEXT_RULES) {
      swapText(doc.querySelector(selector), enText, isEn);
    }

    for (const [controlId, titleEn, descEn] of EN_SETTING_ROWS) {
      const ctrl = doc.getElementById(controlId);
      const row = ctrl?.closest?.('.setting-row');
      if (!row) continue;
      swapText(row.querySelector('strong'), titleEn, isEn);
      const descEl = row.querySelector('small');
      if (descEl && !['desktopIntegrationHint', 'hideTaskbarHint'].includes(descEl.id)) {
        swapText(descEl, descEn, isEn);
      }
    }

    const headingMap = new Map(EN_SECTION_HEADINGS);
    doc.querySelectorAll('.section-title, .section-description').forEach((el) => {
      if (el.dataset.i18nZh === undefined) el.dataset.i18nZh = el.textContent.trim();
      const en = headingMap.get(el.dataset.i18nZh);
      if (en) el.textContent = isEn ? en : el.dataset.i18nZh;
    });

    const storageNote = doc.querySelector('.storage-note');
    if (storageNote) {
      const textNode = [...storageNote.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      if (textNode) {
        if (storageNote.dataset.i18nZh === undefined) storageNote.dataset.i18nZh = textNode.textContent;
        textNode.textContent = isEn ? 'Changes are saved automatically on this PC' : storageNote.dataset.i18nZh;
      }
    }

    for (const [selector, enPh] of EN_PLACEHOLDERS) {
      swapPlaceholder(doc.querySelector(selector), enPh, isEn);
    }

    // Launcher category buttons preserve their nested <span data-kind-count>
    for (const [kind, enLabel] of [['apps', 'Apps '], ['shortcuts', 'Shortcuts ']]) {
      const btn = doc.querySelector(`.launcher-kind[data-kind="${kind}"]`);
      if (!btn) continue;
      const tn = [...btn.childNodes].find((n) => n.nodeType === 3);
      if (tn) {
        if (btn.dataset.i18nZh === undefined) btn.dataset.i18nZh = tn.textContent;
        tn.textContent = isEn ? enLabel : btn.dataset.i18nZh;
      }
    }

    // Sponsor card labels preserve their colored indicator dot <span class="sponsor-dot">
    for (const [sel, enLabel] of [['#sponsorWechatLabel', 'WeChat Pay'], ['#sponsorAlipayLabel', 'Alipay']]) {
      const el = doc.querySelector(sel);
      if (!el) continue;
      const tn = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      if (tn) {
        if (el.dataset.i18nZh === undefined) el.dataset.i18nZh = tn.textContent;
        tn.textContent = isEn ? enLabel : el.dataset.i18nZh;
      }
    }

    return resolved;
  }

  function t(key, vars = {}, locale = currentLocale) {
    const resolved = resolveLocale(locale);
    const table = STRINGS[resolved] || STRINGS['zh-CN'];
    let template = table[key] ?? STRINGS['zh-CN'][key] ?? key;
    for (const [k, v] of Object.entries(vars || {})) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
    return template;
  }

  const api = {
    normalizeLanguagePref,
    resolveLocale,
    applyDOM,
    t,
    getLocale: () => currentLocale,
    STRINGS,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.lumeI18n = api;
})(typeof window !== 'undefined' ? window : globalThis);
