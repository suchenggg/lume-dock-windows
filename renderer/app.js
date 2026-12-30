const STORAGE_KEY = 'lume-dock-items-v1';
const SETTINGS_KEY = 'lume-dock-settings-v1';
const DISMISSED_KEY = 'lume-dock-dismissed-v1';
const RECENT_KEY = 'lume-dock-recent-v1';
const LIBRARY_KEY = 'lume-dock-library-v1';
const PROFILES_KEY = 'lume-dock-profiles-v1';
const MIGRATION_DISMISSED_KEY = 'lume-dock-migration-dismissed-v1';
const TASKBAR_IMPORTED_KEY = 'lume-dock-taskbar-imported-v1';
const WELCOME_TASKBAR_DISMISSED_KEY = 'lume-dock-welcome-taskbar-v1';

const defaults = [
  { id: 'browser', name: '浏览器', target: 'https://www.bing.com', glyph: '⌁', color: 'blue', pinned: true },
  { id: 'files', name: '文件', target: '', glyph: '▰', color: 'amber', pinned: true },
  { id: 'terminal', name: '终端', target: 'wt.exe', glyph: '>_', color: 'mint', pinned: true },
  { id: 'music', name: '音乐', target: '', glyph: '♪', color: 'rose', pinned: true },
  { id: 'notes', name: '便签', target: '', glyph: 'N', color: 'amber', pinned: true },
  { id: 'calendar', name: '日历', target: '', glyph: '31', color: 'blue', pinned: true },
  { id: 'downloads', name: '下载', target: '', glyph: '↓', color: 'mint', pinned: true },
];

const colorMap = {
  amber: ['oklch(0.27 0.055 77)', 'oklch(0.83 0.14 77)'],
  blue: ['oklch(0.23 0.055 237)', 'oklch(0.8 0.13 220)'],
  mint: ['oklch(0.24 0.06 160)', 'oklch(0.82 0.13 160)'],
  rose: ['oklch(0.27 0.065 15)', 'oklch(0.82 0.14 18)'],
};

const allowedColors = new Set(Object.keys(colorMap));
const allowedThemes = new Set(['system', 'light', 'dark']);
const defaultSettings = {
  desktopOnly: true, autoHide: false, dodgeWindow: false, hideTaskbar: false, taskbarMode: 'off', launch: false, magnify: true, systemInfo: false, showSystemMonitor: false, theme: 'dark',
  language: 'zh-CN',
  nativeBackdrop: 'mica', folderStackView: 'grid',
  displayMode: 'primary', dockPosition: 'bottom', launcherShortcut: 'CommandOrControl+Alt+Space', bossKey: '', slotShortcutMode: 'off',
  trashCollectedShortcuts: false,
  lyricsBar: false, lyricsTitle: '', lyricsArtist: '', lyricsText: '', lyricsAutoPlay: true, lyricsInterval: 4,
  mediaBar: false,
  showRecycleBin: true, runningIndicators: true, notificationBadges: true, showRunningApps: true, showRemovableDrives: true, windowFocusOnClick: true, hideOnFullscreen: true,
  accentColor: '#0A84FF', iconSize: 64, iconGap: 4, dockWidth: 56, magnifyScale: 162, dockBottomGap: 8,
  glassStyle: 'classic', glassRadius: 22, glassOpacity: 35, glassBlur: 28, glassHighlight: 65, glassShadow: 24,
  glassTexture: 'none', dockGradStart: '#38BDF8', dockGradEnd: '#A855F7', dockGradAngle: 135,
  hideDockBackground: false, iconReflection: false, reflectionOpacity: 38, clickEffect: 'bounce', clickSound: 'off', iconShape: 'original', hoverEffect: 'magnify',
  topBar: false, dynamicIcons: true, wheelSwitchDesktop: false,
  showWeather: false, weatherCity: '', weatherUnit: 'c',
  clipboardHistory: false, customSearchEngines: '', quickBookmarks: '', quickSnippets: '', autoProfileSwitch: false,
  launcherWidth: 68, launcherHeight: 740, launcherOpacity: 94, launcherBlur: 36,
  launcherMode: 'panel', launcherGridMode: 'auto', launcherGridCols: 8, launcherGridRows: 5, launcherIconScale: 48,
};

function boundedString(value, max = 4096) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max) : '';
}

function safeTarget(value) {
  const target = boundedString(value, 4096);
  return target && !/^(?:javascript|data|vbscript):/i.test(target) ? target : '';
}

function normalizeItems(value, fallback = [], allowPlaceholders = false, limit = 500) {
  if (!Array.isArray(value)) return fallback;
  const seen = new Set();
  const ids = new Set();
  const normalized = value.filter((item) => item && typeof item === 'object').map((item, index) => {
    if (item.type === 'separator') {
      let id = boundedString(item.id, 120) || `separator-${Date.now()}-${index}`;
      if (ids.has(id)) id = `separator-${Date.now()}-${index}`;
      ids.add(id);
      return { id, type: 'separator', name: '分隔线' };
    }
    if (item.type === 'group') {
      const name = boundedString(item.name, 24) || '应用分组';
      let id = boundedString(item.id, 120) || `group-${Date.now()}-${index}`;
      if (ids.has(id)) id = `group-${Date.now()}-${index}`;
      ids.add(id);
      const childIds = new Set();
      const children = (Array.isArray(item.children) ? item.children : [])
        .filter((child) => child && typeof child === 'object' && child.type !== 'separator' && child.type !== 'group')
        .map((child, childIdx) => {
          const target = safeTarget(child.target);
          const cname = boundedString(child.name, 40);
          if (!target || !cname) return null;
          const key = targetKey(target);
          if (seen.has(key)) return null;
          seen.add(key);
          let cid = boundedString(child.id, 120) || `${id}-child-${childIdx}`;
          if (childIds.has(cid)) cid = `${id}-child-${childIdx}`;
          childIds.add(cid);
          return {
            id: cid,
            name: cname,
            target,
            glyph: boundedString(child.glyph || cname, 4),
            color: allowedColors.has(child.color) ? child.color : 'blue',
            pinned: true,
            ...(child.iconVersion === 2 && typeof child.icon === 'string' && child.icon.length <= 128 * 1024 && /^data:image\/png;base64,[a-z\d+/=]+$/i.test(child.icon) ? { icon: child.icon, iconVersion: 2 } : {}),
            ...(typeof child.collectedFrom === 'string' && safeTarget(child.collectedFrom) ? { collectedFrom: safeTarget(child.collectedFrom) } : {}),
          };
        })
        .filter(Boolean)
        .slice(0, 32);
      return { id, type: 'group', name, children };
    }
    const target = safeTarget(item.target);
    const name = boundedString(item.name, 40);
    const placeholder = allowPlaceholders && item.target === '' && defaults.some(entry => entry.id === item.id);
    if ((!target && !placeholder) || !name) return null;
    const key = target ? targetKey(target) : `placeholder:${item.id}`;
    if (seen.has(key)) return null;
    seen.add(key);
    let id = boundedString(item.id, 120) || `restored-${Date.now()}-${index}`;
    if (ids.has(id)) id = `restored-${Date.now()}-${index}`;
    ids.add(id);
    return {
      id,
      name, target, glyph: boundedString(item.glyph || name, 4),
      color: allowedColors.has(item.color) ? item.color : 'blue', pinned: true,
      // Pre-v2 native PNG caches lost alpha. Re-read them without removing pins.
      ...(item.iconVersion === 2 && typeof item.icon === 'string' && item.icon.length <= 128 * 1024 && /^data:image\/png;base64,[a-z\d+/=]+$/i.test(item.icon) ? { icon: item.icon, iconVersion: 2 } : {}),
      ...(typeof item.collectedFrom === 'string' && safeTarget(item.collectedFrom) ? { collectedFrom: safeTarget(item.collectedFrom) } : {}),
    };
  }).filter(Boolean);
  return normalized.slice(0, limit);
}

function flattenPinnedApps(list = items) {
  const flat = [];
  for (const item of list) {
    if (!item || item.type === 'separator') continue;
    if (item.type === 'group') {
      for (const child of item.children || []) flat.push(child);
    } else {
      flat.push(item);
    }
  }
  return flat;
}

function hasPinnedTarget(target, list = items) {
  const key = targetKey(target);
  return Boolean(key) && flattenPinnedApps(list).some(entry => entry.target && targetKey(entry.target) === key);
}

function normalizeSettings(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const result = { ...defaultSettings };
  for (const key of ['desktopOnly', 'autoHide', 'dodgeWindow', 'hideTaskbar', 'launch', 'magnify', 'systemInfo', 'showSystemMonitor', 'lyricsBar', 'lyricsAutoPlay', 'mediaBar', 'showRecycleBin', 'runningIndicators', 'notificationBadges', 'showRunningApps', 'showRemovableDrives', 'windowFocusOnClick', 'hideOnFullscreen', 'trashCollectedShortcuts']) result[key] = source[key] === undefined ? defaultSettings[key] : source[key] === true;
  result.theme = allowedThemes.has(source.theme) ? source.theme : defaultSettings.theme;
  result.glassStyle = source.glassStyle === 'liquid' ? 'liquid' : 'classic';
  result.language = ['zh-CN', 'en-US', 'system'].includes(source.language) ? source.language : defaultSettings.language;
  result.taskbarMode = ['off', 'auto-hide', 'full-hide'].includes(source.taskbarMode)
    ? source.taskbarMode
    : (result.hideTaskbar ? 'auto-hide' : 'off');
  result.hideTaskbar = result.taskbarMode !== 'off';
  result.nativeBackdrop = ['mica', 'acrylic', 'none'].includes(source.nativeBackdrop) ? source.nativeBackdrop : defaultSettings.nativeBackdrop;
  result.folderStackView = source.folderStackView === 'list' ? 'list' : 'grid';
  const rawDisplayMode = typeof source.displayMode === 'string' ? source.displayMode.trim() : '';
  result.displayMode = rawDisplayMode === 'primary' || rawDisplayMode === 'cursor' || rawDisplayMode === 'all' || /^id:-?\d{1,20}$/.test(rawDisplayMode)
    ? rawDisplayMode : defaultSettings.displayMode;
  result.dockPosition = ['bottom', 'top', 'left', 'right'].includes(source.dockPosition) ? source.dockPosition : defaultSettings.dockPosition;
  const rawShortcut = typeof source.launcherShortcut === 'string' ? source.launcherShortcut.trim() : undefined;
  result.launcherShortcut = rawShortcut === ''
    ? ''
    : (typeof rawShortcut === 'string' && /^(?:(?:CommandOrControl|Ctrl|Alt|Shift|Super)\+){1,3}(?:Space|Tab|[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(rawShortcut)
      ? rawShortcut : defaultSettings.launcherShortcut);
  const rawBossKey = typeof source.bossKey === 'string' ? source.bossKey.trim() : '';
  result.bossKey = /^(?:(?:CommandOrControl|Ctrl|Alt|Shift|Super)\+){1,3}(?:Space|Tab|[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(rawBossKey)
    ? rawBossKey : '';
  result.slotShortcutMode = ['off', 'alt', 'ctrl-alt', 'win'].includes(source.slotShortcutMode) ? source.slotShortcutMode : defaultSettings.slotShortcutMode;
  for (const key of ['lyricsTitle', 'lyricsArtist']) result[key] = boundedString(source[key], 80);
  result.lyricsText = typeof source.lyricsText === 'string' ? source.lyricsText.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 4000) : '';
  result.lyricsInterval = Math.max(1, Math.min(12, Number(source.lyricsInterval) || defaultSettings.lyricsInterval));
  result.hideDockBackground = source.hideDockBackground === true;
  result.iconReflection = source.iconReflection === true;
  result.topBar = source.topBar === true;
  result.dynamicIcons = source.dynamicIcons !== false;
  result.wheelSwitchDesktop = source.wheelSwitchDesktop === true;
  result.clipboardHistory = source.clipboardHistory === true;
  result.autoProfileSwitch = source.autoProfileSwitch === true;
  result.customSearchEngines = typeof source.customSearchEngines === 'string'
    ? source.customSearchEngines.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 4000)
    : '';
  result.quickBookmarks = typeof source.quickBookmarks === 'string'
    ? source.quickBookmarks.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 4000)
    : '';
  result.quickSnippets = typeof source.quickSnippets === 'string'
    ? source.quickSnippets.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 6000)
    : '';
  result.showWeather = source.showWeather === true;
  result.weatherCity = boundedString(source.weatherCity, 48);
  result.weatherUnit = source.weatherUnit === 'f' ? 'f' : 'c';
  result.glassTexture = ['none', 'aurora', 'sunset', 'ocean', 'cyber', 'paper', 'custom'].includes(source.glassTexture) ? source.glassTexture : 'none';
  result.dockGradStart = typeof source.dockGradStart === 'string' && /^#[a-f\d]{6}$/i.test(source.dockGradStart) ? source.dockGradStart.toUpperCase() : defaultSettings.dockGradStart;
  result.dockGradEnd = typeof source.dockGradEnd === 'string' && /^#[a-f\d]{6}$/i.test(source.dockGradEnd) ? source.dockGradEnd.toUpperCase() : defaultSettings.dockGradEnd;
  const gradAng = Number(source.dockGradAngle);
  result.dockGradAngle = Number.isFinite(gradAng) ? Math.max(0, Math.min(360, Math.round(gradAng))) : defaultSettings.dockGradAngle;
  result.clickEffect = ['bounce', 'ripple', 'jelly', 'glow', 'off'].includes(source.clickEffect) ? source.clickEffect : defaultSettings.clickEffect;
  result.clickSound = ['off', 'bubble', 'wood', 'click'].includes(source.clickSound) ? source.clickSound : defaultSettings.clickSound;
  result.iconShape = ['original', 'squircle', 'circle'].includes(source.iconShape) ? source.iconShape : defaultSettings.iconShape;
  result.hoverEffect = ['magnify', 'lift', 'glow', 'none'].includes(source.hoverEffect)
    ? source.hoverEffect
    : (result.magnify ? 'magnify' : 'none');
  result.magnify = result.hoverEffect === 'magnify';
  result.launcherMode = source.launcherMode === 'fullscreen' ? 'fullscreen' : 'panel';
  result.launcherGridMode = source.launcherGridMode === 'custom' ? 'custom' : 'auto';
  for (const [key, min, max] of [['glassRadius', 8, 40], ['glassOpacity', 0, 75], ['glassBlur', 0, 48], ['glassHighlight', 0, 100], ['glassShadow', 0, 60], ['iconSize', 40, 72], ['iconGap', 0, 20], ['reflectionOpacity', 10, 80], ['dockWidth', 40, 100], ['magnifyScale', 120, 200], ['dockBottomGap', 0, 32], ['launcherWidth', 45, 96], ['launcherHeight', 440, 900], ['launcherOpacity', 25, 98], ['launcherBlur', 0, 48], ['launcherGridCols', 4, 16], ['launcherGridRows', 3, 9], ['launcherIconScale', 20, 80]]) {
    const number = Number(source[key]);
    result[key] = Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : defaultSettings[key];
  }
  result.accentColor = typeof source.accentColor === 'string' && /^#[a-f\d]{6}$/i.test(source.accentColor) ? source.accentColor.toUpperCase() : defaultSettings.accentColor;
  return result;
}

function normalizeRecent(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') return null;
    const target = safeTarget(item.target);
    const name = boundedString(item.name, 40) || targetName(target);
    if (!target) return null;
    const key = targetKey(target);
    if (seen.has(key)) return null;
    seen.add(key);
    const rawCount = Number(item.count);
    const count = Number.isFinite(rawCount) && rawCount >= 1 ? Math.min(9999, Math.floor(rawCount)) : 1;
    return { id: boundedString(item.id, 120) || `recent-${index}`, name, target, count };
  }).filter(Boolean).slice(0, 20);
}

function mergeItemChanges(base, current, desired) {
  const original = new Map(base.map(item => [item.id, item]));
  const next = new Map(desired.map(item => [item.id, item]));
  const merged = new Map(current.map(item => [item.id, item]));
  for (const id of original.keys()) if (!next.has(id)) merged.delete(id);
  for (const item of desired) {
    if (!original.has(item.id) || JSON.stringify(original.get(item.id)) !== JSON.stringify(item)) merged.set(item.id, item);
  }
  const originalOrder = base.filter(item => next.has(item.id)).map(item => item.id);
  const desiredOrder = desired.filter(item => original.has(item.id)).map(item => item.id);
  const reordered = JSON.stringify(originalOrder) !== JSON.stringify(desiredOrder);
  const order = [...new Set([...(reordered ? desired : current).map(item => item.id), ...desired.map(item => item.id), ...current.map(item => item.id)])];
  const ordered = order.filter(id => merged.has(id)).map(id => merged.get(id));
  const collectedSources = new Set(ordered.filter(item => item.collectedFrom).map(item => targetKey(item.collectedFrom)));
  const seen = new Set();
  return ordered.filter(item => {
    if (!item.target || item.type === 'separator' || item.type === 'group') return true;
    const key = targetKey(item.target);
    if (seen.has(key) || (collectedSources.has(key) && !item.collectedFrom)) return false;
    seen.add(key); return true;
  });
}

let items = normalizeItems(readJSON(STORAGE_KEY, defaults), defaults, true);
let settings = normalizeSettings(readJSON(SETTINGS_KEY, defaultSettings));
const storedDismissedTargets = readJSON(DISMISSED_KEY, []);
let dismissedTargets = new Set(Array.isArray(storedDismissedTargets) ? storedDismissedTargets.map(safeTarget).filter(Boolean).slice(0, 500) : []);
let recentItems = normalizeRecent(readJSON(RECENT_KEY, []));
let libraryItems = normalizeItems(readJSON(LIBRARY_KEY, []), [], false, 2000);
function normalizeProfiles(raw, activeFallbackItems) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const rawList = Array.isArray(source?.list) ? source.list : [];
  const seen = new Set();
  const list = rawList.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') return null;
    const id = boundedString(entry.id, 60) || `profile-${idx}`;
    const name = boundedString(entry.name, 16) || (id === 'default' ? '默认' : `场景 ${idx + 1}`);
    if (seen.has(id)) return null;
    seen.add(id);
    const listItems = normalizeItems(entry.items, [], true);
    const matchApps = boundedString(entry.matchApps, 200);
    return { id, name, items: listItems, ...(matchApps ? { matchApps } : {}) };
  }).filter(Boolean).slice(0, 6);
  if (!list.length) {
    return { activeId: 'default', list: [{ id: 'default', name: '默认', items: activeFallbackItems }] };
  }
  const activeId = list.some(p => p.id === source?.activeId) ? source.activeId : list[0].id;
  return {
    activeId,
    list: list.map(p => p.id === activeId ? { ...p, items: activeFallbackItems } : p),
  };
}
let profileState = normalizeProfiles(readJSON(PROFILES_KEY, null), items);
let savedSettings = { ...settings };
const savedState = new Map([
  [STORAGE_KEY, JSON.stringify(items)], [SETTINGS_KEY, JSON.stringify(settings)],
  [DISMISSED_KEY, JSON.stringify([...dismissedTargets].slice(0, 500))], [RECENT_KEY, JSON.stringify(recentItems)],
  [LIBRARY_KEY, JSON.stringify(libraryItems)],
  [PROFILES_KEY, JSON.stringify(profileState)],
]);
let desktopScanPending = null;

const dockRow = document.querySelector('#dockRow');
const customIconStore = window.customIconStore = window.customIcons.createStore(localStorage);
const viewParam = new URLSearchParams(location.search).get('view');
const isSettingsWindow = viewParam === 'settings';
const isTopBarWindow = viewParam === 'topbar';
const isMirrorDock = !isSettingsWindow && !isTopBarWindow && new URLSearchParams(location.search).has('mirror');
document.body.classList.toggle('settings-window', isSettingsWindow);
document.body.classList.toggle('topbar-window', isTopBarWindow);
document.body.classList.toggle('mirror-dock', isMirrorDock);
window.addEventListener('error', (event) => {
  const detail = event?.error?.message || event?.message || 'renderer error';
  try { window.dockAPI?.reportRuntimeError?.(isSettingsWindow ? 'settings:error' : 'dock:error', detail); } catch {}
});
window.addEventListener('unhandledrejection', (event) => {
  const reason = event?.reason;
  const detail = reason?.message || String(reason || 'unhandled rejection');
  try { window.dockAPI?.reportRuntimeError?.(isSettingsWindow ? 'settings:rejection' : 'dock:rejection', detail); } catch {}
});
const dockShell = document.querySelector('.dock-shell');
const dropHint = document.querySelector('#dropHint');
const manageList = document.querySelector('#manageList');
const statusCopy = document.querySelector('#statusCopy');
const settingsPanel = document.querySelector('#settingsPanel');
const addDialog = document.querySelector('#addDialog');
const toast = document.querySelector('#toast');
const systemTime = document.querySelector('#systemTime');
const batteryStatus = document.querySelector('#batteryStatus');
const lyricsStatus = document.querySelector('#lyricsStatus');
const lyricsMeta = document.querySelector('#lyricsMeta');
const lyricsLine = document.querySelector('#lyricsLine');
const lyricsToggle = document.querySelector('#lyricsToggle');
const lyricsConfig = document.querySelector('#lyricsConfig');
const mediaBarToggle = document.querySelector('#mediaBarToggle');
const mediaStatus = document.querySelector('#mediaStatus');
const mediaTrack = document.querySelector('#mediaTrack');
const mediaPlayBtn = document.querySelector('#mediaPlayBtn');
let mediaState = { available: false, active: false, title: '', artist: '', status: 'Idle' };
const lyricsDialog = document.querySelector('#lyricsDialog');
const lyricsForm = document.querySelector('#lyricsForm');
let lyricsTimer;
let lyricsIndex = 0;
let timeTimer;
let batteryTimer;
let batteryPending = false;
const themeSelect = document.querySelector('#themeSelect');
const nativeBackdropSelect = document.querySelector('#nativeBackdropSelect');
const profileBar = document.querySelector('#profileBar');
const profileDialog = document.querySelector('#profileDialog');
const profileForm = document.querySelector('#profileForm');
const profileDialogTitle = document.querySelector('#profileDialogTitle');
const profileNameInput = document.querySelector('#profileNameInput');
const profileCloneRow = document.querySelector('#profileCloneRow');
const profileCloneToggle = document.querySelector('#profileCloneToggle');
const profileError = document.querySelector('#profileError');
let profileDialogMode = 'create';
const groupDialog = document.querySelector('#groupDialog');
const groupForm = document.querySelector('#groupForm');
const groupDialogTitle = document.querySelector('#groupDialogTitle');
const groupNameInput = document.querySelector('#groupNameInput');
const groupError = document.querySelector('#groupError');
let groupDialogState = { mode: 'create', groupId: null, initialItemId: null };
let addDialogGroupId = null;
const legacyMigrationBanner = document.querySelector('#legacyMigrationBanner');
const legacyMigrationMeta = document.querySelector('#legacyMigrationMeta');
const migrateLegacyButton = document.querySelector('#migrateLegacyButton');
const taskbarModeSelect = document.querySelector('#taskbarModeSelect');
const hideTaskbarHint = document.querySelector('#hideTaskbarHint');
const welcomeTaskbarTip = document.querySelector('#welcomeTaskbarTip');
const welcomeTaskbarText = document.querySelector('#welcomeTaskbarText');
const dockIconCache = new Map();
function rememberDockIcon(target, icon) {
  if (!target || !icon) return;
  const key = targetKey(target);
  if (!key) return;
  dockIconCache.set(key, icon);
  while (dockIconCache.size > 200) dockIconCache.delete(dockIconCache.keys().next().value);
}
const i18n = window.lumeI18n;
function tr(key, vars) {
  return i18n ? i18n.t(key, vars) : key;
}
function activeLocale() {
  return i18n ? i18n.resolveLocale(settings.language) : 'zh-CN';
}
const languageSelect = document.querySelector('#languageSelect');
const displayModeSelect = document.querySelector('#displayModeSelect');
const dockPositionSelect = document.querySelector('#dockPositionSelect');
const launcherShortcutSelect = document.querySelector('#launcherShortcutSelect');
const slotShortcutModeSelect = document.querySelector('#slotShortcutModeSelect');
const recordShortcutButton = document.querySelector('#recordShortcutButton');
let recordingShortcut = false;
let knownDisplays = [];
const systemTheme = window.matchMedia?.('(prefers-color-scheme: light)');
let runningTargets = new Set();
let resolvedTargetExes = new Map();
let openWindows = [];
let openWindowsByExe = new Map();
let openWindowsByBase = new Map();
let attentionExes = new Set();
let alertedBadgeKeys = new Set();
let dynamicRunningOrder = [];
let dynamicRunningApps = [];
let dynamicRunningSignature = '';
const runningIconCache = new Map();
let runningTimer;
let windowsTimer;
let runningLaunchTimer;
let runningPending = false;
let windowsPending = false;
let runningGeneration = 0;
let windowsGeneration = 0;
let recycleBinCount = 0;
let recycleBinTimer = null;
let recycleBinLastAt = 0;
function updateRecycleBinNode() {
  const article = dockRow?.querySelector('[data-system-id="recycle-bin"]');
  if (!article) return;
  const full = recycleBinCount > 0;
  const label = full ? tr('dock.recycleBinCount', { count: recycleBinCount }) : tr('dock.recycleBin');
  const btn = article.querySelector('#recycleBinButton');
  if (btn) {
    btn.setAttribute('aria-label', full ? tr('dock.openRecycleCountAria', { count: recycleBinCount }) : tr('dock.openRecycleAria'));
    btn.innerHTML = iconContent({ id: 'recycle-bin', name: tr('dock.recycleBin'), full });
  }
  const labelEl = article.querySelector('.dock-label');
  if (labelEl) labelEl.textContent = label;
}
async function refreshRecycleBinState(force = false) {
  if (isSettingsWindow || isTopBarWindow || powerPaused || !settings.showRecycleBin || typeof window.dockAPI?.queryRecycleBin !== 'function') return;
  if (!force && Date.now() - recycleBinLastAt < 8000) return;
  recycleBinLastAt = Date.now();
  try {
    const info = await window.dockAPI.queryRecycleBin();
    if (!info?.supported) return;
    const next = Math.max(0, Number(info.items) || 0);
    if (next !== recycleBinCount) {
      recycleBinCount = next;
      updateRecycleBinNode();
    }
  } catch {}
}
document.addEventListener('click', (event) => {
  const closeBtn = event.target.closest?.('[data-close-dialog]');
  if (closeBtn) closeBtn.closest('dialog')?.close();
});

let hitRectsFrame = null;
let lastHitRectsKey = '';
function reportHitRectsNow() {
  hitRectsFrame = null;
  if (isSettingsWindow || isTopBarWindow || !window.dockAPI?.setHitRects) return;
  const scale = window.__TAURI__ ? (window.devicePixelRatio || 1) : 1;
  const rects = [];
  const pushRect = (left, top, right, bottom) => {
    const x = Math.max(0, Math.floor(left * scale));
    const y = Math.max(0, Math.floor(top * scale));
    const width = Math.max(0, Math.ceil(right * scale) - x);
    const height = Math.max(0, Math.ceil(bottom * scale) - y);
    if (width > 0 && height > 0) rects.push({ x, y, width, height });
  };
  const rowEl = document.querySelector('#dockRow');
  if (rowEl) {
    const rowBox = rowEl.getBoundingClientRect();
    let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
    for (const child of rowEl.querySelectorAll('.dock-item')) {
      const r = child.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.left < minL) minL = r.left;
      if (r.top < minT) minT = r.top;
      if (r.right > maxR) maxR = r.right;
      if (r.bottom > maxB) maxB = r.bottom;
    }
    if (Number.isFinite(minL) && maxR > minL && maxB > minT) {
      const vertical = settings.dockPosition === 'left' || settings.dockPosition === 'right';
      const padX = vertical ? 14 : 20;
      const padY = vertical ? 20 : 14;
      const clipL = Math.max(rowBox.left - 12, minL - padX);
      const clipT = Math.max(rowBox.top - 12, minT - padY);
      const clipR = Math.min(rowBox.right + 12, maxR + padX);
      const clipB = Math.min(rowBox.bottom + 12, maxB + padY);
      pushRect(clipL, clipT, clipR, clipB);
    }
  }
  const statusEl = document.querySelector('#dockStatus');
  if (statusEl && !statusEl.hidden) {
    const sr = statusEl.getBoundingClientRect();
    if (sr.width > 4 && sr.height > 4) {
      pushRect(sr.left - 4, sr.top - 4, sr.right + 4, sr.bottom + 4);
    }
  }
  if (welcomeTaskbarTip && !welcomeTaskbarTip.hidden) {
    const wr = welcomeTaskbarTip.getBoundingClientRect();
    if (wr.width > 4 && wr.height > 4) {
      pushRect(wr.left - 4, wr.top - 4, wr.right + 4, wr.bottom + 4);
    }
  }
  for (const scrollId of ['#dockScrollPrev', '#dockScrollNext', '#trayProxyPopover', '#wifiPopover', '#calendarPopover', '#volumePopover', '#perfPopover', '#focusHubPopover', '#eyedropperPopover', '#weatherPopover']) {
    const btn = document.querySelector(scrollId);
    if (btn && !btn.hidden) {
      const br = btn.getBoundingClientRect();
      if (br.width > 0 && br.height > 0) {
        pushRect(br.left, br.top, br.right, br.bottom);
      }
    }
  }
  const key = rects.map(r => `${r.x},${r.y},${r.width},${r.height}`).join('|');
  if (key === lastHitRectsKey) return;
  lastHitRectsKey = key;
  window.dockAPI.setHitRects(rects);
}
function scheduleReportHitRects() {
  if (isSettingsWindow || !window.dockAPI?.setHitRects || hitRectsFrame !== null) return;
  hitRectsFrame = requestAnimationFrame(reportHitRectsNow);
}
let nativeVisible = true;
let powerPaused = false;
let iconRequestGeneration = 0;
function isForegroundActive() { return nativeVisible && !document.hidden && !powerPaused; }
function collapsedHeight() { return Math.round(188 + (settings.iconSize - 64) * 1.7); }
function persistPreferences() {
  return writeSharedState([[SETTINGS_KEY, JSON.stringify(settings)]]);
}
let lastAppliedLayoutKey = '';
let launcherFullscreenActive = false;
function applyDockPreferences({ forceLayout = false } = {}) {
  const root = document.documentElement.style;
  root.setProperty('--icon-size', `${settings.iconSize}px`);
  root.setProperty('--icon-gap', `${settings.iconGap}px`);
  root.setProperty('--row-height', `${collapsedHeight() - 24}px`);
  root.setProperty('--shelf-top', `${collapsedHeight() - 116 - (settings.iconSize - 64)}px`);
  root.setProperty('--primary', settings.accentColor);
  root.setProperty('--accent', settings.accentColor);
  const rgb = settings.accentColor.slice(1).match(/../g).map(n => parseInt(n, 16) / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
  root.setProperty('--on-primary', rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .179 ? '#111111' : '#ffffff');
  window.lumeDynamicIconsEnabled = settings.dynamicIcons !== false;
  document.documentElement.dataset.hoverEffect = settings.hoverEffect || (settings.magnify ? 'magnify' : 'none');
  document.documentElement.dataset.iconShape = settings.iconShape || 'original';
  document.documentElement.dataset.glassTexture = settings.glassTexture || 'none';
  root.setProperty('--dock-grad-start', settings.dockGradStart || '#38BDF8');
  root.setProperty('--dock-grad-end', settings.dockGradEnd || '#A855F7');
  root.setProperty('--dock-grad-angle', `${Number.isFinite(settings.dockGradAngle) ? settings.dockGradAngle : 135}deg`);
  document.documentElement.dataset.topBar = settings.topBar ? 'on' : 'off';
  if (!isSettingsWindow && !isTopBarWindow) document.body.dataset.dockPosition = settings.dockPosition;
  if (typeof dockMotion !== 'undefined') dockMotion.setMaxScale?.(settings.magnifyScale / 100);
  const fsPart = isSettingsWindow ? 'keep' : (launcherFullscreenActive ? '1' : '0');
  const layoutKey = `${settings.iconSize}|${settings.dockWidth}|${settings.dockBottomGap}|${settings.dockPosition}|${settings.launcherWidth}|${fsPart}`;
  if (!isTopBarWindow && (!isSettingsWindow || window.__TAURI__) && (forceLayout || layoutKey !== lastAppliedLayoutKey)) {
    lastAppliedLayoutKey = layoutKey;
    const payload = { iconSize: settings.iconSize, dockWidth: settings.dockWidth, bottomGap: settings.dockBottomGap, position: settings.dockPosition, launcherWidth: settings.launcherWidth };
    if (!isSettingsWindow) payload.launcherFullscreen = launcherFullscreenActive;
    void window.dockAPI?.setLayout?.(payload);
  }
  scheduleReportHitRects();
}
const APPEARANCE_PRESETS = {
  'macos-dark': { label: '默认深灰', theme: 'dark', glassStyle: 'classic', glassTexture: 'none', hideDockBackground: false, iconReflection: false, accentColor: '#0A84FF', glassRadius: 22, glassOpacity: 35, glassBlur: 28, glassHighlight: 65, glassShadow: 24 },
  'macos-light': { label: '银灰浅色', theme: 'light', glassStyle: 'classic', glassTexture: 'none', hideDockBackground: false, iconReflection: false, accentColor: '#0A84FF', glassRadius: 22, glassOpacity: 46, glassBlur: 32, glassHighlight: 82, glassShadow: 18 },
  'liquid-glass': { label: '液态玻璃', theme: 'system', glassStyle: 'liquid', glassTexture: 'none', hideDockBackground: false, iconReflection: false, accentColor: '#64D2FF', glassRadius: 28, glassOpacity: 20, glassBlur: 38, glassHighlight: 90, glassShadow: 16 },
  'aurora-glass': { label: '极光液态', theme: 'dark', glassStyle: 'liquid', glassTexture: 'aurora', hideDockBackground: false, iconReflection: false, accentColor: '#BF5AF2', glassRadius: 28, glassOpacity: 24, glassBlur: 40, glassHighlight: 88, glassShadow: 22 },
  'crisp-contrast': { label: '沉稳高对比', theme: 'dark', glassStyle: 'classic', glassTexture: 'none', hideDockBackground: false, iconReflection: false, accentColor: '#0A84FF', glassRadius: 16, glassOpacity: 62, glassBlur: 14, glassHighlight: 42, glassShadow: 36 },
  'floating-reflection': { label: '浮空倒影', theme: 'dark', glassStyle: 'classic', glassTexture: 'none', hideDockBackground: true, iconReflection: true, accentColor: '#64D2FF', glassRadius: 22, glassOpacity: 0, glassBlur: 0, glassHighlight: 0, glassShadow: 0 },
  'minimal-clear': { label: '透明极简', theme: 'dark', glassStyle: 'liquid', glassTexture: 'none', hideDockBackground: false, iconReflection: false, accentColor: '#E2E8F0', glassRadius: 26, glassOpacity: 10, glassBlur: 18, glassHighlight: 52, glassShadow: 10 },
  'cyber-neon': { label: '赛博霓虹', theme: 'dark', glassStyle: 'liquid', glassTexture: 'cyber', hideDockBackground: false, iconReflection: false, accentColor: '#FF375F', glassRadius: 18, glassOpacity: 36, glassBlur: 24, glassHighlight: 86, glassShadow: 32 },
  'warm-paper': { label: '暖白纸感', theme: 'light', glassStyle: 'classic', glassTexture: 'paper', hideDockBackground: false, iconReflection: false, accentColor: '#D97706', glassRadius: 20, glassOpacity: 62, glassBlur: 18, glassHighlight: 72, glassShadow: 16 },
  'deep-ocean': { label: '深海磨砂', theme: 'dark', glassStyle: 'liquid', glassTexture: 'ocean', hideDockBackground: false, iconReflection: false, accentColor: '#38BDF8', glassRadius: 24, glassOpacity: 40, glassBlur: 34, glassHighlight: 78, glassShadow: 26 },
};
const PRESET_KEYS = ['theme', 'glassStyle', 'glassTexture', 'hideDockBackground', 'iconReflection', 'accentColor', 'glassRadius', 'glassOpacity', 'glassBlur', 'glassHighlight', 'glassShadow'];
function syncPresetButtons() {
  document.querySelectorAll('[data-preset]').forEach(button => {
    const preset = APPEARANCE_PRESETS[button.dataset.preset];
    const active = Boolean(preset) && PRESET_KEYS.every(key => settings[key] === preset[key]);
    button.setAttribute('aria-pressed', String(active));
  });
}
function applyAppearancePreset(id) {
  const preset = APPEARANCE_PRESETS[id];
  if (!preset) return;
  for (const key of PRESET_KEYS) settings[key] = preset[key];
  if (id === 'floating-reflection' && settings.clickEffect === 'off') settings.clickEffect = 'ripple';
  themeSelect.value = settings.theme;
  for (const [controlId, outputId, unit] of glassControls) {
    document.querySelector(`#${controlId}`).value = settings[controlId];
    document.querySelector(`#${outputId}`).textContent = `${settings[controlId]}${unit}`;
  }
  applyTheme();
  applyGlassSettings();
  applyDockPreferences();
  syncPreferenceControls();
  persistPreferences();
  showToast(`已应用外观预设：${preset.label}`);
}
function renderDisplayOptions(displays = knownDisplays) {
  if (!displayModeSelect) return;
  const list = Array.isArray(displays) ? displays : [];
  displayModeSelect.replaceChildren();
  const baseOptions = [
    { value: 'primary', label: tr('display.primary') },
    { value: 'cursor', label: tr('display.cursor') },
    { value: 'all', label: tr('display.all') },
    ...list.map(display => ({ value: display.key, label: display.label })),
  ];
  if (settings.displayMode.startsWith('id:') && !baseOptions.some(opt => opt.value === settings.displayMode)) {
    baseOptions.push({ value: settings.displayMode, label: '已断开的显示器（当前回退主屏）' });
  }
  for (const opt of baseOptions) {
    const node = document.createElement('option');
    node.value = opt.value;
    node.textContent = opt.label;
    displayModeSelect.appendChild(node);
  }
  displayModeSelect.value = settings.displayMode;
}
function syncDisplaySelect() {
  if (!displayModeSelect) return;
  const hasOption = [...displayModeSelect.options].some(opt => opt.value === settings.displayMode);
  if (!hasOption) renderDisplayOptions();
  else displayModeSelect.value = settings.displayMode;
}
async function loadDisplays() {
  if (!displayModeSelect) return;
  if (!window.dockAPI?.getDisplays) { renderDisplayOptions([]); return; }
  try {
    const snapshot = await window.dockAPI.getDisplays();
    knownDisplays = Array.isArray(snapshot?.displays) ? snapshot.displays : [];
    renderDisplayOptions();
  } catch { renderDisplayOptions(); }
}
function updateLauncherGridSummary() {
  const summaryEl = document.querySelector('#launcherGridSummary');
  if (!summaryEl || !window.launcherGrid?.computeAspectGrid) return;
  const sw = window.screen?.width || 1920;
  const sh = window.screen?.height || 1080;
  const preview = window.launcherGrid.computeAspectGrid({
    gridWidth: Math.max(480, sw - 96),
    gridHeight: Math.max(360, sh - 220),
    screenWidth: sw,
    screenHeight: sh,
    gridMode: settings.launcherGridMode,
    cols: settings.launcherGridCols,
    rows: settings.launcherGridRows,
    iconScale: settings.launcherIconScale,
  });
  const isEn = window.lumeI18n?.getCurrentLang?.() === 'en-US';
  summaryEl.textContent = isEn
    ? `Screen ${preview.aspectLabel} · ${preview.cols}×${preview.rows} grid (${preview.pageSize}/page) · Icon ${preview.scalePct}%`
    : `当前屏幕 ${preview.aspectLabel} · ${settings.launcherGridMode === 'auto' ? '自动' : '自定义'} ${preview.cols}×${preview.rows} 网格（每页 ${preview.pageSize} 个）`;
}
function syncPreferenceControls() {
  for (const [id, unit] of [['iconSize', 'px'], ['iconGap', 'px'], ['reflectionOpacity', '%'], ['dockWidth', '%'], ['dockBottomGap', 'px'], ['launcherWidth', '%'], ['launcherHeight', 'px'], ['launcherOpacity', '%'], ['launcherBlur', 'px'], ['launcherIconScale', '%'], ['launcherGridCols', '列'], ['launcherGridRows', '行']]) {
    const input = document.querySelector(`#${id}`);
    const out = document.querySelector(`#${id}Value`);
    if (input) input.value = settings[id];
    if (out) out.textContent = `${settings[id]}${unit}`;
  }
  const launcherModeSelect = document.querySelector('#launcherModeSelect');
  const launcherGridModeSelect = document.querySelector('#launcherGridModeSelect');
  const customGridRows = document.querySelector('#launcherCustomGridRows');
  const panelSizeRows = document.querySelector('#launcherPanelSizeRows');
  if (launcherModeSelect) launcherModeSelect.value = settings.launcherMode || 'panel';
  if (launcherGridModeSelect) launcherGridModeSelect.value = settings.launcherGridMode || 'auto';
  if (customGridRows) customGridRows.hidden = settings.launcherGridMode !== 'custom';
  if (panelSizeRows) panelSizeRows.classList.toggle('is-dimmed', settings.launcherMode === 'fullscreen');
  updateLauncherGridSummary();
  const magInput = document.querySelector('#magnifyScale');
  const magOut = document.querySelector('#magnifyScaleValue');
  if (magInput) magInput.value = settings.magnifyScale;
  if (magOut) magOut.textContent = `${(settings.magnifyScale / 100).toFixed(2)}×`;
  document.querySelector('#accentColor').value = settings.accentColor;
  document.querySelectorAll('[data-accent]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.accent === settings.accentColor)));
  for (const key of ['desktopOnly', 'dodgeWindow', 'runningIndicators', 'notificationBadges', 'showRunningApps', 'showRemovableDrives', 'windowFocusOnClick', 'hideOnFullscreen', 'mediaBar', 'showSystemMonitor', 'showWeather', 'trashCollectedShortcuts', 'hideDockBackground', 'iconReflection', 'topBar', 'dynamicIcons', 'wheelSwitchDesktop', 'clipboardHistory', 'autoProfileSwitch']) {
    const el = document.querySelector(`#${key}Toggle`);
    if (el) el.checked = settings[key];
  }
  const weatherConfigEl = document.querySelector('#weatherConfig');
  if (weatherConfigEl) weatherConfigEl.hidden = !settings.showWeather;
  const weatherCityEl = document.querySelector('#weatherCityInput');
  if (weatherCityEl && document.activeElement !== weatherCityEl) weatherCityEl.value = settings.weatherCity || '';
  const weatherUnitEl = document.querySelector('#weatherUnitSelect');
  if (weatherUnitEl) weatherUnitEl.value = settings.weatherUnit === 'f' ? 'f' : 'c';
  const clearClipBtn = document.querySelector('#clearClipboardBtn');
  if (clearClipBtn) clearClipBtn.hidden = !settings.clipboardHistory;
  const customSearchInput = document.querySelector('#customSearchEnginesInput');
  if (customSearchInput && document.activeElement !== customSearchInput) {
    customSearchInput.value = settings.customSearchEngines || '';
  }
  const quickBookmarksInput = document.querySelector('#quickBookmarksInput');
  if (quickBookmarksInput && document.activeElement !== quickBookmarksInput) {
    quickBookmarksInput.value = settings.quickBookmarks || '';
  }
  const quickSnippetsInput = document.querySelector('#quickSnippetsInput');
  if (quickSnippetsInput && document.activeElement !== quickSnippetsInput) {
    quickSnippetsInput.value = settings.quickSnippets || '';
  }
  const glassTextureSelect = document.querySelector('#glassTextureSelect');
  if (glassTextureSelect) glassTextureSelect.value = settings.glassTexture || 'none';
  const customGradRow = document.querySelector('#customGradRow');
  if (customGradRow) customGradRow.hidden = settings.glassTexture !== 'custom';
  const gradStartInput = document.querySelector('#dockGradStart');
  const gradEndInput = document.querySelector('#dockGradEnd');
  const gradAngleInput = document.querySelector('#dockGradAngle');
  const gradAngleOut = document.querySelector('#dockGradAngleValue');
  if (gradStartInput) gradStartInput.value = settings.dockGradStart || '#38BDF8';
  if (gradEndInput) gradEndInput.value = settings.dockGradEnd || '#A855F7';
  if (gradAngleInput) gradAngleInput.value = String(settings.dockGradAngle ?? 135);
  if (gradAngleOut) gradAngleOut.textContent = `${settings.dockGradAngle ?? 135}°`;
  const clickEffectSelect = document.querySelector('#clickEffectSelect');
  if (clickEffectSelect) clickEffectSelect.value = settings.clickEffect || 'bounce';
  const clickSoundSelect = document.querySelector('#clickSoundSelect');
  if (clickSoundSelect) clickSoundSelect.value = settings.clickSound || 'off';
  const iconShapeSelect = document.querySelector('#iconShapeSelect');
  if (iconShapeSelect) iconShapeSelect.value = settings.iconShape || 'original';
  const bossKeySelect = document.querySelector('#bossKeySelect');
  if (bossKeySelect) bossKeySelect.value = settings.bossKey || '';
  const hoverEffectSelect = document.querySelector('#hoverEffectSelect');
  if (hoverEffectSelect) hoverEffectSelect.value = settings.hoverEffect || (settings.magnify ? 'magnify' : 'none');
  const reflectionOpacityRow = document.querySelector('#reflectionOpacityRow');
  if (reflectionOpacityRow) reflectionOpacityRow.hidden = settings.iconReflection !== true;
  const glassSliderGroup = document.querySelector('#glassSliderGroup');
  if (glassSliderGroup) glassSliderGroup.classList.toggle('is-dimmed', settings.hideDockBackground === true);
  if (taskbarModeSelect) taskbarModeSelect.value = settings.taskbarMode || 'off';
  const liquidToggle = document.querySelector('#liquidGlassToggle');
  if (liquidToggle) liquidToggle.checked = settings.glassStyle === 'liquid';
  if (dockPositionSelect) dockPositionSelect.value = settings.dockPosition;
  if (languageSelect) languageSelect.value = settings.language;
  if (nativeBackdropSelect) nativeBackdropSelect.value = settings.nativeBackdrop;
  if (slotShortcutModeSelect) slotShortcutModeSelect.value = settings.slotShortcutMode;
  syncShortcutSelect();
  syncDisplaySelect();
  syncPresetButtons();
}
function exeBasename(value) {
  if (typeof value !== 'string' || !value) return '';
  const cleaned = value.trim().replaceAll('/', '\\');
  const slash = cleaned.lastIndexOf('\\');
  return (slash >= 0 ? cleaned.slice(slash + 1) : cleaned).toLowerCase();
}

const GENERIC_SHARED_EXES = new Set([
  'explorer.exe', 'cmd.exe', 'powershell.exe', 'pwsh.exe', 'rundll32.exe', 'msiexec.exe',
  'update.exe', 'javaw.exe', 'java.exe', 'python.exe', 'pythonw.exe', 'node.exe', 'conhost.exe',
  'wscript.exe', 'cscript.exe', 'mshta.exe', 'applicationframehost.exe',
]);

function appInstallDirPrefix(exePath) {
  if (typeof exePath !== 'string' || !exePath) return '';
  const norm = exePath.trim().replaceAll('/', '\\').toLowerCase().replace(/^\\\\\?\\/, '');
  const parts = norm.split('\\').filter(Boolean);
  if (parts.length < 4 || !/^[a-z]:$/.test(parts[0])) return '';
  const dirs = parts.slice(0, -1);
  // Strip Squirrel/Electron versioned subdir (e.g. app-1.0.9012) to match app root folder.
  if (dirs.length >= 4 && /^app-\d+\.\d+/.test(dirs[dirs.length - 1])) dirs.pop();
  if (dirs.length < 3) return '';
  const joined = `${dirs.join('\\')}\\`;
  if (/^[a-z]:\\(?:windows|program files|program files \(x86\)|programdata)\\$/i.test(joined)) return '';
  if (/^[a-z]:\\windows\\(?:system32|syswow64)\\$/i.test(joined)) return '';
  if (/^[a-z]:\\users\\[^\\]+\\(?:desktop|downloads|documents|appdata\\(?:local|roaming))\\$/i.test(joined)) return '';
  return joined;
}

function matchItemWindows(item) {
  if (!item || item.type === 'separator' || !item.target || !openWindowsByExe.size) return null;
  const key = targetKey(item.target);
  const resolved = resolvedTargetExes.get(key);
  // Layer 1: exact resolved or direct executable path match
  if (resolved && openWindowsByExe.has(resolved)) return openWindowsByExe.get(resolved);
  if (/\.exe$/i.test(key) && openWindowsByExe.has(key)) return openWindowsByExe.get(key);

  // Layer 2: safe unique basename fallback (covers 8.3 short paths, versioned subdirs, symlinks)
  const candidateExe = resolved || (/\.exe$/i.test(item.target) ? item.target : '');
  const base = exeBasename(candidateExe || item.target);
  if (base === 'wt.exe' || base === 'wt') {
    const wt = openWindowsByBase.get('windowsterminal.exe') || openWindowsByBase.get('wt.exe');
    if (wt?.length) return wt[0];
  }
  if (base && base.endsWith('.exe') && !GENERIC_SHARED_EXES.has(base)) {
    const byBase = openWindowsByBase.get(base);
    if (byBase?.length === 1) return byBase[0];
  }

  // Layer 3: unique running app inside the same non-system installation directory
  // (handles launchers/wrappers like Update.exe or WeChatStart.exe spawning a sibling main exe)
  const installDir = appInstallDirPrefix(candidateExe);
  if (installDir) {
    let match = null;
    for (const group of openWindowsByExe.values()) {
      if (group.exeKey.startsWith(installDir)) {
        if (match) { match = null; break; }
        match = group;
      }
    }
    if (match) return match;
  }
  return null;
}

function isRevealableAppTarget(target) {
  if (typeof target !== 'string' || !target) return false;
  const trimmed = target.trim();
  if (!trimmed || /^(?:https?:|apps-folder:|ms-settings:)/i.test(trimmed)) return false;
  return /\.(?:exe|lnk)$/i.test(trimmed);
}

async function tryRevealHiddenApp(item, { article = null } = {}) {
  if (!item?.target || !window.dockAPI?.windowAction || !isRevealableAppTarget(item.target)) return false;
  const key = targetKey(item.target);
  const candidate = resolvedTargetExes.get(key) || item.target;
  try {
    const res = await window.dockAPI.windowAction({ action: 'reveal-app', target: candidate });
    if (res?.ok) {
      if (res.action === 'tray_hint') {
        if (res.message) showToast(res.message);
        return true;
      }
      if (article) pulseDockArticle(article);
      setTimeout(() => void refreshOpenWindows(true), 180);
      return true;
    }
  } catch {}
  return false;
}

async function resolveLiveItemWindows(item) {
  let winGroup = matchItemWindows(item);
  if (winGroup?.windows?.length) return winGroup;
  if (!item?.target) return null;
  const key = targetKey(item.target);
  const isLnk = /\.lnk$/i.test(item.target);
  const looksRunning = runningTargets.has(key);
  const missingResolved = isLnk && !resolvedTargetExes.has(key);
  if (!looksRunning && !missingResolved && openWindowsByExe.size > 0) return null;
  try {
    const jobs = [];
    if (missingResolved && window.dockAPI?.getRunningTargets) {
      jobs.push(
        window.dockAPI.getRunningTargets([item.target], true).then((res) => {
          if (res?.resolved && typeof res.resolved === 'object') {
            for (const [t, exe] of Object.entries(res.resolved)) {
              if (typeof t === 'string' && typeof exe === 'string' && exe) {
                resolvedTargetExes.set(targetKey(t), exe.toLowerCase());
              }
            }
          }
        }).catch(() => {})
      );
    }
    if (window.dockAPI?.listWindows && !windowsPending) {
      jobs.push(refreshOpenWindows(true));
    }
    if (jobs.length) await Promise.all(jobs);
  } catch {}
  winGroup = matchItemWindows(item);
  return winGroup?.windows?.length ? winGroup : null;
}

function computeDynamicRunningApps() {
  if (!settings.showRunningApps || !openWindowsByExe.size) {
    dynamicRunningOrder = [];
    dynamicRunningApps = [];
    return dynamicRunningApps;
  }
  const pinnedExes = new Set();
  for (const item of flattenPinnedApps(items)) {
    if (!item.target) continue;
    const key = targetKey(item.target);
    const resolved = resolvedTargetExes.get(key);
    if (resolved) pinnedExes.add(resolved);
    if (/\.exe$/i.test(key)) pinnedExes.add(key);
    const matched = matchItemWindows(item);
    if (matched?.exeKey) pinnedExes.add(matched.exeKey);
  }
  const unpinned = new Map();
  for (const [exeKey, group] of openWindowsByExe.entries()) {
    if (!pinnedExes.has(exeKey)) unpinned.set(exeKey, group);
  }
  dynamicRunningOrder = dynamicRunningOrder.filter(exeKey => unpinned.has(exeKey));
  for (const exeKey of unpinned.keys()) {
    if (!dynamicRunningOrder.includes(exeKey)) dynamicRunningOrder.push(exeKey);
  }
  dynamicRunningOrder = dynamicRunningOrder.slice(0, 16);
  dynamicRunningApps = dynamicRunningOrder.map(exeKey => unpinned.get(exeKey)).filter(Boolean);
  return dynamicRunningApps;
}

function syncDynamicRunningSection() {
  const next = computeDynamicRunningApps();
  const nextSig = next.map(g => g.exeKey).join('|');
  if (nextSig !== dynamicRunningSignature) {
    dynamicRunningSignature = nextSig;
    renderDock();
  } else {
    paintRunningIndicators();
  }
}

function applyBadgeToNode(node, badgeKey, attention, unreadCount) {
  const button = node.querySelector('.dock-icon');
  if (!button) return;
  const enabled = Boolean(settings.notificationBadges);
  const show = enabled && (Boolean(attention) || (Number(unreadCount) || 0) > 0);
  let badge = button.querySelector('.dock-badge');
  if (!show) {
    if (badge) badge.remove();
    if (badgeKey) alertedBadgeKeys.delete(badgeKey);
    node.classList.remove('has-attention');
    return;
  }
  const count = Math.max(0, Math.floor(Number(unreadCount) || 0));
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'dock-badge';
    badge.setAttribute('aria-hidden', 'true');
    button.appendChild(badge);
  }
  if (count > 0) {
    badge.classList.remove('is-dot');
    badge.textContent = count > 99 ? '99+' : String(count);
  } else {
    badge.classList.add('is-dot');
    badge.textContent = '';
  }
  node.classList.add('has-attention');
  if (badgeKey && !alertedBadgeKeys.has(badgeKey)) {
    alertedBadgeKeys.add(badgeKey);
    node.classList.remove('is-attention-bounce');
    void node.offsetWidth;
    node.classList.add('is-attention-bounce');
    setTimeout(() => node.classList.remove('is-attention-bounce'), 560);
  }
}

function itemHasBackgroundAttention(item) {
  if (!item?.target || !attentionExes.size) return false;
  const key = targetKey(item.target);
  const resolved = resolvedTargetExes.get(key) || (/\.exe$/i.test(key) ? key : '');
  if (!resolved) return false;
  if (attentionExes.has(resolved)) return true;
  const base = exeBasename(resolved);
  if (base && !GENERIC_SHARED_EXES.has(base)) {
    for (const att of attentionExes) {
      if (exeBasename(att) === base) return true;
    }
  }
  return false;
}

function paintRunningIndicators() {
  const byId = new Map(items.map(item => [item.id, item]));
  dockRow.querySelectorAll('.dock-item[data-id]').forEach(node => {
    const item = byId.get(node.dataset.id);
    if (!item || item.type === 'separator') return;
    if (item.type === 'group') {
      const children = Array.isArray(item.children) ? item.children : [];
      let runningChildren = 0;
      let totalWindows = 0;
      let anyActive = false;
      let groupAttention = false;
      let groupUnread = 0;
      for (const child of children) {
        const wg = matchItemWindows(child);
        const wCount = wg?.windows?.length || 0;
        totalWindows += wCount;
        if (wg?.active) anyActive = true;
        if (wg?.attention || itemHasBackgroundAttention(child)) groupAttention = true;
        groupUnread += wg?.unreadCount || 0;
        if ((child.target && runningTargets.has(targetKey(child.target))) || wCount > 0) runningChildren++;
      }
      const running = settings.runningIndicators && runningChildren > 0;
      node.classList.toggle('is-running', Boolean(running));
      node.classList.toggle('has-multi-windows', Boolean(running && (runningChildren > 1 || totalWindows > 1)));
      node.classList.toggle('is-active-app', Boolean(running && anyActive));
      applyBadgeToNode(node, `group:${item.id}`, groupAttention, groupUnread);
      const button = node.querySelector('.dock-icon');
      if (button) {
        const suffix = runningChildren ? `，${runningChildren} 个应用运行中` : '';
        button.setAttribute('aria-label', `打开分组 ${item.name}（${children.length} 个应用${suffix}）`);
      }
      return;
    }
    const winGroup = matchItemWindows(item);
    const hasWindows = Boolean(winGroup?.windows?.length);
    const running = settings.runningIndicators && ((item.target && runningTargets.has(targetKey(item.target))) || hasWindows);
    const attention = Boolean(winGroup?.attention) || itemHasBackgroundAttention(item);
    const unread = winGroup?.unreadCount || 0;
    node.classList.toggle('is-running', Boolean(running));
    node.classList.toggle('has-multi-windows', Boolean(running && (winGroup?.windows?.length || 0) > 1));
    node.classList.toggle('is-active-app', Boolean(running && winGroup?.active));
    applyBadgeToNode(node, `item:${item.id}`, attention, unread);
    const button = node.querySelector('.dock-icon');
    if (button) {
      const winSuffix = hasWindows ? `，${winGroup.windows.length} 个窗口` : (running ? '，正在运行' : '');
      button.setAttribute('aria-label', `打开 ${item.name}${winSuffix}`);
    }
  });
  dockRow.querySelectorAll('.dock-running-item[data-running-exe]').forEach(node => {
    const group = openWindowsByExe.get(node.dataset.runningExe);
    if (!group) return;
    node.classList.toggle('is-running', true);
    node.classList.toggle('has-multi-windows', group.windows.length > 1);
    node.classList.toggle('is-active-app', Boolean(group.active));
    applyBadgeToNode(node, `run:${group.exeKey}`, Boolean(group.attention), group.unreadCount || 0);
    const button = node.querySelector('.dock-icon');
    if (button) button.setAttribute('aria-label', `切换到 ${group.appName}（${group.windows.length} 个窗口）`);
  });
  if (typeof refreshGroupPopoverRunning === 'function') refreshGroupPopoverRunning();
}
function canRefreshRunning() {
  return !isSettingsWindow && (settings.runningIndicators || settings.notificationBadges || settings.windowFocusOnClick) && isForegroundActive() && !settingsPanel.classList.contains('is-open') && document.querySelector('#launcherPanel').hidden;
}
function canRefreshWindows() {
  return !isSettingsWindow && (settings.runningIndicators || settings.notificationBadges || settings.showRunningApps || settings.windowFocusOnClick) && isForegroundActive() && !settingsPanel.classList.contains('is-open') && document.querySelector('#launcherPanel').hidden;
}
async function refreshRunningIndicators(refresh = false) {
  if (!canRefreshRunning() || runningPending || !window.dockAPI?.getRunningTargets) return;
  runningPending = true;
  const generation = runningGeneration;
  const targets = flattenPinnedApps(items).filter(item => item.target).map(item => item.target);
  try {
    const result = await window.dockAPI.getRunningTargets(targets, refresh === true);
    if (generation === runningGeneration && canRefreshRunning()) {
      runningTargets = new Set((result?.targets || []).filter(target => typeof target === 'string').map(targetKey));
      if (result?.resolved && typeof result.resolved === 'object') {
        const nextMap = new Map();
        for (const [t, exe] of Object.entries(result.resolved)) {
          if (typeof t === 'string' && typeof exe === 'string' && exe) nextMap.set(targetKey(t), exe.toLowerCase());
        }
        resolvedTargetExes = nextMap;
      }
    }
  } catch { if (generation === runningGeneration) runningTargets.clear(); }
  finally { runningPending = false; syncDynamicRunningSection(); }
}
async function refreshOpenWindows(force = false) {
  if ((!force && !canRefreshWindows()) || windowsPending || !window.dockAPI?.listWindows) return;
  windowsPending = true;
  const generation = windowsGeneration;
  try {
    const result = await window.dockAPI.listWindows();
    if (generation === windowsGeneration && (force || canRefreshWindows())) {
      const list = Array.isArray(result?.windows) ? result.windows : [];
      openWindows = list;
      attentionExes = new Set(
        (Array.isArray(result?.attentionExes) ? result.attentionExes : [])
          .filter(v => typeof v === 'string' && v)
          .map(v => v.toLowerCase())
      );
      const byExe = new Map();
      const byBase = new Map();
      for (const w of list) {
        if (!w?.exeKey || !w?.hwnd) continue;
        let group = byExe.get(w.exeKey);
        if (!group) {
          group = { exe: w.exe, exeKey: w.exeKey, appName: w.appName || targetName(w.exe), windows: [], active: false, hasFrontmost: false, allMinimized: true, attention: false, unreadCount: 0 };
          byExe.set(w.exeKey, group);
          const base = exeBasename(w.exe);
          if (base) {
            if (!byBase.has(base)) byBase.set(base, []);
            byBase.get(base).push(group);
          }
        }
        group.windows.push(w);
        if (w.active) group.active = true;
        if (w.topmostExternal) group.hasFrontmost = true;
        if (!w.minimized) group.allMinimized = false;
        if (w.attention) group.attention = true;
        if (Number(w.unreadCount) > 0) group.unreadCount = Math.max(group.unreadCount, Number(w.unreadCount));
      }
      openWindowsByExe = byExe;
      openWindowsByBase = byBase;
      maybeAutoSwitchProfile(list);
    }
  } catch {
    if (generation === windowsGeneration) {
      openWindows = [];
      openWindowsByExe = new Map();
      openWindowsByBase = new Map();
      attentionExes = new Set();
    }
  } finally {
    windowsPending = false;
    syncDynamicRunningSection();
  }
}
function syncRunningTimer() {
  clearInterval(runningTimer);
  runningTimer = null;
  clearInterval(windowsTimer);
  windowsTimer = null;
  clearInterval(drivesTimer);
  drivesTimer = null;
  runningGeneration++;
  windowsGeneration++;
  if (!canRefreshRunning()) {
    clearTimeout(runningLaunchTimer);
    runningLaunchTimer = null;
    if (!settings.runningIndicators) { runningTargets.clear(); paintRunningIndicators(); }
  } else {
    void refreshRunningIndicators();
    if (window.dockAPI?.getRunningTargets) runningTimer = setInterval(() => void refreshRunningIndicators(), 12000);
  }
  if (!canRefreshWindows()) {
    if (!settings.showRunningApps && dynamicRunningApps.length) {
      dynamicRunningOrder = [];
      dynamicRunningApps = [];
      dynamicRunningSignature = '';
      renderDock();
    }
  } else {
    void refreshOpenWindows();
    const pollMs = typeof window.dockAPI?.onWindowsDirty === 'function' ? 12000 : 3000;
    if (window.dockAPI?.listWindows) windowsTimer = setInterval(() => void refreshOpenWindows(), pollMs);
  }
  if (!isSettingsWindow && settings.showRemovableDrives && window.dockAPI?.listRemovableDrives && isForegroundActive()) {
    void refreshRemovableDrives();
    drivesTimer = setInterval(() => void refreshRemovableDrives(), 4500);
  } else if (!settings.showRemovableDrives && removableDrives.length) {
    removableDrives = [];
    removableDrivesSignature = '';
    renderDock();
  }
}
let removableDrives = [];
let removableDrivesSignature = '';
let drivesTimer = null;
let drivesPending = false;
async function refreshRemovableDrives(force = false) {
  if (isSettingsWindow || (!force && (!settings.showRemovableDrives || !isForegroundActive())) || drivesPending || !window.dockAPI?.listRemovableDrives) return;
  drivesPending = true;
  try {
    const res = await window.dockAPI.listRemovableDrives();
    const next = settings.showRemovableDrives && Array.isArray(res?.drives) ? res.drives.slice(0, 6) : [];
    const sig = next.map(d => `${d.letter}|${d.label}|${d.sizeText}`).join(';');
    if (sig !== removableDrivesSignature) {
      removableDrives = next;
      removableDrivesSignature = sig;
      renderDock();
    }
  } catch {}
  finally { drivesPending = false; }
}
let windowsDirtyTimer = null;
let lastDirtyRunningAt = 0;
if (!isSettingsWindow && typeof window.dockAPI?.onWindowsDirty === 'function') {
  window.dockAPI.onWindowsDirty(() => {
    clearTimeout(windowsDirtyTimer);
    windowsDirtyTimer = setTimeout(() => {
      windowsDirtyTimer = null;
      if (canRefreshWindows()) void refreshOpenWindows();
      if (canRefreshRunning() && Date.now() - lastDirtyRunningAt >= 1500) {
        lastDirtyRunningAt = Date.now();
        void refreshRunningIndicators();
      }
    }, 55);
  });
}
const glassControls = [
  ['glassRadius', 'glassRadiusValue', 'px'],
  ['glassOpacity', 'glassOpacityValue', '%'],
  ['glassBlur', 'glassBlurValue', 'px'],
  ['glassHighlight', 'glassHighlightValue', '%'],
  ['glassShadow', 'glassShadowValue', '%'],
];

function applyGlassSettings() {
  const shell = document.querySelector('.dock-shell');
  document.documentElement.dataset.glassStyle = settings.glassStyle === 'liquid' ? 'liquid' : 'classic';
  document.documentElement.dataset.dockBg = settings.hideDockBackground ? 'none' : 'glass';
  document.documentElement.dataset.iconReflection = settings.iconReflection ? 'on' : 'off';
  document.documentElement.dataset.clickEffect = settings.clickEffect || 'bounce';
  const highlight = settings.glassHighlight / 100;
  const rawOpacity = Number(settings.glassOpacity);
  const safeOpacity = Number.isFinite(rawOpacity) ? Math.max(0, Math.min(75, rawOpacity)) : 35;
  const rawReflect = Number(settings.reflectionOpacity);
  const safeReflect = Number.isFinite(rawReflect) ? Math.max(10, Math.min(80, rawReflect)) : 38;
  const values = {
    '--dock-radius': `${Math.max(8, Math.min(40, Number(settings.glassRadius) || 22))}px`,
    '--dock-opacity': `${safeOpacity / 100}`,
    '--dock-blur': `${settings.glassBlur}px`,
    '--dock-highlight': `${highlight}`,
    '--dock-highlight-low': `${highlight * 0.3}`,
    '--dock-highlight-edge': `${highlight * 0.4}`,
    '--dock-shadow-opacity': `${settings.glassShadow / 100}`,
    '--reflection-opacity': `${safeReflect / 100}`,
    '--launcher-opacity': `${Math.max(25, Math.min(98, Number(settings.launcherOpacity) || 94)) / 100}`,
    '--launcher-blur': `${Math.max(0, Math.min(48, Number.isFinite(Number(settings.launcherBlur)) ? Number(settings.launcherBlur) : 36))}px`,
  };
  Object.entries(values).forEach(([name, value]) => shell.style.setProperty(name, value));
}

glassControls.forEach(([id, outputId, unit]) => {
  const input = document.querySelector(`#${id}`);
  const output = document.querySelector(`#${outputId}`);
  input.value = Number(settings[id]);
  output.textContent = `${input.value}${unit}`;
  input.addEventListener('input', () => {
    settings[id] = Number(input.value);
    output.textContent = `${input.value}${unit}`;
    applyGlassSettings();
    syncPresetButtons();
    persistPreferences();
  });
});
document.querySelector('#liquidGlassToggle')?.addEventListener('change', (event) => {
  settings.glassStyle = event.currentTarget.checked ? 'liquid' : 'classic';
  applyGlassSettings();
  syncPresetButtons();
  persistPreferences();
});
document.querySelector('#hideDockBackgroundToggle')?.addEventListener('change', (event) => {
  settings.hideDockBackground = event.currentTarget.checked;
  applyGlassSettings();
  syncPreferenceControls();
  persistPreferences();
});
document.querySelector('#iconReflectionToggle')?.addEventListener('change', (event) => {
  settings.iconReflection = event.currentTarget.checked;
  applyGlassSettings();
  syncPreferenceControls();
  persistPreferences();
});
document.querySelector('#clickEffectSelect')?.addEventListener('change', (event) => {
  const next = ['bounce', 'ripple', 'jelly', 'glow', 'off'].includes(event.currentTarget.value) ? event.currentTarget.value : 'bounce';
  settings.clickEffect = next;
  applyGlassSettings();
  persistPreferences();
  if (!isSettingsWindow && next !== 'off') {
    const sample = dockRow?.querySelector('.dock-item');
    if (sample) pulseDockArticle(sample);
  }
});
applyGlassSettings();

function applyTheme() {
  const theme = settings.theme === 'system' ? (systemTheme?.matches ? 'light' : 'dark') : settings.theme;
  document.documentElement.dataset.theme = theme;
  applyNativeBackdrop(theme === 'dark');
}

function applyNativeBackdrop(dark = document.documentElement.dataset.theme !== 'light') {
  if (!window.dockAPI?.setWindowBackdrop) {
    document.body.classList.remove('has-native-backdrop');
    return;
  }
  const mode = settings.nativeBackdrop || 'mica';
  void window.dockAPI.setWindowBackdrop(mode, dark).then((applied) => {
    document.body.classList.toggle('has-native-backdrop', Boolean(applied) && isSettingsWindow && mode !== 'none');
  }).catch(() => {
    document.body.classList.remove('has-native-backdrop');
  });
}

function applyLanguage({ rerender = true } = {}) {
  const resolved = i18n ? i18n.applyDOM(settings.language) : 'zh-CN';
  if (languageSelect) languageSelect.value = settings.language;
  if (displayModeSelect) {
    const primOpt = displayModeSelect.querySelector('option[value="primary"]');
    const curOpt = displayModeSelect.querySelector('option[value="cursor"]');
    const allOpt = displayModeSelect.querySelector('option[value="all"]');
    if (primOpt) primOpt.textContent = tr('display.primary');
    if (curOpt) curOpt.textContent = tr('display.cursor');
    if (allOpt) allOpt.textContent = tr('display.all');
  }
  if (!isSettingsWindow && !isMirrorDock) window.dockAPI?.setLanguage?.(resolved);
  statusCopy.textContent = tr('dock.statusPinned', { count: items.filter(item => item.type !== 'separator').length });
  if (rerender) {
    if (settings.systemInfo) updateSystemTime();
    renderDock();
    if (settingsPanel.classList.contains('is-open')) renderManageList();
    if (groupPopoverState) renderGroupPopover();
  }
}

themeSelect.value = ['system', 'light', 'dark'].includes(settings.theme) ? settings.theme : 'dark';
if (languageSelect) languageSelect.value = settings.language;
if (nativeBackdropSelect) nativeBackdropSelect.value = settings.nativeBackdrop;
applyTheme();
applyLanguage({ rerender: false });
themeSelect.addEventListener('change', () => {
  settings.theme = themeSelect.value;
  applyTheme();
  syncPresetButtons();
  persistPreferences();
});
languageSelect?.addEventListener('change', () => {
  settings.language = normalizeSettings({ ...settings, language: languageSelect.value }).language;
  applyLanguage();
  persistPreferences();
  showToast(tr('toast.languageChanged'));
});
nativeBackdropSelect?.addEventListener('change', () => {
  settings.nativeBackdrop = normalizeSettings({ ...settings, nativeBackdrop: nativeBackdropSelect.value }).nativeBackdrop;
  applyNativeBackdrop();
  persistPreferences();
});
displayModeSelect?.addEventListener('change', () => {
  settings.displayMode = normalizeSettings({ ...settings, displayMode: displayModeSelect.value }).displayMode;
  persistPreferences();
  void window.dockAPI?.setDisplayMode?.(settings.displayMode);
});
function formatShortcutLabel(accelerator) {
  if (!accelerator) return '禁用快捷键';
  return accelerator.replaceAll('CommandOrControl', 'Ctrl').split('+').join(' + ');
}
function syncShortcutSelect() {
  if (!launcherShortcutSelect) return;
  const value = settings.launcherShortcut;
  const exists = [...launcherShortcutSelect.options].some(opt => opt.value === value);
  if (!exists) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = formatShortcutLabel(value);
    launcherShortcutSelect.insertBefore(opt, launcherShortcutSelect.lastElementChild);
  }
  launcherShortcutSelect.value = value;
}
async function applyShortcutPreference(nextShortcut) {
  const clean = normalizeSettings({ ...settings, launcherShortcut: nextShortcut }).launcherShortcut;
  settings.launcherShortcut = clean;
  syncShortcutSelect();
  persistPreferences();
  if (!window.dockAPI?.setLauncherShortcut) return;
  try {
    const res = await window.dockAPI.setLauncherShortcut(clean);
    if (!res?.ok) showToast(res?.message || '快捷键注册失败，请更换组合键');
    else showToast(clean ? `启动台快捷键已设为 ${formatShortcutLabel(clean)}` : '已禁用启动台全局快捷键');
  } catch { showToast('快捷键设置失败'); }
}
launcherShortcutSelect?.addEventListener('change', () => void applyShortcutPreference(launcherShortcutSelect.value));
async function applySlotShortcutPreference(nextMode) {
  const clean = normalizeSettings({ ...settings, slotShortcutMode: nextMode }).slotShortcutMode;
  settings.slotShortcutMode = clean;
  if (slotShortcutModeSelect) slotShortcutModeSelect.value = clean;
  persistPreferences();
  if (!window.dockAPI?.setSlotShortcutMode) return;
  try {
    const res = await window.dockAPI.setSlotShortcutMode(clean);
    if (!res?.ok) {
      settings.slotShortcutMode = res?.mode || 'off';
      if (slotShortcutModeSelect) slotShortcutModeSelect.value = settings.slotShortcutMode;
      persistPreferences();
      showToast(res?.message || '数字快捷键设置失败');
    } else if (res?.message) {
      showToast(res.message);
    } else if (clean === 'off') {
      showToast(tr('toast.slotShortcutOff'));
    } else {
      const label = clean === 'win' ? 'Win + 1~9' : (clean === 'ctrl-alt' ? 'Ctrl + Alt + 1~9' : 'Alt + 1~9');
      showToast(tr('toast.slotShortcutSet', { label }));
    }
  } catch { showToast('数字快捷键设置失败'); }
}
slotShortcutModeSelect?.addEventListener('change', () => void applySlotShortcutPreference(slotShortcutModeSelect.value));
recordShortcutButton?.addEventListener('click', () => {
  recordingShortcut = !recordingShortcut;
  recordShortcutButton.textContent = recordingShortcut ? '请按键…' : '录制';
  if (recordingShortcut) showToast('请按下修饰键（Ctrl/Alt/Shift）+ 字母/数字/功能键/空格，Esc 取消');
});
document.addEventListener('keydown', (event) => {
  if (!recordingShortcut) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') {
    recordingShortcut = false;
    if (recordShortcutButton) recordShortcutButton.textContent = '录制';
    return;
  }
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
  const mods = [];
  if (event.ctrlKey || event.metaKey) mods.push('CommandOrControl');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (!mods.length) { showToast('请至少配合 Ctrl、Alt 或 Shift 键'); return; }
  let key = '';
  if (event.code === 'Space') key = 'Space';
  else if (event.code === 'Tab') key = 'Tab';
  else if (/^Key([A-Z])$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit([0-9])$/.test(event.code)) key = event.code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(event.code)) key = event.code;
  else { showToast('不支持该按键，请使用字母、数字、F1–F12 或空格'); return; }
  recordingShortcut = false;
  if (recordShortcutButton) recordShortcutButton.textContent = '录制';
  void applyShortcutPreference([...mods, key].join('+'));
}, true);
dockPositionSelect?.addEventListener('change', () => {
  settings.dockPosition = normalizeSettings({ ...settings, dockPosition: dockPositionSelect.value }).dockPosition;
  persistPreferences();
  applyDockPreferences();
  dockMotion.refresh();
});
window.dockAPI?.onDisplaysChanged?.((snapshot) => {
  knownDisplays = Array.isArray(snapshot?.displays) ? snapshot.displays : [];
  renderDisplayOptions();
});
document.querySelectorAll('[data-preset]').forEach(button => {
  button.addEventListener('click', () => applyAppearancePreset(button.dataset.preset));
});
systemTheme?.addEventListener?.('change', () => {
  if (settings.theme === 'system') applyTheme();
});

function updateSystemTime() {
  const now = new Date();
  const locale = activeLocale();
  const isEn = locale === 'en-US';
  const timePart = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const datePart = isEn
    ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', weekday: 'short' }).format(now)
    : `${now.getMonth() + 1}/${now.getDate()} ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()]}`;
  const formatted = `${datePart} ${timePart}`;
  if (systemTime) systemTime.textContent = formatted;
  const tbClockBtn = document.querySelector('#tbClockBtn');
  if (tbClockBtn) {
    const macDatePart = isEn
      ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', weekday: 'short' }).format(now)
      : `${now.getMonth() + 1}月${now.getDate()}日 ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()]}`;
    tbClockBtn.textContent = `${macDatePart} ${timePart}`;
  }
  const fullDate = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(now);
  const titleText = isEn ? `${fullDate} (Click for mini calendar)` : `${fullDate}（点击弹出农历迷你月历）`;
  if (systemTime) systemTime.title = titleText;
  if (tbClockBtn) tbClockBtn.title = titleText;
}
systemTime?.addEventListener('click', () => void toggleCalendarFlyout());
document.querySelector('#winxStatus')?.addEventListener('click', () => void window.dockAPI?.openWinXMenu?.());
document.querySelector('#taskViewStatus')?.addEventListener('click', () => void window.dockAPI?.openTaskView?.());

function lyricsLines() {
  return String(settings.lyricsText || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function renderLyrics({ reset = false } = {}) {
  const lines = lyricsLines();
  if (reset || lyricsIndex >= lines.length) lyricsIndex = 0;
  const hasLyrics = Boolean(settings.lyricsBar && lines.length);
  lyricsStatus.hidden = !hasLyrics;
  lyricsMeta.textContent = [settings.lyricsTitle, settings.lyricsArtist].filter(Boolean).join(' · ');
  lyricsMeta.hidden = !lyricsMeta.textContent;
  lyricsLine.textContent = lines[lyricsIndex] || '在设置中添加歌词';
  lyricsStatus.title = settings.lyricsTitle ? `${settings.lyricsTitle}${settings.lyricsArtist ? ` · ${settings.lyricsArtist}` : ''}` : '状态栏歌词';
  document.querySelector('.dock-shell').classList.toggle('has-lyrics', hasLyrics);
  clearInterval(lyricsTimer);
  lyricsTimer = null;
  if (!isSettingsWindow && hasLyrics && isForegroundActive() && settings.lyricsAutoPlay && lines.length > 1) {
    lyricsTimer = setInterval(() => {
      lyricsIndex = (lyricsIndex + 1) % lines.length;
      lyricsLine.classList.remove('is-changing');
      requestAnimationFrame(() => {
        lyricsLine.classList.add('is-changing');
        lyricsLine.textContent = lines[lyricsIndex];
      });
    }, Math.max(1, Number(settings.lyricsInterval) || 4) * 1000);
  }
}

lyricsStatus.addEventListener('click', () => {
  openLyricsDialog();
});

function openLyricsDialog() {
  const form = lyricsForm;
  form.elements.title.value = settings.lyricsTitle || '';
  form.elements.artist.value = settings.lyricsArtist || '';
  form.elements.lyrics.value = settings.lyricsText || '';
  form.elements.autoPlay.checked = settings.lyricsAutoPlay !== false;
  form.elements.interval.value = Math.max(1, Math.min(12, Number(settings.lyricsInterval) || 4));
  document.querySelector('#lyricsIntervalValue').textContent = `${form.elements.interval.value} 秒`;
  document.querySelector('#lyricsError').textContent = '';
  lyricsDialog.showModal();
}

document.querySelector('#editLyricsButton').addEventListener('click', openLyricsDialog);
document.querySelector('#closeLyricsButton').addEventListener('click', () => lyricsDialog.close());
document.querySelector('#cancelLyricsButton').addEventListener('click', () => lyricsDialog.close());
document.querySelector('#lyricsInterval').addEventListener('input', (event) => {
  document.querySelector('#lyricsIntervalValue').textContent = `${event.currentTarget.value} 秒`;
});
lyricsForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(lyricsForm);
  const text = String(data.get('lyrics') || '').trim();
  if (!text) {
    document.querySelector('#lyricsError').textContent = '请先输入至少一行歌词';
    return;
  }
  settings.lyricsTitle = String(data.get('title') || '').trim();
  settings.lyricsArtist = String(data.get('artist') || '').trim();
  settings.lyricsText = text;
  settings.lyricsAutoPlay = data.get('autoPlay') === 'on';
  settings.lyricsInterval = Number(data.get('interval')) || 4;
  lyricsIndex = 0;
  persistPreferences();
  renderLyrics({ reset: true });
  lyricsDialog.close();
  showToast('状态栏歌词已保存');
});

function renderBattery(battery) {
  if (!battery || !Number.isFinite(battery.level)) {
    batteryStatus.hidden = true;
    return;
  }
  batteryStatus.hidden = false;
  batteryStatus.style.setProperty('--battery-level', `${Math.max(0, Math.min(100, battery.level))}%`);
  batteryStatus.classList.toggle('charging', Boolean(battery.charging));
  batteryStatus.title = battery.charging ? `电量 ${battery.level}% · 正在充电` : `电量 ${battery.level}%`;
  batteryStatus.setAttribute('aria-label', batteryStatus.title);
  batteryStatus.textContent = `${battery.level}%`;
  scheduleReportHitRects();
}

async function refreshBattery() {
  if (isSettingsWindow || !settings.systemInfo || !isForegroundActive() || batteryPending || !window.dockAPI?.getBattery) return;
  batteryPending = true;
  try {
    const battery = await window.dockAPI.getBattery();
    if (settings.systemInfo && isForegroundActive()) renderBattery(battery);
  } catch { renderBattery(null); }
  finally { batteryPending = false; }
}

const sysMonitorStatus = document.querySelector('#sysMonitorStatus');
let sysMonitorTimer = null;
let sysMonitorPending = false;

function formatCompactRate(bps) {
  const n = Math.max(0, Number(bps) || 0);
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)}G`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)}M`;
  if (n >= 1024) return `${Math.round(n / 1024)}K`;
  return `${Math.round(n)}B`;
}

function renderSystemMonitor(snap) {
  if (snap?.supported) recordPerfSample(snap);
  if (!sysMonitorStatus) return;
  const visible = Boolean(!isSettingsWindow && settings.showSystemMonitor && snap?.supported);
  sysMonitorStatus.hidden = !visible;
  dockShell.classList.toggle('has-sysmon', visible);
  if (!visible) return;
  const down = formatCompactRate(snap.netDownBps);
  const up = formatCompactRate(snap.netUpBps);
  sysMonitorStatus.textContent = `CPU ${snap.cpuPercent}% · MEM ${snap.memPercent}% · ↓${down} ↑${up}`;
  sysMonitorStatus.title = `CPU ${snap.cpuPercent}% | 内存 ${snap.memUsedGb}/${snap.memTotalGb} GB (${snap.memPercent}%) | 下载 ${down}/s · 上传 ${up}/s（点击展开实时性能小卡）`;
  scheduleReportHitRects();
}

async function refreshSystemMonitor() {
  if (isSettingsWindow || isTopBarWindow || !settings.showSystemMonitor || !isForegroundActive() || sysMonitorPending || !window.dockAPI?.getSystemMonitor) return;
  sysMonitorPending = true;
  try {
    const snap = await window.dockAPI.getSystemMonitor();
    if (settings.showSystemMonitor && isForegroundActive()) renderSystemMonitor(snap);
  } catch {}
  finally { sysMonitorPending = false; }
}

function syncSystemMonitorTimer() {
  clearInterval(sysMonitorTimer);
  sysMonitorTimer = null;
  if (isSettingsWindow || isTopBarWindow || !settings.showSystemMonitor || !isForegroundActive() || !window.dockAPI?.getSystemMonitor) {
    if (sysMonitorStatus) sysMonitorStatus.hidden = true;
    dockShell.classList.remove('has-sysmon');
    return;
  }
  void refreshSystemMonitor();
  sysMonitorTimer = setInterval(() => void refreshSystemMonitor(), 2000);
}

sysMonitorStatus?.addEventListener('click', () => void togglePerfFlyout());

const WEATHER_CACHE_KEY = 'lume-dock-weather-cache-v1';
let weatherTimer = null;
let weatherPending = false;
let lastWeatherSnap = null;

function syncSystemInfoTimers() {
  clearInterval(timeTimer);
  clearInterval(batteryTimer);
  timeTimer = null;
  batteryTimer = null;
  syncSystemMonitorTimer();
  syncWeatherTimer();
  if (isSettingsWindow || !settings.systemInfo || !isForegroundActive()) {
    batteryStatus.hidden = true;
    return;
  }
  updateSystemTime();
  timeTimer = setInterval(updateSystemTime, 30_000);
  void refreshBattery();
  batteryTimer = setInterval(() => void refreshBattery(), 60_000);
  scheduleReportHitRects();
}

syncSystemInfoTimers();
document.addEventListener('visibilitychange', () => {
  syncSystemInfoTimers();
  renderLyrics();
});
window.addEventListener('beforeunload', () => {
  clearInterval(timeTimer);
  clearInterval(batteryTimer);
  clearInterval(sysMonitorTimer);
  clearInterval(lyricsTimer);
});
let lastVolumeWheelAt = 0;
function handleVolumeWheel(event) {
  if (!window.dockAPI?.adjustVolume && !window.dockAPI?.setSystemVolume) return;
  const now = Date.now();
  if (now - lastVolumeWheelAt < 70) return;
  lastVolumeWheelAt = now;
  event.preventDefault();
  event.stopPropagation();
  const delta = event.deltaY < 0 ? 1 : -1;
  if (window.dockAPI?.adjustVolume) {
    void Promise.resolve(window.dockAPI.adjustVolume(delta, false)).then(() => void refreshSystemVolumeUI());
  }
}
const soundStatusEl = document.querySelector('#soundStatus');
soundStatusEl.addEventListener('click', () => void toggleVolumeFlyout());
soundStatusEl.addEventListener('wheel', handleVolumeWheel, { passive: false });
soundStatusEl.addEventListener('auxclick', (event) => {
  if (event.button === 1 && window.dockAPI?.adjustVolume) {
    event.preventDefault();
    void Promise.resolve(window.dockAPI.adjustVolume(0, true)).then(() => void refreshSystemVolumeUI());
  }
});
mediaStatus?.addEventListener('wheel', handleVolumeWheel, { passive: false });
document.querySelector('#wifiStatus')?.addEventListener('click', () => void openWifiFlyout());
document.querySelector('#bluetoothStatus')?.addEventListener('click', () => void window.dockAPI?.openTarget?.('ms-settings:bluetooth'));
document.querySelector('#displayStatus')?.addEventListener('click', () => void toggleVolumeFlyout());

function renderMediaBar() {
  const playing = Boolean(mediaState?.active && mediaState.status === 'Playing');
  window.lumeMediaPlaying = playing;
  refreshDynamicIconsInDock();
  const label = [mediaState?.title, mediaState?.artist].filter(Boolean).join(' · ') || '正在播放';
  const tbMediaChip = document.querySelector('#tbMediaChip');
  if (tbMediaChip) {
    tbMediaChip.hidden = !Boolean(mediaState?.active);
    const tbTitle = document.querySelector('#tbMediaTitle');
    const tbPlay = document.querySelector('#tbMediaPlay');
    if (tbTitle) tbTitle.textContent = label;
    if (tbPlay) tbPlay.textContent = playing ? '❚❚' : '▶';
  }
  const ccMediaCard = document.querySelector('#ccMediaCard');
  if (ccMediaCard) {
    ccMediaCard.classList.toggle('is-playing', playing);
    const ccTitle = document.querySelector('#ccMediaTitle');
    const ccArtist = document.querySelector('#ccMediaArtist');
    const ccPlay = document.querySelector('#ccMediaPlay');
    const isEn = activeLocale() === 'en-US';
    if (ccTitle) ccTitle.textContent = mediaState?.active ? (mediaState.title || (isEn ? 'Now Playing' : '正在播放')) : (isEn ? 'Not Playing' : '未在播放');
    if (ccArtist) ccArtist.textContent = mediaState?.active ? (mediaState.artist || '') : '';
    if (ccPlay) ccPlay.textContent = playing ? '❚❚' : '▶';
  }
  if (!mediaStatus) return;
  const visible = Boolean(!isSettingsWindow && !isTopBarWindow && settings.mediaBar && mediaState?.active);
  mediaStatus.hidden = !visible;
  dockShell.classList.toggle('has-media', visible);
  if (!visible) return;
  if (mediaTrack) mediaTrack.textContent = label;
  mediaStatus.title = `${label}（滚轮调音量）`;
  if (mediaPlayBtn) {
    mediaPlayBtn.textContent = playing ? '❚❚' : '▶';
    mediaPlayBtn.setAttribute('aria-label', playing ? '暂停播放' : '继续播放');
  }
  scheduleReportHitRects();
}
document.querySelector('#mediaPrevBtn')?.addEventListener('click', () => void window.dockAPI?.controlMedia?.('previous'));
document.querySelector('#mediaPlayBtn')?.addEventListener('click', () => void window.dockAPI?.controlMedia?.('play-pause'));
document.querySelector('#mediaNextBtn')?.addEventListener('click', () => void window.dockAPI?.controlMedia?.('next'));
mediaBarToggle?.addEventListener('change', () => {
  settings.mediaBar = mediaBarToggle.checked;
  persistPreferences();
  renderMediaBar();
  if (!isSettingsWindow && !isMirrorDock) void window.dockAPI?.setMediaEnabled?.(settings.mediaBar);
});
window.dockAPI?.onMediaStateChanged?.((next) => {
  mediaState = next || { available: false, active: false, title: '', artist: '', status: 'Idle' };
  renderMediaBar();
});

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}

function writeSharedState(updates, { replaceItems = false } = {}) {
  const written = [];
  try {
    for (let [key, value] of updates) {
      // A launch in the Dock must not overwrite a slider in the settings window.
      // Only persist fields this renderer actually edited since its last sync.
      if (!replaceItems && savedState.get(key) === value) continue;
      if (key === SETTINGS_KEY) {
        const merged = normalizeSettings(readJSON(SETTINGS_KEY, defaultSettings));
        for (const name of Object.keys(settings)) if (settings[name] !== savedSettings[name]) merged[name] = settings[name];
        settings = merged;
        value = JSON.stringify(settings);
      }
      if (key === STORAGE_KEY) {
        if (replaceItems) {
          const parsed = JSON.parse(value);
          const replaced = normalizeItems(parsed, [], true);
          if (replaced.length > 500) throw new Error('Dock capacity exceeded');
          items = replaced;
          value = JSON.stringify(items);
        } else {
          const base = JSON.parse(savedState.get(key));
          const current = normalizeItems(readJSON(key, base), base, true);
          const merged = mergeItemChanges(base, current, items);
          if (merged.length > 500) throw new Error('Dock capacity exceeded');
          items = merged;
          value = JSON.stringify(items);
        }
      }
      if (key === LIBRARY_KEY) {
        const base = JSON.parse(savedState.get(key));
        const current = normalizeItems(readJSON(key, base), base, false, 2000);
        const existingIds = new Set(base.map(item => item.id));
        const incomingIds = new Set(libraryItems.filter(item => !existingIds.has(item.id)).map(item => item.id));
        const merged = mergeItemChanges(base, current, libraryItems);
        libraryItems = normalizeItems([...merged.filter(item => incomingIds.has(item.id)), ...merged], [], false, 2000);
        value = JSON.stringify(libraryItems);
      }
      if (key === DISMISSED_KEY) {
        const base = new Set(JSON.parse(savedState.get(key)));
        const current = readJSON(key, []);
        const merged = new Set(Array.isArray(current) ? current : []);
        for (const target of base) if (!dismissedTargets.has(target)) merged.delete(target);
        for (const target of dismissedTargets) if (!base.has(target)) merged.add(target);
        dismissedTargets = new Set([...merged].slice(0, 500));
        value = JSON.stringify([...dismissedTargets]);
      }
      const previous = localStorage.getItem(key);
      localStorage.setItem(key, value);
      written.push([key, previous, value]);
    }
    for (const [key, , value] of written) savedState.set(key, value);
    savedSettings = { ...settings };
    if (written.length && window.dockAPI?.notifySharedState) {
      const settingsEntry = written.find(([key]) => key === SETTINGS_KEY);
      window.dockAPI.notifySharedState(settingsEntry ? settingsEntry[2] : null);
    }
    return true;
  } catch {
    for (const [key, previous] of written.reverse()) {
      try {
        if (previous === null) localStorage.removeItem(key);
        else localStorage.setItem(key, previous);
      } catch { /* Storage may remain unavailable; never acknowledge an import. */ }
    }
    statusCopy.textContent = '本地配置保存失败';
    showToast('本地配置保存失败，空间不足或数据无效');
    return false;
  }
}

function syncActiveProfileItems() {
  profileState = {
    activeId: profileState.activeId,
    list: profileState.list.map(p => p.id === profileState.activeId ? { ...p, items } : p),
  };
}

function save() {
  if (items.length > 500) { showToast('程序坞最多容纳 500 个入口，请先移除一些入口'); return false; }
  syncActiveProfileItems();
  const result = writeSharedState([
    [STORAGE_KEY, JSON.stringify(items)], [SETTINGS_KEY, JSON.stringify(settings)],
    [DISMISSED_KEY, JSON.stringify([...dismissedTargets].slice(0, 500))],
    [RECENT_KEY, JSON.stringify(recentItems.slice(0, 20))],
    [LIBRARY_KEY, JSON.stringify(libraryItems)],
    [PROFILES_KEY, JSON.stringify(profileState)],
  ]);
  if (result) {
    statusCopy.textContent = `已固定 ${items.filter(item => item.type !== 'separator').length} 个应用`;
    renderProfileBar();
  }
  return result;
}

function recordRecent(item) {
  if (!item?.target) return;
  const key = targetKey(item.target);
  const aliases = new Set([key, ...(Array.isArray(item.aliases) ? item.aliases.map(targetKey) : [])]);
  const existingCount = recentItems.reduce((sum, entry) => aliases.has(targetKey(entry.target)) ? sum + (Number(entry.count) || 1) : sum, 0);
  const nextCount = Math.min(9999, existingCount + 1);
  recentItems = normalizeRecent([
    { ...item, target: item.target, count: nextCount },
    ...recentItems.filter((entry) => !aliases.has(targetKey(entry.target))),
  ]);
  writeSharedState([[RECENT_KEY, JSON.stringify(recentItems)]]);
  clearTimeout(runningLaunchTimer);
  runningLaunchTimer = null;
  if (!powerPaused) runningLaunchTimer = setTimeout(() => void refreshRunningIndicators(true), 1500);
}

function commitItems(nextItems, nextDismissed = dismissedTargets) {
  const previous = { items, dismissedTargets, libraryItems, profileState };
  const keptIds = new Set(flattenPinnedApps(nextItems).map(item => item.id));
  // Removing a fixed entry must retain a searchable entry in All Apps.
  libraryItems = normalizeItems([...flattenPinnedApps(items).filter(item => item.target && !keptIds.has(item.id)), ...libraryItems], [], false, 2000);
  items = nextItems;
  dismissedTargets = nextDismissed;
  if (save()) return true;
  ({ items, dismissedTargets, libraryItems, profileState } = previous);
  return false;
}

let lastManualProfileSwitchAt = 0;

function parseProfileMatchTokens(raw) {
  return String(raw || '')
    .split(/[,，;\n]+/)
    .map(s => s.trim().toLowerCase().replace(/\.exe$/i, ''))
    .filter(s => s.length >= 2);
}

function maybeAutoSwitchProfile(windowList) {
  if (isSettingsWindow || isMirrorDock || isTopBarWindow) return;
  if (!settings.autoProfileSwitch || profileState.list.length <= 1) return;
  if (Date.now() - lastManualProfileSwitchAt < 30000) return;
  const activeWin = Array.isArray(windowList) ? windowList.find(w => w?.active && !w.minimized) : null;
  if (!activeWin) return;
  const base = exeBasename(activeWin.exe || '').replace(/\.exe$/i, '');
  const hay = `${base} ${String(activeWin.appName || '').toLowerCase()} ${String(activeWin.title || '').toLowerCase()}`;
  const matched = profileState.list.find(p => {
    const tokens = parseProfileMatchTokens(p.matchApps);
    return tokens.some(tok => base === tok || hay.includes(tok));
  });
  if (matched && matched.id !== profileState.activeId) {
    switchProfile(matched.id, { auto: true });
  }
}

function renderProfileBar() {
  if (!profileBar) return;
  profileBar.replaceChildren();
  for (const profile of profileState.list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'profile-pill';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(profile.id === profileState.activeId));
    btn.dataset.profileId = profile.id;
    btn.textContent = `${profile.name} (${profile.items.filter(i => i.type !== 'separator').length})`;
    profileBar.appendChild(btn);
  }
  const addBtn = document.querySelector('#addProfileButton');
  const delBtn = document.querySelector('#deleteProfileButton');
  if (addBtn) addBtn.disabled = profileState.list.length >= 6;
  if (delBtn) delBtn.disabled = profileState.list.length <= 1;
  const ruleInput = document.querySelector('#profileMatchAppsInput');
  const currentProfile = profileState.list.find(p => p.id === profileState.activeId);
  if (ruleInput && document.activeElement !== ruleInput) {
    ruleInput.value = currentProfile?.matchApps || '';
  }
}

function switchProfile(profileId, { auto = false } = {}) {
  const target = profileState.list.find(p => p.id === profileId);
  if (!target || target.id === profileState.activeId) return false;
  syncActiveProfileItems();
  const prevItems = items;
  const nextItems = normalizeItems(target.items, [], true);
  const nextProfiles = {
    activeId: target.id,
    list: profileState.list.map(p => p.id === target.id ? { ...p, items: nextItems } : p),
  };
  if (!writeSharedState([
    [STORAGE_KEY, JSON.stringify(nextItems)],
    [PROFILES_KEY, JSON.stringify(nextProfiles)],
  ], { replaceItems: true })) {
    items = prevItems;
    return false;
  }
  profileState = nextProfiles;
  items = nextItems;
  if (!auto) lastManualProfileSwitchAt = Date.now();
  closeGroupPopover({ restoreHeight: false });
  closeFolderStack({ restoreHeight: false });
  statusCopy.textContent = `已固定 ${items.filter(item => item.type !== 'separator').length} 个应用`;
  renderProfileBar();
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (launcher.isOpen()) launcher.render({ preserveScroll: true });
  syncRunningTimer();
  showToast(auto ? `已随前景软件切换场景：${target.name}` : `已切换场景：${target.name}`);
  return true;
}

profileBar?.addEventListener('click', (event) => {
  const pill = event.target.closest('.profile-pill[data-profile-id]');
  if (pill) switchProfile(pill.dataset.profileId);
});

document.querySelector('#addProfileButton')?.addEventListener('click', () => {
  if (profileState.list.length >= 6) { showToast('最多可创建 6 个场景模式'); return; }
  profileDialogMode = 'create';
  profileDialogTitle.textContent = '新建场景';
  profileNameInput.value = '';
  profileCloneRow.hidden = false;
  profileCloneToggle.checked = true;
  profileError.textContent = '';
  profileDialog.showModal();
  profileNameInput.focus();
});

document.querySelector('#renameProfileButton')?.addEventListener('click', () => {
  const current = profileState.list.find(p => p.id === profileState.activeId);
  if (!current) return;
  profileDialogMode = 'rename';
  profileDialogTitle.textContent = '重命名场景';
  profileNameInput.value = current.name;
  profileCloneRow.hidden = true;
  profileError.textContent = '';
  profileDialog.showModal();
  profileNameInput.focus();
  profileNameInput.select();
});

document.querySelector('#deleteProfileButton')?.addEventListener('click', () => {
  if (profileState.list.length <= 1) { showToast('至少保留一个场景'); return; }
  const current = profileState.list.find(p => p.id === profileState.activeId);
  const remaining = profileState.list.filter(p => p.id !== profileState.activeId);
  const fallback = remaining[0];
  const prevItems = items;
  const nextItems = normalizeItems(fallback.items, [], true);
  const nextProfiles = {
    activeId: fallback.id,
    list: remaining.map(p => p.id === fallback.id ? { ...p, items: nextItems } : p),
  };
  if (!writeSharedState([
    [STORAGE_KEY, JSON.stringify(nextItems)],
    [PROFILES_KEY, JSON.stringify(nextProfiles)],
  ], { replaceItems: true })) {
    items = prevItems;
    return;
  }
  profileState = nextProfiles;
  items = nextItems;
  closeGroupPopover({ restoreHeight: false });
  closeFolderStack({ restoreHeight: false });
  statusCopy.textContent = `已固定 ${items.filter(item => item.type !== 'separator').length} 个应用`;
  renderProfileBar();
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (launcher.isOpen()) launcher.render({ preserveScroll: true });
  syncRunningTimer();
  showToast(`已删除场景“${current?.name || ''}”，已切回“${fallback.name}”`);
});

profileForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = boundedString(profileNameInput.value, 16);
  if (!name) { profileError.textContent = '请输入场景名称'; return; }
  if (profileDialogMode === 'rename') {
    const nextProfiles = {
      activeId: profileState.activeId,
      list: profileState.list.map(p => p.id === profileState.activeId ? { ...p, name } : p),
    };
    if (!writeSharedState([[PROFILES_KEY, JSON.stringify(nextProfiles)]])) return;
    profileState = nextProfiles;
    renderProfileBar();
    profileDialog.close();
    showToast(`场景已重命名为“${name}”`);
    return;
  }
  if (profileState.list.length >= 6) { profileError.textContent = '最多可创建 6 个场景模式'; return; }
  syncActiveProfileItems();
  const prevItems = items;
  const id = `profile-${Date.now()}`;
  const seeded = profileCloneToggle.checked ? normalizeItems(JSON.parse(JSON.stringify(items)), [], true) : [];
  const nextProfiles = {
    activeId: id,
    list: [...profileState.list, { id, name, items: seeded }],
  };
  if (!writeSharedState([
    [STORAGE_KEY, JSON.stringify(seeded)],
    [PROFILES_KEY, JSON.stringify(nextProfiles)],
  ], { replaceItems: true })) {
    items = prevItems;
    return;
  }
  profileState = nextProfiles;
  items = seeded;
  closeGroupPopover({ restoreHeight: false });
  closeFolderStack({ restoreHeight: false });
  statusCopy.textContent = `已固定 ${items.filter(item => item.type !== 'separator').length} 个应用`;
  renderProfileBar();
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (launcher.isOpen()) launcher.render({ preserveScroll: true });
  syncRunningTimer();
  profileDialog.close();
  showToast(`已创建并切换到场景“${name}”`);
});

function targetName(target) {
  const normalized = String(target).replaceAll('\\', '/');
  const basename = normalized.split('/').filter(Boolean).at(-1) || target;
  return basename.replace(/\.(lnk|url|exe|bat|cmd|ps1)$/i, '').slice(0, 40) || '新入口';
}

function addDroppedTargets(paths) {
  const candidates = [...new Set(paths.map(safeTarget).filter(Boolean))];
  const nextDismissed = new Set(dismissedTargets);
  const existing = new Set(flattenPinnedApps(items).map((item) => targetKey(item.target)).filter(Boolean));
  const added = [];
  for (const target of candidates) {
    const key = targetKey(target);
    if (existing.has(key)) continue;
    existing.add(key);
    nextDismissed.delete(key);
    added.push({ id: `dropped-${Date.now()}-${Math.random().toString(16).slice(2)}`, name: targetName(target), target, glyph: targetName(target).slice(0, 1).toUpperCase(), color: 'blue', pinned: true });
  }
  if (!added.length) {
    showToast('这些入口已经在程序坞中');
    return 0;
  }
  if (!commitItems([...items, ...added], nextDismissed)) return 0;
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  showToast(`已添加 ${added.length} 个入口`);
  return added.length;
}

function addDroppedTargetsToGroup(groupId, paths) {
  const group = items.find(entry => entry.id === groupId && entry.type === 'group');
  if (!group) return 0;
  const candidates = [...new Set(paths.map(safeTarget).filter(Boolean))];
  const existing = new Set(flattenPinnedApps(items).map(entry => targetKey(entry.target)).filter(Boolean));
  const nextDismissed = new Set(dismissedTargets);
  const fresh = [];
  const remainingSlots = Math.max(0, 32 - (group.children?.length || 0));
  for (const target of candidates) {
    if (fresh.length >= remainingSlots) break;
    const key = targetKey(target);
    if (existing.has(key)) continue;
    existing.add(key);
    nextDismissed.delete(key);
    fresh.push({ id: `group-drop-${Date.now()}-${Math.random().toString(16).slice(2)}`, name: targetName(target), target, glyph: targetName(target).slice(0, 1).toUpperCase(), color: 'blue', pinned: true });
  }
  if (!fresh.length) {
    showToast(remainingSlots === 0 ? '该分组最多容纳 32 个应用' : '这些入口已经在程序坞中');
    return 0;
  }
  const nextItems = items.map(entry => entry.id === groupId ? { ...entry, children: [...(entry.children || []), ...fresh] } : entry);
  if (!commitItems(nextItems, nextDismissed)) return 0;
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (groupPopoverState?.groupId === groupId) renderGroupPopover();
  pulseDockItem(groupId);
  showToast(`已将 ${fresh.length} 个入口加入分组“${group.name}”`);
  return fresh.length;
}

function exportPayload() {
  customIconStore.sync();
  syncActiveProfileItems();
  syncActiveProfileItems();
  let exportedNotes = [];
  try {
    const rawNotes = JSON.parse(localStorage.getItem('lume-dock-quick-notes-v1') || '[]');
    if (Array.isArray(rawNotes)) {
      exportedNotes = rawNotes
        .filter(n => n && typeof n.text === 'string' && n.text.trim())
        .slice(0, 100)
        .map(n => ({ id: String(n.id || ''), text: n.text.slice(0, 200), done: Boolean(n.done) }));
    }
  } catch {}
  return {
    format: 'lume-dock-config',
    version: 2,
    exportedAt: new Date().toISOString(),
    items,
    settings,
    profiles: profileState,
    recentItems,
    libraryItems,
    customIcons: customIconStore.export(),
    dismissedTargets: [...dismissedTargets],
    quickNotes: exportedNotes,
  };
}

function diagnosticSummary() {
  customIconStore.sync();
  const customRecords = customIconStore.export?.();
  const { lyricsTitle, lyricsArtist, lyricsText, quickBookmarks, quickSnippets, customSearchEngines, weatherCity, ...safePreferences } = settings;
  return {
    preferences: safePreferences,
    counts: {
      pinnedItems: items.filter(item => item.type !== 'separator').length,
      separators: items.filter(item => item.type === 'separator').length,
      libraryItems: libraryItems.length,
      recentItems: recentItems.length,
      dismissedTargets: dismissedTargets.size,
      customIcons: Array.isArray(customRecords) ? customRecords.length : 0,
      lyricsLines: lyricsLines().length,
    },
  };
}

let diagnosticsExportPending = false;
async function exportDiagnostics() {
  if (diagnosticsExportPending) return;
  if (!window.dockAPI?.exportDiagnostics) { showToast('请在 Lume Dock 应用中导出诊断报告'); return; }
  const button = document.querySelector('#exportDiagnosticsButton');
  diagnosticsExportPending = true;
  if (button) button.disabled = true;
  try {
    const result = await window.dockAPI.exportDiagnostics(diagnosticSummary());
    if (result.ok) showToast('诊断报告已导出（已脱敏，未上传）');
    else if (!result.canceled) showToast(result.message || '导出诊断报告失败');
  } catch { showToast('导出诊断报告失败，请重试'); }
  finally {
    diagnosticsExportPending = false;
    if (button) button.disabled = false;
  }
}

async function exportConfig() {
  try {
    if (!window.dockAPI?.exportConfig) { showToast('请在 Lume Dock 应用中导出配置'); return; }
    const payload = exportPayload();
    const result = await window.dockAPI.exportConfig(payload);
    if (result.ok) {
      const pinnedCount = payload.items.filter(i => i.type !== 'separator').length;
      const profileCount = payload.profiles?.list?.length || 1;
      const iconCount = Array.isArray(payload.customIcons) ? payload.customIcons.length : 0;
      const noteCount = Array.isArray(payload.quickNotes) ? payload.quickNotes.length : 0;
      const extras = [
        `${pinnedCount} 项固定`,
        `${profileCount} 套场景`,
        iconCount ? `${iconCount} 个自定义图标` : '',
        noteCount ? `${noteCount} 条便签` : '',
      ].filter(Boolean).join(' · ');
      showToast(`完整备份已导出（${extras}）`);
    } else if (!result.canceled) showToast(result.message || '导出配置失败');
  } catch { showToast('导出配置失败，请重试'); }
}

function validImportedItems(value) {
  if (!Array.isArray(value)) return [];
  return normalizeItems(value, []).map((item, index) => ({ ...item, id: `imported-${Date.now()}-${index}` }));
}

function applyImportedConfigData(data, { toastPrefix = '已导入配置', copiedShortcuts = 0 } = {}) {
  const importedItems = validImportedItems(data?.items);
  const existing = new Set(flattenPinnedApps(items).map((item) => targetKey(item.target)).filter(Boolean));
  const fresh = [];
  for (const item of importedItems) {
    if (item.type === 'separator') {
      fresh.push(item);
    } else if (item.type === 'group') {
      const keptChildren = (item.children || []).filter(c => !existing.has(targetKey(c.target)));
      for (const c of keptChildren) existing.add(targetKey(c.target));
      fresh.push({ ...item, children: keptChildren });
    } else if (!existing.has(targetKey(item.target))) {
      existing.add(targetKey(item.target));
      fresh.push(item);
    }
  }
  const previous = { items, settings, recentItems, dismissedTargets, libraryItems, profileState };
  const previousIcons = localStorage.getItem(window.customIcons.STORAGE_KEY);
  const previousNotes = localStorage.getItem('lume-dock-quick-notes-v1');
  items = [...items, ...fresh].slice(0, 500);
  if (data?.settings && typeof data.settings === 'object' && !Array.isArray(data.settings)) settings = normalizeSettings({ ...settings, ...data.settings });
  if (Array.isArray(data?.dismissedTargets)) dismissedTargets = new Set(data.dismissedTargets.map(safeTarget).filter(Boolean).slice(0, 500));
  if (Array.isArray(data?.recentItems)) recentItems = normalizeRecent(data.recentItems);
  if (Array.isArray(data?.libraryItems)) libraryItems = normalizeItems([...libraryItems, ...data.libraryItems], [], false, 2000);
  if (data?.profiles) profileState = normalizeProfiles(data.profiles, items);
  else syncActiveProfileItems();
  let customIconsWritten = false;
  let notesWritten = false;
  let importedNoteCount = 0;
  try {
    if (data?.customIcons !== undefined) { customIconStore.import(data.customIcons); customIconsWritten = true; }
    if (Array.isArray(data?.quickNotes)) {
      const cleanNotes = data.quickNotes
        .filter(n => n && typeof n.text === 'string' && n.text.trim())
        .slice(0, 100)
        .map((n, idx) => ({ id: String(n.id || `imp-note-${Date.now()}-${idx}`), text: n.text.slice(0, 200), done: Boolean(n.done) }));
      importedNoteCount = cleanNotes.length;
      localStorage.setItem('lume-dock-quick-notes-v1', JSON.stringify(cleanNotes));
      notesWritten = true;
    }
    if (!save()) throw new Error('本地配置保存失败');
  } catch (failure) {
    ({ items, settings, recentItems, dismissedTargets, libraryItems, profileState } = previous);
    if (customIconsWritten) {
      if (previousIcons === null) localStorage.removeItem(window.customIcons.STORAGE_KEY);
      else localStorage.setItem(window.customIcons.STORAGE_KEY, previousIcons);
      customIconStore.sync();
    }
    if (notesWritten) {
      if (previousNotes === null) localStorage.removeItem('lume-dock-quick-notes-v1');
      else localStorage.setItem('lume-dock-quick-notes-v1', previousNotes);
    }
    showToast(failure.message || '导入配置失败');
    return false;
  }
  themeSelect.value = ['system', 'light', 'dark'].includes(settings.theme) ? settings.theme : 'dark';
  applyTheme();
  applyLanguage({ rerender: false });
  applyGlassSettings();
  applyDockPreferences();
  syncPreferenceControls();
  renderProfileBar();
  if (notesWritten && typeof renderQuickNotes === 'function') renderQuickNotes();
  void window.dockAPI?.setFullscreenHide?.(settings.hideOnFullscreen);
  for (const [id, outputId, unit] of glassControls) {
    document.querySelector(`#${id}`).value = settings[id];
    document.querySelector(`#${outputId}`).textContent = `${settings[id]}${unit}`;
  }
  for (const key of ['autoHide', 'launch', 'magnify', 'systemInfo']) {
    const toggle = document.querySelector(`#${key}Toggle`);
    if (toggle) toggle.checked = Boolean(settings[key]);
  }
  recycleBinToggle.checked = Boolean(settings.showRecycleBin);
  lyricsToggle.checked = Boolean(settings.lyricsBar);
  lyricsConfig.hidden = !settings.lyricsBar;
  renderLyrics({ reset: true });
  document.body.classList.toggle('no-magnify', !settings.magnify);
  dockShell.classList.toggle('system-info-disabled', !settings.systemInfo);
  void window.dockAPI?.setDesktopOnly?.(settings.desktopOnly !== false);
  void window.dockAPI?.setAutoHide?.(Boolean(settings.autoHide));
  void window.dockAPI?.setDodgeWindow?.(Boolean(settings.dodgeWindow));
  if (window.dockAPI?.setTaskbarMode) void window.dockAPI.setTaskbarMode(settings.taskbarMode || 'off');
  else void window.dockAPI?.setTaskbarAutoHide?.(Boolean(settings.hideTaskbar));
  void window.dockAPI?.setDisplayMode?.(settings.displayMode);
  void window.dockAPI?.setMediaEnabled?.(Boolean(settings.mediaBar));
  void window.dockAPI?.setLauncherShortcut?.(settings.launcherShortcut);
  void window.dockAPI?.setBossKey?.(settings.bossKey || '');
  void window.dockAPI?.setTopBar?.(Boolean(settings.topBar));
  void window.dockAPI?.setClipboardHistory?.(Boolean(settings.clipboardHistory));
  void window.dockAPI?.setSlotShortcutMode?.(settings.slotShortcutMode);
  void window.dockAPI?.setLoginItem?.(Boolean(settings.launch));
  syncSystemInfoTimers();
  syncDynamicRunningSection();
  renderDock();
  if (launcher.isOpen()) launcher.render({ preserveScroll: true });
  syncRunningTimer();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  const shortcutNote = copiedShortcuts > 0 ? `，同步 ${copiedShortcuts} 个收纳快捷方式` : '';
  const noteText = importedNoteCount > 0 ? `、${importedNoteCount} 条便签` : '';
  showToast(`${toastPrefix}，新增 ${fresh.length} 个入口${noteText}${shortcutNote}`);
  return true;
}

async function importConfig() {
  try {
    if (!window.dockAPI?.importConfig) { showToast('请在 Lume Dock 应用中导入配置'); return; }
    const result = await window.dockAPI.importConfig();
    if (!result.ok) { if (!result.canceled) showToast(result.message || '导入配置失败'); return; }
    applyImportedConfigData(result.data, { toastPrefix: '已导入配置' });
  } catch { showToast('导入配置失败，请重试'); }
}

let legacyMigrationPending = false;
async function checkLegacyMigration() {
  if (!window.dockAPI?.detectLegacyConfig) return;
  if (migrateLegacyButton) migrateLegacyButton.hidden = false;
  if (!legacyMigrationBanner) return;
  try {
    if (localStorage.getItem(MIGRATION_DISMISSED_KEY) === '1') {
      legacyMigrationBanner.hidden = true;
      return;
    }
    const info = await window.dockAPI.detectLegacyConfig();
    if (!info?.found) {
      legacyMigrationBanner.hidden = true;
      return;
    }
    const parts = [];
    if (info.itemCount) parts.push(`${info.itemCount} 个固定应用`);
    if (info.profileCount > 1) parts.push(`${info.profileCount} 个场景`);
    if (info.customIconCount) parts.push(`${info.customIconCount} 个自定义图标`);
    if (info.shortcutFiles) parts.push(`${info.shortcutFiles} 个收纳快捷方式`);
    if (legacyMigrationMeta) legacyMigrationMeta.textContent = parts.length ? `包含 ${parts.join(' · ')}，不会删除旧版数据` : '可一键无损同步旧版设置与快捷方式';
    legacyMigrationBanner.hidden = false;
  } catch {
    if (legacyMigrationBanner) legacyMigrationBanner.hidden = true;
  }
}

async function runLegacyMigration() {
  if (legacyMigrationPending) return;
  if (!window.dockAPI?.migrateLegacyConfig) { showToast('当前环境不支持旧版迁移，可使用“导入配置”'); return; }
  legacyMigrationPending = true;
  const runBtn = document.querySelector('#runLegacyMigrationBtn');
  if (runBtn) runBtn.disabled = true;
  if (migrateLegacyButton) migrateLegacyButton.disabled = true;
  try {
    const res = await window.dockAPI.migrateLegacyConfig();
    if (!res?.ok || !res.data) {
      showToast(res?.message || '未找到可迁移的旧版配置');
      return;
    }
    const ok = applyImportedConfigData(res.data, {
      toastPrefix: '已从旧版 Electron 迁移配置',
      copiedShortcuts: Number(res.copiedShortcuts) || 0,
    });
    if (ok) {
      try { localStorage.setItem(MIGRATION_DISMISSED_KEY, '1'); } catch {}
      if (legacyMigrationBanner) legacyMigrationBanner.hidden = true;
    }
  } catch {
    showToast('旧版配置迁移失败，可改用旧版导出 JSON 后导入');
  } finally {
    legacyMigrationPending = false;
    if (runBtn) runBtn.disabled = false;
    if (migrateLegacyButton) migrateLegacyButton.disabled = false;
  }
}
document.querySelector('#runLegacyMigrationBtn')?.addEventListener('click', () => void runLegacyMigration());
document.querySelector('#migrateLegacyButton')?.addEventListener('click', () => void runLegacyMigration());
document.querySelector('#dismissLegacyBannerBtn')?.addEventListener('click', () => {
  try { localStorage.setItem(MIGRATION_DISMISSED_KEY, '1'); } catch {}
  if (legacyMigrationBanner) legacyMigrationBanner.hidden = true;
});

let updateCheckPending = false;
let updateInstalling = false;
let pendingUpdateUrl = '';
let pendingUpdateInfo = null;

const updateDialog = document.querySelector('#updateDialog');
const updateVersionBadge = document.querySelector('#updateVersionBadge');
const updateMetaInfo = document.querySelector('#updateMetaInfo');
const updateNotes = document.querySelector('#updateNotes');
const updateProgressWrap = document.querySelector('#updateProgressWrap');
const updateProgressText = document.querySelector('#updateProgressText');
const updateProgressPct = document.querySelector('#updateProgressPct');
const updateProgressBar = document.querySelector('#updateProgressBar');
const updateProgressFill = document.querySelector('#updateProgressFill');
const updateError = document.querySelector('#updateError');
const updateManualButton = document.querySelector('#updateManualButton');
const updateCancelButton = document.querySelector('#updateCancelButton');
const updateInstallButton = document.querySelector('#updateInstallButton');
const closeUpdateDialogButton = document.querySelector('#closeUpdateDialog');

function formatUpdateBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  return `${(n / 1048576).toFixed(2)} MiB`;
}

function setUpdateProgressUI({ percent = 0, message = '' } = {}) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  if (updateProgressWrap) updateProgressWrap.hidden = false;
  if (updateProgressFill) updateProgressFill.style.width = `${pct}%`;
  if (updateProgressPct) updateProgressPct.textContent = `${pct}%`;
  if (updateProgressBar) updateProgressBar.setAttribute('aria-valuenow', String(pct));
  if (updateProgressText && message) updateProgressText.textContent = message;
}

function openUpdateDialog(info) {
  if (!updateDialog || !info) return;
  if (updateVersionBadge) updateVersionBadge.textContent = `v${info.currentVersion} → v${info.latestVersion}`;
  if (updateMetaInfo) {
    const sizeLabel = formatUpdateBytes(info.assetSize) || '—';
    updateMetaInfo.textContent = info.installKind === 'portable'
      ? tr('update.metaPortable', { size: sizeLabel })
      : tr('update.metaInstaller', { size: sizeLabel });
  }
  if (updateNotes) {
    const notesText = typeof info.releaseNotes === 'string' ? info.releaseNotes.trim() : '';
    updateNotes.textContent = notesText;
    updateNotes.hidden = !notesText;
  }
  if (updateError) updateError.textContent = '';
  if (!updateInstalling) {
    if (updateProgressWrap) updateProgressWrap.hidden = true;
    if (updateProgressFill) updateProgressFill.style.width = '0%';
    if (updateProgressPct) updateProgressPct.textContent = '0%';
    if (updateInstallButton) {
      updateInstallButton.disabled = false;
      updateInstallButton.textContent = tr('update.installNow');
    }
    if (updateCancelButton) {
      updateCancelButton.disabled = false;
      updateCancelButton.textContent = tr('update.later');
    }
    if (closeUpdateDialogButton) closeUpdateDialogButton.disabled = false;
  }
  if (updateManualButton) updateManualButton.hidden = !info.releaseUrl;
  if (!updateDialog.open) updateDialog.showModal();
}

async function startInAppUpdate() {
  if (updateInstalling || !pendingUpdateInfo || !window.dockAPI?.installUpdate) return;
  updateInstalling = true;
  if (updateError) updateError.textContent = '';
  if (updateInstallButton) {
    updateInstallButton.disabled = true;
    updateInstallButton.textContent = tr('update.installing');
  }
  if (updateCancelButton) updateCancelButton.textContent = tr('update.cancelDownload');
  if (closeUpdateDialogButton) closeUpdateDialogButton.disabled = true;
  setUpdateProgressUI({ percent: 0, message: '正在获取 SHA-256 校验文件…' });
  try {
    const res = await window.dockAPI.installUpdate({
      version: pendingUpdateInfo.latestVersion,
      installKind: pendingUpdateInfo.installKind,
      assetName: pendingUpdateInfo.assetName,
      assetUrl: pendingUpdateInfo.assetUrl,
      assetSize: pendingUpdateInfo.assetSize,
      checksumsUrl: pendingUpdateInfo.checksumsUrl,
    });
    if (res?.ok && res?.restarting) {
      setUpdateProgressUI({ percent: 100, message: res.message || '校验通过，正在自动安装并重启…' });
      if (updateCancelButton) updateCancelButton.disabled = true;
      showToast(res.message || '正在更新并自动重启 Lume Dock…');
      return;
    }
    if (res?.canceled) {
      if (updateProgressWrap) updateProgressWrap.hidden = true;
      showToast('已取消更新');
    } else {
      if (updateError) updateError.textContent = res?.message || '自动更新失败，可重试或点击左下角浏览器手动下载';
    }
  } catch {
    if (updateError) updateError.textContent = '自动更新发生异常，可重试或点击左下角浏览器手动下载';
  } finally {
    if (!updateCancelButton?.disabled) {
      updateInstalling = false;
      if (updateInstallButton) {
        updateInstallButton.disabled = false;
        updateInstallButton.textContent = tr('update.retry');
      }
      if (updateCancelButton) updateCancelButton.textContent = tr('update.later');
      if (closeUpdateDialogButton) closeUpdateDialogButton.disabled = false;
    }
  }
}

window.dockAPI?.onUpdateProgress?.((payload) => {
  if (!payload || typeof payload !== 'object') return;
  setUpdateProgressUI({ percent: payload.percent, message: payload.message });
});
updateInstallButton?.addEventListener('click', () => void startInAppUpdate());
updateManualButton?.addEventListener('click', () => {
  if (pendingUpdateInfo?.releaseUrl) void window.dockAPI?.openTarget?.(pendingUpdateInfo.releaseUrl);
});
function handleCancelOrCloseUpdate() {
  if (updateInstalling) {
    void window.dockAPI?.cancelUpdate?.();
    return;
  }
  updateDialog?.close();
}
updateCancelButton?.addEventListener('click', handleCancelOrCloseUpdate);
closeUpdateDialogButton?.addEventListener('click', handleCancelOrCloseUpdate);
updateDialog?.addEventListener('cancel', (event) => {
  if (updateInstalling) {
    event.preventDefault();
    void window.dockAPI?.cancelUpdate?.();
  }
});

async function checkForUpdates() {
  const button = document.querySelector('#checkUpdateButton');
  if (pendingUpdateInfo?.canAutoUpdate && typeof window.dockAPI?.installUpdate === 'function') {
    openUpdateDialog(pendingUpdateInfo);
    return;
  }
  if (pendingUpdateUrl) {
    void window.dockAPI?.openTarget?.(pendingUpdateUrl);
    return;
  }
  if (updateCheckPending) return;
  if (!window.dockAPI?.checkForUpdates) { showToast('请在 Lume Dock 应用中检查更新'); return; }
  updateCheckPending = true;
  if (button) { button.disabled = true; button.textContent = '检查中…'; }
  try {
    let timeoutId = null;
    const result = await Promise.race([
      window.dockAPI.checkForUpdates(),
      new Promise(resolve => {
        timeoutId = setTimeout(() => resolve({ ok: false, message: '检查更新超时，请检查网络或代理后重试' }), 18000);
      }),
    ]).finally(() => { if (timeoutId !== null) clearTimeout(timeoutId); });
    const hasNew = Boolean(result?.hasUpdate || result?.updateAvailable);
    if (!result?.ok) {
      showToast(result?.message || '检查更新失败，请稍后重试');
      if (button) button.textContent = '检查更新';
    } else if (hasNew) {
      pendingUpdateUrl = result.releaseUrl || '';
      if (result.canAutoUpdate && typeof window.dockAPI?.installUpdate === 'function') {
        pendingUpdateInfo = result;
        if (button) button.textContent = tr('update.buttonAvailable', { version: result.latestVersion });
        openUpdateDialog(result);
      } else {
        pendingUpdateInfo = null;
        if (button) button.textContent = tr('update.buttonManual', { version: result.latestVersion });
        showToast(`发现新版本 v${result.latestVersion}（当前 v${result.currentVersion}），再点按钮打开下载页`);
      }
    } else {
      pendingUpdateInfo = null;
      pendingUpdateUrl = '';
      if (button) {
        button.textContent = '已是最新';
        clearTimeout(checkForUpdates._resetTimer);
        checkForUpdates._resetTimer = setTimeout(() => {
          if (!updateCheckPending && !pendingUpdateInfo && !pendingUpdateUrl && button.textContent === '已是最新') {
            button.textContent = '检查更新';
          }
        }, 4000);
      }
      showToast(`当前已是最新版本（v${result.currentVersion}）`);
    }
  } catch {
    showToast('检查更新失败，请检查网络连接');
    if (button) button.textContent = '检查更新';
  } finally {
    updateCheckPending = false;
    if (button) button.disabled = false;
  }
}

document.querySelector('#exportConfigButton').addEventListener('click', () => void exportConfig());
document.querySelector('#checkUpdateButton')?.addEventListener('click', () => void checkForUpdates());
document.querySelector('#exportDiagnosticsButton')?.addEventListener('click', () => void exportDiagnostics());
document.querySelector('#importConfigButton').addEventListener('click', () => void importConfig());
const sponsorDialog = document.querySelector('#sponsorDialog');
document.querySelector('#sponsorButton')?.addEventListener('click', () => {
  if (sponsorDialog && !sponsorDialog.open) sponsorDialog.showModal();
});
sponsorDialog?.addEventListener('click', (event) => {
  if (event.target === sponsorDialog) sponsorDialog.close();
});

const DEFAULT_DROP_HINT = '释放以添加到程序坞';

function canAcceptDroppedFiles(item) {
  if (!item || item.type === 'separator' || typeof item.target !== 'string') return false;
  const target = item.target.trim();
  return /^(?:[a-z]:[\\/]|\\\\|\/).+\.(?:exe|lnk)$/i.test(target) || /^(?:notepad|notepad\.exe|wt|wt\.exe|code|code\.exe)$/i.test(target);
}

function resolveDropIntent(eventTarget) {
  const article = eventTarget?.closest?.('.dock-item');
  if (article?.dataset.systemId === 'recycle-bin') {
    return { mode: 'trash', article, hint: '释放以移入回收站', dropEffect: 'move' };
  }
  if (article?.dataset.runningExe) {
    const group = openWindowsByExe.get(article.dataset.runningExe);
    if (group?.exe) {
      const virtualItem = { id: `running:${group.exeKey}`, name: group.appName, target: group.exe };
      if (canAcceptDroppedFiles(virtualItem)) {
        return { mode: 'open-with', article, item: virtualItem, hint: `用 ${group.appName} 打开`, dropEffect: 'link' };
      }
    }
  }
  if (article?.dataset.id) {
    const item = items.find((entry) => entry.id === article.dataset.id);
    if (item?.type === 'group') {
      return { mode: 'add-to-group', article, item, hint: `释放以添加到分组“${item.name}”`, dropEffect: 'copy' };
    }
    if (canAcceptDroppedFiles(item)) {
      return { mode: 'open-with', article, item, hint: `用 ${item.name} 打开`, dropEffect: 'link' };
    }
  }
  return { mode: 'pin', article: null, hint: DEFAULT_DROP_HINT, dropEffect: 'copy' };
}

function clearDropHover() {
  dockRow.querySelectorAll('.dock-item.is-drop-hover, .dock-item.is-drop-danger').forEach((node) => {
    node.classList.remove('is-drop-hover', 'is-drop-danger');
  });
}

function applyDropVisual(intent) {
  clearDropHover();
  if (intent.article) {
    intent.article.classList.add('is-drop-hover');
    if (intent.mode === 'trash') intent.article.classList.add('is-drop-danger');
  }
  dockShell.classList.toggle('is-drop-target', intent.mode === 'pin');
  dropHint.classList.toggle('is-danger', intent.mode === 'trash');
  dropHint.textContent = intent.hint;
  dropHint.hidden = false;
}

function resetDropHint() {
  clearDropHover();
  dockShell.classList.remove('is-drop-target');
  dropHint.classList.remove('is-danger');
  dropHint.textContent = DEFAULT_DROP_HINT;
  dropHint.hidden = true;
}

function clearLaunchAnimations() {
  dockRow.querySelectorAll('.dock-item.is-launching').forEach((node) => {
    clearTimeout(node._launchBounceTimer);
    node.classList.remove('is-launching');
  });
}

function pulseDockArticle(article) {
  if (!article || isSettingsWindow || !isForegroundActive()) return;
  if (settings.clickSound && settings.clickSound !== 'off') {
    window.lumeSoundFx?.play?.(settings.clickSound);
  }
  if (settings.clickEffect === 'off') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  clearTimeout(article._launchBounceTimer);
  article.classList.remove('is-launching');
  void article.offsetWidth;
  article.classList.add('is-launching');
  const finish = () => {
    clearTimeout(article._launchBounceTimer);
    article.classList.remove('is-launching');
  };
  article.addEventListener('animationend', finish, { once: true });
  article._launchBounceTimer = setTimeout(finish, 680);
}

function pulseDockItem(id) {
  const article = [...dockRow.querySelectorAll('.dock-item[data-id]')].find((node) => node.dataset.id === id);
  pulseDockArticle(article);
}

resetDropHint();
window.addEventListener('dragend', resetDropHint);
window.addEventListener('blur', resetDropHint);
document.addEventListener('visibilitychange', () => { if (document.hidden) { resetDropHint(); clearLaunchAnimations(); } });
document.addEventListener('keydown', event => { if (event.key === 'Escape') { resetDropHint(); finishDockReorder({ commit: false }); } });

dockShell.addEventListener('dragenter', (event) => {
  if (![...event.dataTransfer?.types || []].includes('Files')) return;
  event.preventDefault();
  applyDropVisual(resolveDropIntent(event.target));
});
dockShell.addEventListener('dragover', (event) => {
  if (![...event.dataTransfer?.types || []].includes('Files')) return;
  event.preventDefault();
  const intent = resolveDropIntent(event.target);
  event.dataTransfer.dropEffect = intent.dropEffect;
  applyDropVisual(intent);
});
dockShell.addEventListener('dragleave', (event) => {
  if (event.relatedTarget && dockShell.contains(event.relatedTarget)) return;
  resetDropHint();
});
async function handleExternalFileDrop(eventTarget, paths) {
  const intent = resolveDropIntent(eventTarget);
  resetDropHint();
  if (!Array.isArray(paths) || !paths.length) return;
  if (intent.mode === 'trash') {
    if (!window.dockAPI?.trashFiles) { showToast('请在 Windows 应用中使用回收站'); return; }
    try {
      const result = await window.dockAPI.trashFiles(paths);
      if (result.ok) {
        pulseDockArticle(dockRow.querySelector('[data-system-id="recycle-bin"]'));
        setTimeout(() => void refreshRecycleBinState(true), 250);
        const extra = [];
        if (result.skipped) extra.push(`${result.skipped} 个受保护路径已跳过`);
        if (result.failed) extra.push(`${result.failed} 个未能移入`);
        showToast(`已将 ${result.trashed} 个项目移入回收站${extra.length ? `（${extra.join('，')}）` : ''}`);
      } else {
        showToast(result.message || '移入回收站失败');
      }
    } catch { showToast('移入回收站失败，请重试'); }
    return;
  }
  if (intent.mode === 'open-with' && intent.item) {
    if (!window.dockAPI?.openTargetWith) { showToast('请在桌面应用中使用拖入打开文件'); return; }
    try {
      const result = await window.dockAPI.openTargetWith(intent.item.target, paths);
      if (result.ok) {
        pulseDockItem(intent.item.id);
        recordRecent(intent.item);
        showToast(`已用 ${intent.item.name} 打开 ${result.count || paths.length} 个项目`);
      } else {
        showToast(result.message || `无法用 ${intent.item.name} 打开文件`);
      }
    } catch { showToast(`无法用 ${intent.item.name} 打开文件，请重试`); }
    return;
  }
  if (intent.mode === 'add-to-group' && intent.item) {
    addDroppedTargetsToGroup(intent.item.id, paths);
    return;
  }
  addDroppedTargets(paths);
}

window.__lumeExternalDrag = {
  over: (target) => applyDropVisual(resolveDropIntent(target)),
  leave: () => resetDropHint(),
  drop: (target, paths) => handleExternalFileDrop(target, paths),
};

dockShell.addEventListener('drop', async (event) => {
  const hasFiles = [...event.dataTransfer?.types || []].includes('Files');
  const paths = hasFiles ? [...(event.dataTransfer?.files || [])].map((file) => window.dockAPI?.getPathForFile?.(file) || file.path || '').filter(Boolean) : [];
  if (!hasFiles) { resetDropHint(); return; }
  event.preventDefault();
  await handleExternalFileDrop(event.target, paths);
});

function iconContent(item) {
  if (item?.type === 'group') {
    const custom = window.customIconStore?.get(item);
    if (custom) return `<img src="${escapeHtml(custom)}" alt="" draggable="false" />`;
    const preview = (Array.isArray(item.children) ? item.children : []).slice(0, 4);
    let cells = '';
    for (let i = 0; i < 4; i++) {
      const child = preview[i];
      if (!child) {
        cells += '<span class="dock-group-cell is-empty"></span>';
      } else {
        const src = window.dockIcons.preferred(child) || dockIconCache.get(targetKey(child.target)) || window.dockIcons.fallback(child);
        cells += `<span class="dock-group-cell" data-child-target="${escapeHtml(child.target)}"><img src="${escapeHtml(src)}" alt="" draggable="false" /></span>`;
      }
    }
    return `<span class="dock-group-grid" aria-hidden="true">${cells}</span>`;
  }
  const icon = window.dockIcons.preferred(item) || (item?.target ? dockIconCache.get(targetKey(item.target)) : null) || window.dockIcons.fallback(item);
  return `<img src="${escapeHtml(icon)}" alt="" draggable="false" />`;
}

function stylesFor(item) {
  const [bg, fg] = colorMap[item.color] || colorMap.amber;
  return `--icon-bg:${bg};--icon-color:${fg};`;
}

function renderDock() {
  if (isSettingsWindow) return;
  const runningSection = settings.showRunningApps && dynamicRunningApps.length
    ? `<article class="dock-item dock-separator dock-running-divider" role="separator" aria-label="运行中应用分隔线"><span></span></article>` + dynamicRunningApps.map(group => {
      const cachedIcon = runningIconCache.get(group.exeKey);
      const fakeItem = { id: `running:${group.exeKey}`, name: group.appName, target: group.exe, glyph: group.appName.slice(0, 1).toUpperCase(), color: 'blue' };
      const imgMarkup = cachedIcon ? `<img src="${escapeHtml(cachedIcon)}" alt="" draggable="false" />` : iconContent(fakeItem);
      const cls = `dock-item dock-running-item is-running${group.windows.length > 1 ? ' has-multi-windows' : ''}${group.active ? ' is-active-app' : ''}`;
      return `<article class="${cls}" data-running-exe="${escapeHtml(group.exeKey)}"${cachedIcon ? ' data-icon-loaded="true"' : ''}>
    <button class="dock-icon" style="${stylesFor({ color: 'blue' })}" type="button" aria-label="切换到 ${escapeHtml(group.appName)}（${group.windows.length} 个窗口）">${imgMarkup}</button>
    <span class="dock-label">${escapeHtml(group.appName)}</span>
  </article>`;
    }).join('')
    : '';
  const driveSection = settings.showRemovableDrives && removableDrives.length
    ? `<article class="dock-item dock-separator dock-drive-divider" role="separator" aria-label="可移动磁盘分隔线"><span></span></article>` + removableDrives.map(drive => {
      const iconUrl = window.dockIcons?.removableDriveIconDataUrl?.(drive.letter) || '';
      const tip = drive.sizeText ? `${drive.label} · ${drive.sizeText}（右键安全弹出）` : `${drive.label}（右键安全弹出）`;
      return `<article class="dock-item dock-drive-item" data-drive-letter="${escapeHtml(drive.letter)}" data-drive-root="${escapeHtml(drive.rootPath)}" title="${escapeHtml(tip)}">
    <button class="dock-icon" type="button" aria-label="${escapeHtml(tip)}"><img src="${escapeHtml(iconUrl)}" alt="" draggable="false" /></button>
    <span class="dock-label">${escapeHtml(drive.label)}</span>
  </article>`;
    }).join('')
    : '';
  const nativeDragAttr = window.__TAURI__?.core?.invoke ? 'draggable="false"' : 'draggable="true"';
  dockRow.innerHTML = `<article class="dock-item launcher-dock-item">
    <button class="dock-icon" id="appsButton" type="button" style="${stylesFor({ color: 'blue' })}" aria-label="${escapeHtml(tr('dock.openAppsAria'))}" aria-controls="launcherPanel">${iconContent({ id: 'apps', name: tr('dock.apps') })}</button>
    <span class="dock-label">${escapeHtml(tr('dock.apps'))}</span>
  </article>` + (settings.showRecycleBin ? `<article class="dock-item recycle-bin-item" data-system-id="recycle-bin">
    <button class="dock-icon" id="recycleBinButton" type="button" aria-label="${escapeHtml(recycleBinCount > 0 ? tr('dock.openRecycleCountAria', { count: recycleBinCount }) : tr('dock.openRecycleAria'))}">${iconContent({ id: 'recycle-bin', name: tr('dock.recycleBin'), full: recycleBinCount > 0 })}</button>
    <span class="dock-label">${escapeHtml(recycleBinCount > 0 ? tr('dock.recycleBinCount', { count: recycleBinCount }) : tr('dock.recycleBin'))}</span>
  </article>` : '') + items.map((item) => item.type === 'separator' ? `<article class="dock-item dock-separator" data-id="${escapeHtml(item.id)}" ${nativeDragAttr} role="separator" aria-label="${escapeHtml(tr('dock.separator'))}"><span></span></article>` : `<article class="dock-item${item.type === 'group' ? ' dock-group-item' : ''}" data-id="${escapeHtml(item.id)}" ${nativeDragAttr}>
    <button class="dock-icon" style="${stylesFor(item)}" type="button" aria-label="${escapeHtml(item.type === 'group' ? tr('dock.openGroupAria', { name: item.name }) : tr('dock.openItemAria', { name: item.name }))}">${iconContent(item)}</button>
    <span class="dock-label">${escapeHtml(item.name)}</span>
  </article>`).join('') + runningSection + driveSection + `<article class="dock-item dock-footer"><button class="dock-icon" id="settingsButton" type="button" aria-label="${escapeHtml(tr('dock.openSettingsAria'))}">${iconContent({id:'settings',name:tr('dock.settings')})}</button><span class="dock-label">${escapeHtml(tr('dock.settings'))}</span></article>`;
  dockMotion.refresh();
  paintRunningIndicators();
  hydrateDockIcons();
  scheduleReportHitRects();
}

let draggingDockId = null;
let draggingDockCommitted = false;
let pointerDockDrag = null;
let suppressNextDockClick = false;
let suppressNextDockClickTimer = null;

function reorderDockNodeAtPoint(draggingNode, clientX, clientY) {
  const siblings = [...dockRow.querySelectorAll('.dock-item[data-id]')].filter(node => node !== draggingNode);
  if (!siblings.length) return;
  const vertical = settings.dockPosition === 'left' || settings.dockPosition === 'right';
  const coord = vertical ? clientY : clientX;
  let insertTarget = null;
  for (const node of siblings) {
    const rect = node.getBoundingClientRect();
    const mid = vertical ? (rect.top + rect.height / 2) : (rect.left + rect.width / 2);
    if (coord < mid) {
      insertTarget = node;
      break;
    }
  }
  const lastSibling = siblings[siblings.length - 1];
  const refNode = insertTarget || lastSibling.nextSibling;
  if (refNode !== draggingNode && draggingNode.nextSibling !== refNode) {
    dockRow.insertBefore(draggingNode, refNode);
  }
}

function finishDockReorder({ commit = false } = {}) {
  document.body.classList.remove('is-reordering-dock');
  if (pointerDockDrag?.article && pointerDockDrag.pointerId != null) {
    try { pointerDockDrag.article.releasePointerCapture?.(pointerDockDrag.pointerId); } catch {}
  }
  pointerDockDrag = null;
  if (!draggingDockId) return;
  const activeId = draggingDockId;
  const alreadyCommitted = draggingDockCommitted;
  draggingDockId = null;
  draggingDockCommitted = false;
  dockRow.querySelectorAll('.dock-item.is-dragging').forEach(node => node.classList.remove('is-dragging'));
  if (commit && !alreadyCommitted) {
    const byId = new Map(items.map(entry => [entry.id, entry]));
    const nextOrder = [...dockRow.querySelectorAll('.dock-item[data-id]')].map(node => byId.get(node.dataset.id)).filter(Boolean);
    if (nextOrder.length === items.length) {
      const changed = nextOrder.some((entry, idx) => entry.id !== items[idx]?.id);
      if (changed && commitItems(nextOrder)) {
        draggingDockCommitted = true;
        renderDock();
        if (settingsPanel.classList.contains('is-open')) renderManageList();
        return;
      }
    }
  }
  if (!alreadyCommitted && activeId) renderDock();
}

// Pointer-based Dock reordering works reliably on Windows Tauri v2 WebView2 where
// native dragDropEnabled intercepts HTML5 dragstart/dragover events.
dockRow.addEventListener('pointerdown', event => {
  if (event.button !== 0 || isSettingsWindow) return;
  const article = event.target.closest('.dock-item[data-id]');
  if (!article) return;
  pointerDockDrag = {
    pointerId: event.pointerId,
    itemId: article.dataset.id,
    article,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
  };
});
window.addEventListener('pointermove', event => {
  if (!pointerDockDrag || event.pointerId !== pointerDockDrag.pointerId) return;
  if (!pointerDockDrag.active) {
    if (Math.hypot(event.clientX - pointerDockDrag.startX, event.clientY - pointerDockDrag.startY) < 6) return;
    pointerDockDrag.active = true;
    draggingDockId = pointerDockDrag.itemId;
    draggingDockCommitted = false;
    pointerDockDrag.article.classList.add('is-dragging');
    document.body.classList.add('is-reordering-dock');
    closeFolderStack();
    closeGroupPopover();
    dockMotion.reset();
    try { pointerDockDrag.article.setPointerCapture?.(event.pointerId); } catch {}
  }
  if (!pointerDockDrag.article.isConnected) {
    finishDockReorder({ commit: false });
    return;
  }
  reorderDockNodeAtPoint(pointerDockDrag.article, event.clientX, event.clientY);
});
window.addEventListener('pointerup', event => {
  if (!pointerDockDrag || event.pointerId !== pointerDockDrag.pointerId) return;
  const wasActive = pointerDockDrag.active;
  if (wasActive) {
    suppressNextDockClick = true;
    clearTimeout(suppressNextDockClickTimer);
    suppressNextDockClickTimer = setTimeout(() => { suppressNextDockClick = false; }, 260);
    finishDockReorder({ commit: true });
  } else {
    pointerDockDrag = null;
  }
});
window.addEventListener('pointercancel', event => {
  if (!pointerDockDrag || event.pointerId !== pointerDockDrag.pointerId) return;
  finishDockReorder({ commit: false });
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && pointerDockDrag?.active) {
    event.preventDefault();
    finishDockReorder({ commit: false });
  }
});

dockRow.addEventListener('dragstart', event => {
  const article = event.target.closest('.dock-item[data-id]');
  if (!article) return;
  pointerDockDrag = null;
  draggingDockId = article.dataset.id;
  draggingDockCommitted = false;
  article.classList.add('is-dragging');
  closeFolderStack();
  closeGroupPopover();
  dockMotion.reset();
  try {
    event.dataTransfer?.setData('application/x-lume-dock-item', draggingDockId);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  } catch {}
});
dockRow.addEventListener('dragover', event => {
  if (!draggingDockId) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  const draggingNode = [...dockRow.querySelectorAll('.dock-item[data-id]')].find(node => node.dataset.id === draggingDockId);
  const over = event.target.closest('.dock-item[data-id]');
  if (!draggingNode || !over || over === draggingNode) return;
  const rect = over.getBoundingClientRect();
  const vertical = settings.dockPosition === 'left' || settings.dockPosition === 'right';
  const after = vertical ? (event.clientY > rect.top + rect.height / 2) : (event.clientX > rect.left + rect.width / 2);
  dockRow.insertBefore(draggingNode, after ? over.nextSibling : over);
});
dockRow.addEventListener('drop', event => {
  if (!draggingDockId) return;
  event.preventDefault();
  event.stopPropagation();
  finishDockReorder({ commit: true });
});
dockRow.addEventListener('dragend', () => finishDockReorder({ commit: true }));
window.addEventListener('blur', () => finishDockReorder({ commit: false }));

function hydrateDockIcons() {
  if (isSettingsWindow || powerPaused || !window.dockAPI?.getIcon) return;
  const generation = iconRequestGeneration;
  const byId = new Map(items.map(item => [item.id, item]));
  dockRow.querySelectorAll('.dock-item[data-id]').forEach((article) => {
    if (article.dataset.iconLoaded === 'true') return;
    const item = byId.get(article.dataset.id);
    if (!item) { article.dataset.iconLoaded = 'true'; return; }
    if (item.type === 'group') {
      article.dataset.iconLoaded = 'true';
      if (customIconStore.get(item)) return;
      article.querySelectorAll('.dock-group-cell[data-child-target]').forEach((cell) => {
        const target = cell.dataset.childTarget;
        const child = (item.children || []).find(c => c.target === target);
        if (!child || window.dockIcons.preferred(child) || dockIconCache.has(targetKey(target))) return;
        window.dockAPI.getIcon(target).then((icon) => {
          if (generation !== iconRequestGeneration || powerPaused || !icon) return;
          rememberDockIcon(target, icon);
          if (!cell.isConnected) return;
          cell.innerHTML = `<img src="${icon}" alt="" draggable="false" />`;
        }).catch(() => {});
      });
      return;
    }
    if (!item.target || window.dockIcons.preferred(item)) { article.dataset.iconLoaded = 'true'; return; }
    window.dockAPI.getIcon(item.target).then((icon) => {
      if (generation !== iconRequestGeneration || powerPaused || !icon) return;
      rememberDockIcon(item.target, icon);
      if (!article.isConnected || customIconStore.get(item)) return;
      article.dataset.iconLoaded = 'true';
      const iconButton = article.querySelector('.dock-icon');
      iconButton.innerHTML = `<img src="${icon}" alt="" draggable="false" />`;
    }).catch(() => {});
  });
  dockRow.querySelectorAll('.dock-running-item[data-running-exe]').forEach((article) => {
    if (article.dataset.iconLoaded === 'true') return;
    const exeKey = article.dataset.runningExe;
    const group = openWindowsByExe.get(exeKey);
    if (!group?.exe) return;
    const cached = runningIconCache.get(exeKey);
    if (cached) {
      article.dataset.iconLoaded = 'true';
      const iconButton = article.querySelector('.dock-icon');
      if (iconButton) iconButton.innerHTML = `<img src="${escapeHtml(cached)}" alt="" draggable="false" />`;
      return;
    }
    window.dockAPI.getIcon(group.exe).then((icon) => {
      if (generation !== iconRequestGeneration || powerPaused || !icon) return;
      runningIconCache.set(exeKey, icon);
      while (runningIconCache.size > 64) runningIconCache.delete(runningIconCache.keys().next().value);
      if (!article.isConnected) return;
      article.dataset.iconLoaded = 'true';
      const iconButton = article.querySelector('.dock-icon');
      if (iconButton) iconButton.innerHTML = `<img src="${icon}" alt="" draggable="false" />`;
    }).catch(() => {});
  });
}

function pickFocusAction(windows) {
  const list = Array.isArray(windows) ? windows.filter(w => w?.hwnd) : [];
  if (!list.length) return { action: 'launch' };
  if (list.length === 1) {
    const only = list[0];
    if (only.minimized) return { action: 'activate', hwnd: only.hwnd };
    if (only.active || only.topmostExternal) return { action: 'minimize', hwnd: only.hwnd };
    return { action: 'activate', hwnd: only.hwnd };
  }
  const frontIndex = list.findIndex(w => !w.minimized && (w.active || w.topmostExternal));
  if (frontIndex >= 0) return { action: 'activate', hwnd: list[(frontIndex + 1) % list.length].hwnd };
  const preferred = list.find(w => !w.minimized) || list[0];
  return { action: 'activate', hwnd: preferred.hwnd };
}

async function focusOrToggleWindows(windows, { article = null, targetForFallback = '' } = {}) {
  const decision = pickFocusAction(windows);
  if (decision.action === 'launch' || !window.dockAPI?.windowAction) {
    if (targetForFallback) {
      try {
        const res = await window.dockAPI?.openTarget?.(targetForFallback);
        if (!res?.ok) showToast(res?.message || '暂时无法打开这个位置');
      } catch { showToast('暂时无法打开这个位置，请重试'); }
    }
    return;
  }
  try {
    const res = await window.dockAPI.windowAction({ action: decision.action, hwnd: decision.hwnd });
    if (res?.ok) {
      if (decision.action === 'activate' && article) pulseDockArticle(article);
      setTimeout(() => void refreshOpenWindows(), 180);
    } else if (targetForFallback) {
      const openRes = await window.dockAPI?.openTarget?.(targetForFallback);
      if (!openRes?.ok) showToast(openRes?.message || res?.message || '无法切换到窗口');
      else if (article) pulseDockArticle(article);
    } else if (res?.message) {
      showToast(res.message);
    }
  } catch {
    showToast('窗口切换失败，请重试');
  }
}

function pinRunningApp(group) {
  if (!group?.exe) return false;
  if (items.length >= 500) { showToast('最多可保存 500 个入口'); return false; }
  if (hasPinnedTarget(group.exe)) {
    showToast(`${group.appName} 已固定在程序坞中`);
    return false;
  }
  const nextDismissed = new Set(dismissedTargets);
  nextDismissed.delete(targetKey(group.exe));
  const added = {
    id: `pinned-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: group.appName.slice(0, 40) || targetName(group.exe),
    target: group.exe,
    glyph: (group.appName || targetName(group.exe)).slice(0, 1).toUpperCase(),
    color: 'blue',
    pinned: true,
  };
  if (!commitItems([...items, added], nextDismissed)) return false;
  dynamicRunningOrder = dynamicRunningOrder.filter(k => k !== group.exeKey);
  syncDynamicRunningSection();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (launcher.isOpen()) launcher.render({ preserveScroll: true });
  showToast(`已固定 ${added.name}`);
  return true;
}

// Keep one set of handlers as the Dock is rebuilt after edits.
dockRow.addEventListener('click', event => {
  if (suppressNextDockClick) {
    suppressNextDockClick = false;
    clearTimeout(suppressNextDockClickTimer);
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  const button = event.target.closest('.dock-icon');
  if (!button) return;
  if (event.detail > 0) {
    button.blur();
    dockMotion.reset();
  }
  if (button.id === 'appsButton') { closeFolderStack({ restoreHeight: false }); closeGroupPopover({ restoreHeight: false }); void launcher.open(); }
  else if (button.id === 'settingsButton') { closeFolderStack({ restoreHeight: false }); closeGroupPopover({ restoreHeight: false }); openSettings(); }
  else if (button.id === 'recycleBinButton') { closeFolderStack(); closeGroupPopover(); void window.dockAPI?.openRecycleBin?.(); }
  else {
    const article = button.closest('.dock-item');
    if (article?.dataset?.driveRoot) {
      closeWindowPopover();
      closeFolderStack();
      closeGroupPopover();
      void window.dockAPI?.openTarget?.(article.dataset.driveRoot).then(res => {
        if (res?.ok) pulseDockArticle(article);
        else if (res?.message) showToast(res.message);
      }).catch(() => showToast('无法打开可移动磁盘'));
      return;
    }
    if (article?.dataset?.runningExe) {
      closeFolderStack();
      closeGroupPopover();
      const group = openWindowsByExe.get(article.dataset.runningExe);
      if (!group) return;
      if (event.shiftKey) {
        void window.dockAPI?.openTarget?.(group.exe).then(res => {
          if (res?.ok) { pulseDockArticle(article); setTimeout(() => void refreshOpenWindows(), 450); }
          else if (res?.message) showToast(res.message);
        }).catch(() => showToast('暂时无法新建窗口'));
      } else {
        void focusOrToggleWindows(group.windows, { article, targetForFallback: group.exe });
      }
      return;
    }
    if (article?.dataset?.id) void openItem(article.dataset.id, { forceNew: event.shiftKey });
  }
});
dockRow.addEventListener('auxclick', event => {
  if (event.button !== 1) return;
  const button = event.target.closest('.dock-icon');
  if (!button) return;
  button.blur();
  dockMotion.reset();
  const article = button.closest('.dock-item');
  if (!article) return;
  if (article.dataset.runningExe) {
    event.preventDefault();
    const group = openWindowsByExe.get(article.dataset.runningExe);
    if (!group?.exe) return;
    void window.dockAPI?.openTarget?.(group.exe).then(res => {
      if (res?.ok) { pulseDockArticle(article); setTimeout(() => void refreshOpenWindows(), 450); }
      else if (res?.message) showToast(res.message);
    }).catch(() => showToast('暂时无法新建窗口'));
    return;
  }
  if (article.dataset.id) {
    event.preventDefault();
    void openItem(article.dataset.id, { direct: true, forceNew: true });
  }
});
function unpinDockItem(item) {
  if (!item) return false;
  const nextDismissed = new Set(dismissedTargets);
  if (item.target) nextDismissed.add(targetKey(item.target));
  if (item.type === 'group') {
    for (const child of item.children || []) if (child.target) nextDismissed.add(targetKey(child.target));
    if (groupPopoverState?.groupId === item.id) closeGroupPopover();
  }
  if (!commitItems(items.filter(entry => entry.id !== item.id), nextDismissed)) return false;
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (launcher.isOpen()) launcher.render({ preserveScroll: true });
  showToast(item.type === 'separator' ? '已移除分隔线' : item.type === 'group' ? `已移除分组 ${item.name}` : `已取消固定 ${item.name}，仍可在全部应用中找到`);
  return true;
}

async function revealDockItem(item) {
  if (!item?.target) return;
  if (!window.dockAPI?.revealTarget) { showToast('请在 Electron 应用中打开文件位置'); return; }
  try {
    const result = await window.dockAPI.revealTarget(item.target);
    if (!result.ok) showToast(result.message || '无法打开文件所在位置');
  } catch { showToast('无法打开文件所在位置'); }
}

let contextMenuPending = false;
dockRow.addEventListener('contextmenu', async event => {
  const article = event.target.closest('.dock-item');
  if (!article) return;
  event.preventDefault();
  if (contextMenuPending) return;
  closeFolderStack();
  closeGroupPopover();

  const isSeparator = article.classList.contains('dock-separator');
  const isRecycleBin = article.dataset.systemId === 'recycle-bin';
  const driveLetter = article.dataset.driveLetter || '';
  const driveRoot = article.dataset.driveRoot || '';
  const isApps = Boolean(article.querySelector('#appsButton'));
  const isSettings = Boolean(article.querySelector('#settingsButton'));
  const runningGroup = article.dataset.runningExe ? openWindowsByExe.get(article.dataset.runningExe) : null;
  const item = article.dataset.id ? items.find(entry => entry.id === article.dataset.id) : null;
  const itemWinGroup = item ? matchItemWindows(item) : null;

  const rect = article.getBoundingClientRect();
  const x = event.clientX || Math.round(rect.left + rect.width / 2);
  const y = event.clientY || Math.round(rect.top + rect.height / 2);
  let descriptor;
  let iconTarget = item;
  if (isSeparator) {
    if (!item) return;
    descriptor = { kind: 'separator', x, y };
  } else if (driveLetter) {
    descriptor = { kind: 'removable-drive', target: driveRoot || `${driveLetter}\\`, x, y };
    iconTarget = null;
  } else if (isRecycleBin) {
    descriptor = { kind: 'recycle-bin', x, y };
    iconTarget = { id: 'recycle-bin', name: '回收站' };
  } else if (isApps) {
    descriptor = { kind: 'apps', x, y };
    iconTarget = { id: 'apps', name: '全部应用' };
  } else if (isSettings) {
    descriptor = {
      kind: 'settings',
      profiles: profileState.list.map(p => ({ id: p.id, name: p.name, active: p.id === profileState.activeId })),
      taskbarHidden: settings.taskbarMode !== 'off',
      x,
      y,
    };
    iconTarget = { id: 'settings', name: '设置' };
  } else if (runningGroup) {
    descriptor = { kind: 'running-app', name: runningGroup.appName, target: runningGroup.exe, windows: runningGroup.windows, x, y };
    iconTarget = null;
  } else if (item && item.type === 'group') {
    descriptor = { kind: 'group', name: item.name, x, y };
  } else if (item) {
    const groups = items.filter(entry => entry.type === 'group').map(g => ({ id: g.id, name: g.name }));
    descriptor = { kind: 'item', name: item.name, target: item.target || '', windows: itemWinGroup?.windows || [], groups, x, y };
  } else {
    return;
  }

  if (!window.dockAPI?.showDockContextMenu) {
    if (!isSeparator && !isRecycleBin && iconTarget) void iconEditor.open(iconTarget);
    return;
  }

  contextMenuPending = true;
  let action = null;
  try {
    const isTauri = Boolean(window.__TAURI__);
    const dpr = isTauri ? (window.devicePixelRatio || 1) : 1;
    const payload = isTauri
      ? { ...descriptor, x: Math.round(descriptor.x * dpr), y: Math.round(descriptor.y * dpr), isPhysical: true, lang: activeLocale() }
      : { ...descriptor, lang: activeLocale() };
    const result = await window.dockAPI.showDockContextMenu(payload);
    action = result?.action || null;
  } catch { action = null; }
  finally { contextMenuPending = false; }

  if (!action) return;
  if (action.startsWith('focus-window:')) {
    const hwnd = action.slice('focus-window:'.length);
    const res = await window.dockAPI?.windowAction?.({ action: 'activate', hwnd }).catch(() => null);
    if (!res?.ok && res?.message) showToast(res.message);
    else setTimeout(() => void refreshOpenWindows(), 180);
  } else if (action === 'close-all-windows') {
    const liveGroup = runningGroup
      ? (openWindowsByExe.get(runningGroup.exe) || runningGroup)
      : (item ? (matchItemWindows(item) || itemWinGroup) : itemWinGroup);
    const hwnds = [...new Set([
      ...(liveGroup?.windows || []).map(w => w.hwnd),
      ...((runningGroup || itemWinGroup)?.windows || []).map(w => w.hwnd),
    ].filter(Boolean))];
    if (hwnds.length) {
      const res = await window.dockAPI?.windowAction?.({ action: 'close-all', hwnds }).catch(() => null);
      if (res?.message) showToast(res.message);
      if (res?.ok) setTimeout(() => void refreshOpenWindows(), 260);
    } else {
      showToast('未找到可关闭的窗口');
    }
  } else if (action === 'pin-running' && runningGroup) {
    pinRunningApp(runningGroup);
  } else if (action === 'open-running' && runningGroup) {
    const res = await window.dockAPI?.openTarget?.(runningGroup.exe).catch(() => null);
    if (!res?.ok && res?.message) showToast(res.message);
    else setTimeout(() => void refreshOpenWindows(), 450);
  } else if (action === 'reveal-running' && runningGroup) {
    void revealDockItem({ target: runningGroup.exe });
  } else if (action === 'open' && item) void openItem(item.id, { direct: true, forceNew: true });
  else if (action === 'open-group' && item?.type === 'group') openGroupPopover(item.id);
  else if (action === 'rename-group' && item?.type === 'group') openGroupDialog({ mode: 'rename', groupId: item.id });
  else if (action === 'ungroup' && item?.type === 'group') ungroupItem(item.id);
  else if (action.startsWith('move-to-group:') && item && item.type !== 'group') moveItemToGroup(item.id, action.slice('move-to-group:'.length));
  else if (action === 'move-to-new-group' && item && item.type !== 'group') openGroupDialog({ mode: 'create', initialItemId: item.id });
  else if (action === 'reveal' && item) void revealDockItem(item);
  else if (action === 'edit-icon' && iconTarget) void iconEditor.open(iconTarget);
  else if ((action === 'unpin' || action === 'remove-separator') && item) unpinDockItem(item);
  else if (action === 'open-recycle-bin') void window.dockAPI?.openRecycleBin?.();
  else if (action === 'empty-recycle-bin') void emptyRecycleBin();
  else if (action === 'open-drive' && driveRoot) void window.dockAPI?.openTarget?.(driveRoot);
  else if (action === 'eject-drive' && driveLetter) {
    const res = await window.dockAPI?.ejectRemovableDrive?.(driveLetter).catch(() => null);
    if (res?.message) showToast(res.message);
    else showToast(res?.ok ? `已安全弹出 ${driveLetter}` : `弹出 ${driveLetter} 失败`);
    if (res?.ok) setTimeout(() => void refreshRemovableDrives(true), 250);
  }
  else if (action === 'open-apps') void launcher.open();
  else if (action === 'open-winx-menu') void window.dockAPI?.openWinXMenu?.();
  else if (action === 'open-task-view') void window.dockAPI?.openTaskView?.();
  else if (action === 'restore-taskbar') void applyTaskbarModePreference('off');
  else if (action.startsWith('switch-profile:')) {
    switchProfile(action.slice('switch-profile:'.length));
  } else if (action === 'opened-recent') {
    setTimeout(() => void refreshOpenWindows(), 420);
  } else if (action === 'open-settings') openSettings();
});

// Wheel micro-interaction on running Dock icons: smoothly cycle multi-window apps or restore/minimize single windows.
let lastIconWheelAt = 0;
dockRow.addEventListener('wheel', (event) => {
  if (isSettingsWindow || !settings.windowFocusOnClick || !window.dockAPI?.windowAction) return;
  const article = event.target.closest('.dock-item[data-id], .dock-running-item[data-running-exe]');
  if (!article) return;
  let winGroup = null;
  if (article.dataset.runningExe) {
    winGroup = openWindowsByExe.get(article.dataset.runningExe) || null;
  } else if (article.dataset.id) {
    const item = items.find(entry => entry.id === article.dataset.id);
    if (item && item.type !== 'separator' && item.type !== 'group') winGroup = matchItemWindows(item);
  }
  const wins = winGroup?.windows || [];
  if (!wins.length) return;
  // Never steal scroll wheel when the Dock itself is overflowing (especially vertical side Docks);
  // holding Shift still allows wheel-cycling windows over a scrollable Dock.
  if (dockRow.classList.contains('is-scrollable') && !event.shiftKey) return;
  event.preventDefault();
  event.stopPropagation();
  const now = Date.now();
  if (now - lastIconWheelAt < 180) return;
  lastIconWheelAt = now;
  const forward = event.deltaY > 0;
  if (wins.length === 1) {
    const single = wins[0];
    const act = forward ? (single.minimized ? null : 'minimize') : 'activate';
    if (act) {
      void window.dockAPI.windowAction({ action: act, hwnd: single.hwnd }).then(() => {
        setTimeout(() => void refreshOpenWindows(true), 160);
      }).catch(() => {});
    }
    return;
  }
  const curIdx = wins.findIndex(w => w.active || w.topmostExternal);
  const baseIdx = curIdx >= 0 ? curIdx : 0;
  const nextIdx = (baseIdx + (forward ? 1 : -1) + wins.length) % wins.length;
  const targetWin = wins[nextIdx];
  if (targetWin?.hwnd) {
    void window.dockAPI.windowAction({ action: 'activate', hwnd: targetWin.hwnd }).then(() => {
      pulseDockArticle(article);
      setTimeout(() => void refreshOpenWindows(true), 160);
    }).catch(() => {});
  }
}, { passive: false });

async function emptyRecycleBin() {
  if (!window.dockAPI?.emptyRecycleBin) { showToast('请在 Windows 应用中使用此功能'); return; }
  try {
    const result = await window.dockAPI.emptyRecycleBin();
    if (!result.ok) showToast(result.canceled ? '已取消清空' : result.message || '清空回收站失败');
    else {
      recycleBinCount = 0;
      updateRecycleBinNode();
      setTimeout(() => void refreshRecycleBinState(true), 400);
      showToast('回收站已清空');
    }
  } catch { showToast('清空回收站失败，请重试'); }
}

let pointerManageDrag = null;

function finishManageReorder({ commit = false } = {}) {
  document.body.classList.remove('is-reordering-manage');
  if (!pointerManageDrag) return;
  const { row, pointerId, active } = pointerManageDrag;
  pointerManageDrag = null;
  if (row && pointerId != null) {
    try { row.releasePointerCapture?.(pointerId); } catch {}
  }
  manageList.querySelectorAll('.manage-item.dragging').forEach(node => node.classList.remove('dragging'));
  if (!active) return;
  if (commit) {
    const byId = new Map(items.map(item => [item.id, item]));
    const order = [...manageList.querySelectorAll('.manage-item')].map(node => byId.get(node.dataset.id)).filter(Boolean);
    if (order.length === items.length && order.some((entry, idx) => entry.id !== items[idx]?.id)) {
      commitItems(order);
    }
  }
  renderDock();
  renderManageList();
}

manageList?.addEventListener('pointerdown', event => {
  if (event.button !== 0 || event.target.closest('button')) return;
  const row = event.target.closest('.manage-item[data-id]');
  if (!row) return;
  pointerManageDrag = {
    pointerId: event.pointerId,
    row,
    startY: event.clientY,
    active: false,
  };
});
window.addEventListener('pointermove', event => {
  if (!pointerManageDrag || event.pointerId !== pointerManageDrag.pointerId) return;
  if (!pointerManageDrag.active) {
    if (Math.abs(event.clientY - pointerManageDrag.startY) < 5) return;
    pointerManageDrag.active = true;
    pointerManageDrag.row.classList.add('dragging');
    document.body.classList.add('is-reordering-manage');
    try { pointerManageDrag.row.setPointerCapture?.(event.pointerId); } catch {}
  }
  if (!pointerManageDrag.row.isConnected) {
    finishManageReorder({ commit: false });
    return;
  }
  const siblings = [...manageList.querySelectorAll('.manage-item[data-id]')].filter(node => node !== pointerManageDrag.row);
  let insertTarget = null;
  for (const node of siblings) {
    const rect = node.getBoundingClientRect();
    if (event.clientY < rect.top + rect.height / 2) {
      insertTarget = node;
      break;
    }
  }
  if (siblings.length) {
    const refNode = insertTarget || siblings[siblings.length - 1].nextSibling;
    if (refNode !== pointerManageDrag.row && pointerManageDrag.row.nextSibling !== refNode) {
      manageList.insertBefore(pointerManageDrag.row, refNode);
    }
  }
  const listRect = manageList.getBoundingClientRect();
  if (event.clientY < listRect.top + 28) manageList.scrollTop -= 12;
  else if (event.clientY > listRect.bottom - 28) manageList.scrollTop += 12;
});
window.addEventListener('pointerup', event => {
  if (!pointerManageDrag || event.pointerId !== pointerManageDrag.pointerId) return;
  finishManageReorder({ commit: true });
});
window.addEventListener('pointercancel', event => {
  if (!pointerManageDrag || event.pointerId !== pointerManageDrag.pointerId) return;
  finishManageReorder({ commit: false });
});
window.addEventListener('blur', () => finishManageReorder({ commit: false }));

function renderManageList() {
  const byId = new Map(items.map(item => [item.id, item]));
  const manageDragAttr = window.__TAURI__?.core?.invoke ? 'draggable="false"' : 'draggable="true"';
  manageList.innerHTML = items.map((item) => `<div class="manage-item${item.type === 'group' ? ' is-group' : ''}" ${manageDragAttr} data-id="${escapeHtml(item.id)}">
    <div class="manage-left"><span class="manage-icon" style="${stylesFor(item)}">${item.type === 'separator' ? '│' : iconContent(item)}</span><div class="manage-name"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.type === 'separator' ? tr('manage.separatorSub') : item.type === 'group' ? tr('group.manageSub', { count: (item.children || []).length }) : item.target || tr('manage.pendingTarget'))}</small></div></div>
    <div class="manage-actions">${item.type === 'group' ? `<button class="text-button rename-group" type="button" aria-label="${escapeHtml(tr('manage.rename'))} ${escapeHtml(item.name)}">${escapeHtml(tr('manage.rename'))}</button><button class="text-button ungroup-item" type="button" aria-label="${escapeHtml(tr('manage.ungroup'))} ${escapeHtml(item.name)}">${escapeHtml(tr('manage.ungroup'))}</button>` : ''}${item.type !== 'separator' ? `<button class="change-icon" type="button" aria-label="${escapeHtml(tr('manage.icon'))} ${escapeHtml(item.name)}">${escapeHtml(tr('manage.icon'))}</button>` : ''}<button class="remove-item" type="button" aria-label="移除 ${escapeHtml(item.name)}">×</button></div>
  </div>`).join('');
  manageList.querySelectorAll('.rename-group').forEach(button => button.addEventListener('click', () => {
    openGroupDialog({ mode: 'rename', groupId: button.closest('.manage-item').dataset.id });
  }));
  manageList.querySelectorAll('.ungroup-item').forEach(button => button.addEventListener('click', () => {
    ungroupItem(button.closest('.manage-item').dataset.id);
  }));
  manageList.querySelectorAll('.change-icon').forEach(button => button.addEventListener('click', () => {
    void iconEditor.open(items.find(item => item.id === button.closest('.manage-item').dataset.id));
  }));
  manageList.querySelectorAll('.remove-item').forEach((button) => button.addEventListener('click', () => {
    const id = button.closest('.manage-item').dataset.id;
    const removed = items.find((item) => item.id === id);
    const nextDismissed = new Set(dismissedTargets);
    if (removed?.target) nextDismissed.add(targetKey(removed.target));
    if (removed?.type === 'group') {
      for (const child of removed.children || []) if (child.target) nextDismissed.add(targetKey(child.target));
    }
    if (!commitItems(items.filter((item) => item.id !== id), nextDismissed)) return;
    renderDock(); renderManageList(); showToast(`已移除 ${removed?.name || '快捷方式'}`);
  }));
  hydrateManageIcons();
  manageList.querySelectorAll('.manage-item').forEach((row) => {
    row.addEventListener('dragstart', () => { pointerManageDrag = null; row.classList.add('dragging'); });
    row.addEventListener('dragend', () => {
      row.classList.remove('dragging');
      const order = [...manageList.querySelectorAll('.manage-item')].map((node) => node.dataset.id);
      commitItems(order.map(id => byId.get(id)).filter(Boolean));
      renderDock(); renderManageList();
    });
    row.addEventListener('dragover', (event) => {
      event.preventDefault();
      const dragging = manageList.querySelector('.dragging');
      if (!dragging || dragging === row) return;
      const rect = row.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      manageList.insertBefore(dragging, after ? row.nextSibling : row);
    });
  });
}

function hydrateManageIcons() {
  if (powerPaused || !window.dockAPI?.getIcon || !settingsPanel.classList.contains('is-open')) return;
  const generation = iconRequestGeneration;
  const byId = new Map(items.map(item => [item.id, item]));
  manageList.querySelectorAll('.manage-item').forEach((row) => {
    if (row.dataset.iconLoaded === 'true') return;
    const item = byId.get(row.dataset.id);
    if (!item?.target || window.dockIcons.preferred(item)) { row.dataset.iconLoaded = 'true'; return; }
    window.dockAPI.getIcon(item.target).then((icon) => {
      if (generation !== iconRequestGeneration || powerPaused || !icon || !row.isConnected || customIconStore.get(item)) return;
      row.dataset.iconLoaded = 'true';
      row.querySelector('.manage-icon').innerHTML = `<img src="${icon}" alt="" />`;
    }).catch(() => {});
  });
}

const folderStackPanel = document.querySelector('#folderStackPanel');
const folderStackTitle = document.querySelector('#folderStackTitle');
const folderStackMeta = document.querySelector('#folderStackMeta');
const folderStackBack = document.querySelector('#folderStackBack');
const folderStackGrid = document.querySelector('#folderStackGrid');
const folderStackEmpty = document.querySelector('#folderStackEmpty');
let folderStackState = null;
let folderStackGeneration = 0;

function isStackCandidate(target) {
  if (typeof target !== 'string') return false;
  const trimmed = target.trim();
  if (!/^(?:[a-z]:[\\/]|\/)/i.test(trimmed)) return false;
  return !/\.(?:exe|lnk|url|msi|bat|cmd|com|appref-ms)$/i.test(trimmed);
}

function formatStackSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatStackTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  const d = new Date(ms);
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`;
}

function isStackDirectory(entry) {
  return Boolean(entry && (entry.isDirectory || entry.isDir || entry.kind === 'folder'));
}

function stackBadgeLabel(entry) {
  const map = { folder: '文件夹', image: 'IMG', pdf: 'PDF', archive: 'ZIP', audio: 'AUD', video: 'VID', code: '</>', doc: 'DOC', app: 'APP' };
  const kind = entry?.kind || (isStackDirectory(entry) ? 'folder' : 'file');
  if (map[kind]) return map[kind];
  const ext = String(entry?.ext || '').replace(/^\./, '').toUpperCase().slice(0, 4);
  return ext || 'FILE';
}

function applyFolderStackView() {
  if (!folderStackPanel || !folderStackGrid) return;
  const view = settings.folderStackView === 'list' ? 'list' : 'grid';
  folderStackGrid.classList.toggle('view-list', view === 'list');
  folderStackPanel.querySelectorAll('[data-stack-view]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.stackView === view));
  });
}

async function hydrateFolderStackIcons(generation) {
  if (powerPaused || !window.dockAPI?.getIcon || !folderStackGrid) return;
  const nodes = [...folderStackGrid.querySelectorAll('.stack-entry[data-dir="0"][data-path]')].slice(0, 60);
  let cursor = 0;
  const worker = async () => {
    while (cursor < nodes.length) {
      if (generation !== folderStackGeneration || !folderStackState || powerPaused) return;
      const btn = nodes[cursor++];
      const filePath = btn.dataset.path;
      if (!filePath || !btn.isConnected) continue;
      const cached = dockIconCache.get(targetKey(filePath));
      if (cached) {
        const badge = btn.querySelector('.stack-badge');
        if (badge) {
          badge.classList.add('has-icon');
          badge.innerHTML = `<img src="${escapeHtml(cached)}" alt="" draggable="false" />`;
        }
        continue;
      }
      try {
        const icon = await window.dockAPI.getIcon(filePath);
        if (generation !== folderStackGeneration || !folderStackState || powerPaused || !icon) continue;
        rememberDockIcon(filePath, icon);
        if (!btn.isConnected) continue;
        const badge = btn.querySelector('.stack-badge');
        if (badge) {
          badge.classList.add('has-icon');
          badge.innerHTML = `<img src="${icon}" alt="" draggable="false" />`;
        }
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, nodes.length) }, worker));
}

function renderFolderStack(result) {
  if (!folderStackPanel || !folderStackState) return;
  const current = folderStackState;
  folderStackTitle.textContent = current.trail.length ? targetName(current.currentPath) : current.rootName;
  folderStackBack.hidden = current.trail.length === 0;
  folderStackMeta.textContent = result.truncated
    ? `显示前 ${result.items.length} / ${result.total} 项`
    : `${result.total} 项`;
  applyFolderStackView();
  folderStackPanel.querySelectorAll('[data-stack-sort]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.stackSort === current.sort));
  });
  folderStackGrid.replaceChildren();
  const entries = Array.isArray(result.items) ? result.items : [];
  folderStackEmpty.hidden = entries.length > 0;
  if (!entries.length) {
    folderStackEmpty.textContent = '这个文件夹目前是空的';
    return;
  }
  const frag = document.createDocumentFragment();
  for (const entry of entries) {
    const isDir = isStackDirectory(entry);
    const kind = entry.kind || (isDir ? 'folder' : 'file');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'stack-entry';
    btn.setAttribute('role', 'listitem');
    btn.dataset.path = entry.path;
    btn.dataset.dir = isDir ? '1' : '0';
    btn.title = entry.name;
    const badge = document.createElement('span');
    const cached = !isDir ? dockIconCache.get(targetKey(entry.path)) : null;
    badge.className = `stack-badge kind-${kind}${cached ? ' has-icon' : ''}`;
    if (cached) badge.innerHTML = `<img src="${escapeHtml(cached)}" alt="" draggable="false" />`;
    else badge.textContent = stackBadgeLabel(entry);
    const name = document.createElement('span');
    name.className = 'stack-name';
    name.textContent = entry.name;
    const sub = document.createElement('span');
    sub.className = 'stack-sub';
    sub.textContent = isDir ? '文件夹' : [formatStackSize(entry.size), formatStackTime(entry.mtimeMs)].filter(Boolean).join(' · ');
    btn.append(badge, name, sub);
    frag.appendChild(btn);
  }
  folderStackGrid.appendChild(frag);
  void hydrateFolderStackIcons(folderStackGeneration);
}

function closeFolderStack({ restoreHeight = true } = {}) {
  if (!folderStackPanel || folderStackPanel.hidden) return;
  folderStackGeneration++;
  folderStackState = null;
  folderStackPanel.hidden = true;
  folderStackGrid?.replaceChildren();
  if (restoreHeight && !isSettingsWindow && !launcher.isOpen() && !settingsPanel.classList.contains('is-open')) {
    window.dockAPI?.setHeight?.(collapsedHeight());
  }
}

async function reloadFolderStack(dirPath, { pushCurrent = false } = {}) {
  if (!folderStackState || !window.dockAPI?.listFolder) return;
  const gen = ++folderStackGeneration;
  const prevPath = folderStackState.currentPath;
  const result = await window.dockAPI.listFolder(dirPath, { sort: folderStackState.sort });
  if (gen !== folderStackGeneration || !folderStackState) return;
  if (!result?.ok) {
    showToast(result?.message || '无法读取文件夹内容');
    return;
  }
  if (pushCurrent && prevPath && prevPath !== dirPath) folderStackState.trail.push(prevPath);
  folderStackState.currentPath = result.path || dirPath;
  renderFolderStack(result);
}

function openFolderStack(item, initialResult) {
  if (!folderStackPanel) return;
  closeGroupPopover({ restoreHeight: false });
  launcher.close(false);
  folderStackGeneration++;
  folderStackState = {
    itemId: item.id,
    rootPath: initialResult.path || item.target,
    rootName: item.name,
    currentPath: initialResult.path || item.target,
    trail: [],
    sort: initialResult.sort === 'name' ? 'name' : 'recent',
  };
  folderStackPanel.hidden = false;
  window.dockAPI?.setHeight?.(480);
  renderFolderStack(initialResult);
}

folderStackGrid?.addEventListener('click', async (event) => {
  const btn = event.target.closest('.stack-entry');
  if (!btn || !folderStackState) return;
  const entryPath = btn.dataset.path;
  if (!entryPath) return;
  if (btn.dataset.dir === '1') {
    await reloadFolderStack(entryPath, { pushCurrent: true });
    return;
  }
  const parentId = folderStackState.itemId;
  closeFolderStack();
  try {
    const result = await window.dockAPI?.openTarget?.(entryPath);
    if (!result?.ok) showToast(result?.message || '暂时无法打开这个文件');
    else pulseDockItem(parentId);
  } catch { showToast('暂时无法打开这个文件，请重试'); }
});
folderStackBack?.addEventListener('click', () => {
  if (!folderStackState?.trail.length) return;
  const prev = folderStackState.trail.pop();
  void reloadFolderStack(prev);
});
folderStackPanel?.querySelectorAll('[data-stack-sort]').forEach(btn => {
  btn.addEventListener('click', () => {
    if (!folderStackState || folderStackState.sort === btn.dataset.stackSort) return;
    folderStackState.sort = btn.dataset.stackSort;
    void reloadFolderStack(folderStackState.currentPath);
  });
});
folderStackPanel?.querySelectorAll('[data-stack-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    const nextView = btn.dataset.stackView === 'list' ? 'list' : 'grid';
    if (settings.folderStackView === nextView) return;
    settings.folderStackView = nextView;
    applyFolderStackView();
    persistPreferences();
  });
});
document.querySelector('#folderStackOpenExplorer')?.addEventListener('click', async () => {
  if (!folderStackState) return;
  const target = folderStackState.currentPath;
  const parentId = folderStackState.itemId;
  closeFolderStack();
  try {
    const result = await window.dockAPI?.openTarget?.(target);
    if (!result?.ok) showToast(result?.message || '暂时无法打开这个文件夹');
    else pulseDockItem(parentId);
  } catch { showToast('暂时无法打开这个文件夹，请重试'); }
});
document.querySelector('#folderStackClose')?.addEventListener('click', () => closeFolderStack());
document.addEventListener('pointerdown', (event) => {
  if (!folderStackPanel || folderStackPanel.hidden) return;
  if (event.target.closest('#folderStackPanel') || event.target.closest('.dock')) return;
  closeFolderStack();
});

// Virtual App Group Popover & Management
const groupPopover = document.querySelector('#groupPopover');
const groupPopoverTitle = document.querySelector('#groupPopoverTitle');
const groupPopoverCount = document.querySelector('#groupPopoverCount');
const groupPopoverGrid = document.querySelector('#groupPopoverGrid');
const groupPopoverEmpty = document.querySelector('#groupPopoverEmpty');
let groupPopoverState = null;

function openGroupDialog({ mode = 'create', groupId = null, initialItemId = null } = {}) {
  if (!groupDialog) return;
  groupDialogState = { mode, groupId, initialItemId };
  const existing = groupId ? items.find(entry => entry.id === groupId && entry.type === 'group') : null;
  groupDialogTitle.textContent = mode === 'rename' ? '重命名应用分组' : initialItemId ? '新建分组并移入' : '新建应用分组';
  groupNameInput.value = mode === 'rename' && existing ? existing.name : '';
  groupError.textContent = '';
  if (!isSettingsWindow && !launcher.isOpen() && (!folderStackPanel || folderStackPanel.hidden) && (!groupPopover || groupPopover.hidden)) {
    window.dockAPI?.setHeight?.(480);
  }
  groupDialog.showModal();
  groupNameInput.focus();
  if (mode === 'rename') groupNameInput.select();
}

groupDialog?.addEventListener('close', () => {
  if (!isSettingsWindow && !launcher.isOpen() && !settingsPanel.classList.contains('is-open') && (!folderStackPanel || folderStackPanel.hidden) && (!groupPopover || groupPopover.hidden)) {
    window.dockAPI?.setHeight?.(collapsedHeight());
  }
});

function createGroup(name, initialItemId = null) {
  const cleanName = boundedString(name, 24);
  if (!cleanName) return null;
  const sourceItem = initialItemId ? items.find(entry => entry.id === initialItemId && entry.type !== 'separator' && entry.type !== 'group') : null;
  const groupId = `group-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const newGroup = {
    id: groupId,
    type: 'group',
    name: cleanName,
    children: sourceItem ? [{ ...sourceItem }] : [],
  };
  let nextItems;
  if (sourceItem) {
    nextItems = items.map(entry => entry.id === sourceItem.id ? newGroup : entry);
  } else {
    if (items.length >= 500) { showToast('最多可保存 500 个入口'); return null; }
    nextItems = [...items, newGroup];
  }
  if (!commitItems(nextItems)) return null;
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (launcher.isOpen()) launcher.render({ preserveScroll: true });
  showToast(sourceItem ? `已创建分组“${cleanName}”并移入 ${sourceItem.name}` : `已创建分组“${cleanName}”`);
  return newGroup;
}

function renameGroup(groupId, nextName) {
  const cleanName = boundedString(nextName, 24);
  if (!cleanName) return false;
  const target = items.find(entry => entry.id === groupId && entry.type === 'group');
  if (!target) return false;
  if (!commitItems(items.map(entry => entry.id === groupId ? { ...entry, name: cleanName } : entry))) return false;
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (groupPopoverState?.groupId === groupId) renderGroupPopover();
  showToast(`分组已重命名为“${cleanName}”`);
  return true;
}

function moveItemToGroup(itemId, groupId) {
  const source = items.find(entry => entry.id === itemId && entry.type !== 'separator' && entry.type !== 'group');
  const group = items.find(entry => entry.id === groupId && entry.type === 'group');
  if (!source || !group) return false;
  if ((group.children || []).length >= 32) { showToast('每个分组最多容纳 32 个应用'); return false; }
  const nextItems = items
    .filter(entry => entry.id !== source.id)
    .map(entry => entry.id === groupId ? { ...entry, children: [...(entry.children || []), { ...source }] } : entry);
  if (!commitItems(nextItems)) return false;
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (groupPopoverState?.groupId === groupId) renderGroupPopover();
  pulseDockItem(groupId);
  showToast(`已将 ${source.name} 移入分组“${group.name}”`);
  return true;
}

function ejectFromGroup(groupId, childId) {
  const idx = items.findIndex(entry => entry.id === groupId && entry.type === 'group');
  if (idx < 0) return false;
  const group = items[idx];
  const child = (group.children || []).find(entry => entry.id === childId);
  if (!child) return false;
  const updatedGroup = { ...group, children: group.children.filter(entry => entry.id !== childId) };
  const nextItems = [...items.slice(0, idx), updatedGroup, { ...child }, ...items.slice(idx + 1)];
  if (!commitItems(nextItems)) return false;
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  if (groupPopoverState?.groupId === groupId) renderGroupPopover();
  showToast(`已将 ${child.name} 移出到程序坞`);
  return true;
}

function ungroupItem(groupId) {
  const idx = items.findIndex(entry => entry.id === groupId && entry.type === 'group');
  if (idx < 0) return false;
  const group = items[idx];
  const restored = Array.isArray(group.children) ? group.children.map(c => ({ ...c })) : [];
  const nextItems = [...items.slice(0, idx), ...restored, ...items.slice(idx + 1)];
  if (groupPopoverState?.groupId === groupId) closeGroupPopover();
  if (!commitItems(nextItems)) return false;
  renderDock();
  if (settingsPanel.classList.contains('is-open')) renderManageList();
  showToast(restored.length ? `已解散分组“${group.name}”，${restored.length} 个应用已放回程序坞` : `已解散空分组“${group.name}”`);
  return true;
}

function refreshGroupPopoverRunning() {
  if (!groupPopover || groupPopover.hidden || !groupPopoverState) return;
  const group = items.find(entry => entry.id === groupPopoverState.groupId && entry.type === 'group');
  if (!group) return;
  const byId = new Map((group.children || []).map(c => [c.id, c]));
  groupPopoverGrid?.querySelectorAll('.group-app-card[data-child-id]').forEach(card => {
    const child = byId.get(card.dataset.childId);
    if (!child) return;
    const wg = matchItemWindows(child);
    const running = settings.runningIndicators && ((child.target && runningTargets.has(targetKey(child.target))) || Boolean(wg?.windows?.length));
    card.classList.toggle('is-running', Boolean(running));
  });
}

function renderGroupPopover() {
  if (!groupPopover || !groupPopoverState) return;
  const group = items.find(entry => entry.id === groupPopoverState.groupId && entry.type === 'group');
  if (!group) { closeGroupPopover(); return; }
  const children = Array.isArray(group.children) ? group.children : [];
  groupPopoverTitle.textContent = group.name;
  groupPopoverCount.textContent = `${children.length} 个应用`;
  groupPopoverGrid.replaceChildren();
  groupPopoverEmpty.hidden = children.length > 0;
  const generation = iconRequestGeneration;
  const frag = document.createDocumentFragment();
  for (const child of children) {
    const card = document.createElement('div');
    const wg = matchItemWindows(child);
    const running = settings.runningIndicators && ((child.target && runningTargets.has(targetKey(child.target))) || Boolean(wg?.windows?.length));
    card.className = `group-app-card${running ? ' is-running' : ''}`;
    card.setAttribute('role', 'listitem');
    card.dataset.childId = child.id;
    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'group-app-main';
    mainBtn.title = child.name;
    const iconBox = document.createElement('span');
    iconBox.className = 'group-app-icon';
    iconBox.style.cssText = stylesFor(child);
    iconBox.innerHTML = iconContent(child);
    const nameSpan = document.createElement('span');
    nameSpan.className = 'group-app-name';
    nameSpan.textContent = child.name;
    mainBtn.append(iconBox, nameSpan);
    const ejectBtn = document.createElement('button');
    ejectBtn.type = 'button';
    ejectBtn.className = 'group-app-eject';
    ejectBtn.textContent = '↗';
    ejectBtn.title = '移出到主程序坞';
    ejectBtn.setAttribute('aria-label', `将 ${child.name} 移出到程序坞`);
    card.append(mainBtn, ejectBtn);
    frag.appendChild(card);

    if (child.target && !window.dockIcons.preferred(child) && !dockIconCache.has(targetKey(child.target)) && window.dockAPI?.getIcon && !powerPaused) {
      window.dockAPI.getIcon(child.target).then(icon => {
        if (generation !== iconRequestGeneration || powerPaused || !icon) return;
        rememberDockIcon(child.target, icon);
        if (!iconBox.isConnected || customIconStore.get(child)) return;
        iconBox.innerHTML = `<img src="${icon}" alt="" draggable="false" />`;
      }).catch(() => {});
    }
  }
  groupPopoverGrid.appendChild(frag);
}

function openGroupPopover(groupId) {
  if (!groupPopover) return;
  const group = items.find(entry => entry.id === groupId && entry.type === 'group');
  if (!group) return;
  closeFolderStack({ restoreHeight: false });
  launcher.close(false);
  groupPopoverState = { groupId };
  groupPopover.hidden = false;
  window.dockAPI?.setHeight?.(480);
  renderGroupPopover();
}

function closeGroupPopover({ restoreHeight = true } = {}) {
  if (!groupPopover || groupPopover.hidden) return;
  groupPopoverState = null;
  groupPopover.hidden = true;
  groupPopoverGrid?.replaceChildren();
  if (restoreHeight && !isSettingsWindow && !launcher.isOpen() && !settingsPanel.classList.contains('is-open') && (!folderStackPanel || folderStackPanel.hidden)) {
    window.dockAPI?.setHeight?.(collapsedHeight());
  }
}

async function launchGroupChild(groupId, childId, { forceNew = false } = {}) {
  const group = items.find(entry => entry.id === groupId && entry.type === 'group');
  const child = group?.children?.find(entry => entry.id === childId);
  if (!child?.target) return;
  if (!window.dockAPI?.openTarget) { showToast('请在桌面应用中打开快捷方式'); return; }
  if (!forceNew && settings.windowFocusOnClick && window.dockAPI?.windowAction) {
    const article = dockRow.querySelector(`.dock-item[data-id="${CSS.escape(groupId)}"]`);
    const winGroup = await resolveLiveItemWindows(child);
    if (winGroup?.windows?.length) {
      closeGroupPopover();
      await focusOrToggleWindows(winGroup.windows, { article, targetForFallback: child.target });
      return;
    }
    if (await tryRevealHiddenApp(child, { article })) {
      closeGroupPopover();
      return;
    }
  }
  closeGroupPopover();
  try {
    const result = await window.dockAPI.openTarget(child.target);
    if (!result?.ok) showToast(result?.message || '暂时无法打开这个位置');
    else { pulseDockItem(groupId); recordRecent(child); setTimeout(() => void refreshOpenWindows(), 450); }
  } catch { showToast('暂时无法打开这个位置，请重试'); }
}

groupPopoverGrid?.addEventListener('click', (event) => {
  if (!groupPopoverState) return;
  const card = event.target.closest('.group-app-card[data-child-id]');
  if (!card) return;
  if (event.target.closest('.group-app-eject')) {
    ejectFromGroup(groupPopoverState.groupId, card.dataset.childId);
    return;
  }
  void launchGroupChild(groupPopoverState.groupId, card.dataset.childId, { forceNew: event.shiftKey });
});
groupPopoverGrid?.addEventListener('auxclick', (event) => {
  if (event.button !== 1 || !groupPopoverState) return;
  const card = event.target.closest('.group-app-card[data-child-id]');
  if (!card) return;
  event.preventDefault();
  void launchGroupChild(groupPopoverState.groupId, card.dataset.childId, { forceNew: true });
});
document.querySelector('#groupPopoverAdd')?.addEventListener('click', () => {
  if (!groupPopoverState) return;
  openAddDialog(groupPopoverState.groupId);
});
document.querySelector('#groupPopoverRename')?.addEventListener('click', () => {
  if (!groupPopoverState) return;
  openGroupDialog({ mode: 'rename', groupId: groupPopoverState.groupId });
});
document.querySelector('#groupPopoverUngroup')?.addEventListener('click', () => {
  if (!groupPopoverState) return;
  ungroupItem(groupPopoverState.groupId);
});
document.querySelector('#groupPopoverClose')?.addEventListener('click', () => closeGroupPopover());
document.addEventListener('pointerdown', (event) => {
  if (!groupPopover || groupPopover.hidden) return;
  if (event.target.closest('#groupPopover') || event.target.closest('.dock') || groupDialog?.open || addDialog?.open) return;
  closeGroupPopover();
});
document.querySelector('#addGroupButton')?.addEventListener('click', () => openGroupDialog({ mode: 'create' }));
groupForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = boundedString(groupNameInput.value, 24);
  if (!name) { groupError.textContent = '请输入分组名称'; return; }
  if (groupDialogState.mode === 'rename' && groupDialogState.groupId) {
    if (renameGroup(groupDialogState.groupId, name)) groupDialog.close();
    return;
  }
  if (createGroup(name, groupDialogState.initialItemId)) groupDialog.close();
});

async function openItem(id, { direct = false, forceNew = false } = {}) {
  const item = items.find((candidate) => candidate.id === id);
  if (!item || item.type === 'separator') return;
  if (item.type === 'group') {
    if (groupPopoverState?.groupId === item.id) closeGroupPopover();
    else openGroupPopover(item.id);
    return;
  }
  if (!item.target) { openSettings(); showToast(`请先为“${item.name}”设置打开位置`); return; }
  if (!window.dockAPI?.openTarget) { showToast('请在 Electron 应用中打开快捷方式'); return; }
  if (!forceNew && settings.windowFocusOnClick && window.dockAPI?.windowAction) {
    const article = dockRow.querySelector(`.dock-item[data-id="${CSS.escape(item.id)}"]`);
    const winGroup = await resolveLiveItemWindows(item);
    if (winGroup?.windows?.length) {
      closeFolderStack();
      await focusOrToggleWindows(winGroup.windows, { article, targetForFallback: item.target });
      return;
    }
    if (await tryRevealHiddenApp(item, { article })) {
      closeFolderStack();
      closeGroupPopover();
      return;
    }
  }
  if (!direct && window.dockAPI?.listFolder && isStackCandidate(item.target)) {
    if (folderStackState?.itemId === item.id) { closeFolderStack(); return; }
    try {
      const listing = await window.dockAPI.listFolder(item.target, { sort: 'recent' });
      if (listing?.ok) { openFolderStack(item, listing); return; }
    } catch {}
  }
  closeFolderStack();
  closeGroupPopover();
  if (item.target === 'lume:media-disc') {
    pulseDockItem(item.id);
    if (window.dockAPI?.controlMedia) {
      void window.dockAPI.controlMedia('play-pause');
    } else {
      showToast('迷你唱片媒体控制仅在 Windows 桌面环境下可用');
    }
    return;
  }
  if (item.target === 'ms-clock:') {
    pulseDockItem(item.id);
    void window.dockAPI?.openTarget?.('ms-settings:dateandtime');
    return;
  }
  if (item.target.startsWith('lume-action:')) {
    const act = item.target.slice('lume-action:'.length);
    pulseDockItem(item.id);
    if (act === 'toggle-theme') {
      void toggleSystemAndDockTheme();
      return;
    }
    if (act === 'keep-awake') {
      void toggleKeepAwakeMode();
      return;
    }
    if (act === 'color-picker') {
      void openScreenColorPicker();
      return;
    }
    if (act === 'pomodoro') {
      void openFocusHubFlyout('pomo');
      return;
    }
    if (act === 'notes') {
      void openFocusHubFlyout('notes');
      return;
    }
    if (act === 'sleep') {
      if (!window.confirm('确认让电脑立即进入睡眠状态吗？')) return;
    }
    if (!window.dockAPI?.runSystemAction) {
      showToast('该系统快捷指令仅在 Windows 客户端可用');
      return;
    }
    try {
      const res = await window.dockAPI.runSystemAction(act);
      if (res?.message) showToast(res.message);
      else if (!res?.ok) showToast(`无法执行「${item.name}」`);
    } catch { showToast(`无法执行「${item.name}」`); }
    return;
  }
  try {
    const result = await window.dockAPI.openTarget(item.target);
    if (!result.ok) showToast(result.message || '暂时无法打开这个位置');
    else { pulseDockItem(item.id); recordRecent(item); setTimeout(() => void refreshOpenWindows(), 450); }
  } catch { showToast('暂时无法打开这个位置，请重试'); }
}

function openSettings() {
  closeFolderStack({ restoreHeight: false });
  closeGroupPopover({ restoreHeight: false });
  if (!isSettingsWindow && window.dockAPI?.openSettings) {
    launcher.close(false);
    window.dockAPI.setHeight(collapsedHeight());
    return window.dockAPI.openSettings();
  }
  try { launcher.close(false); } catch {}
  settingsPanel.inert = false;
  if (!isSettingsWindow) window.dockAPI?.setHeight?.(600);
  settingsPanel.classList.add('is-open');
  settingsPanel.setAttribute('aria-hidden', 'false');
  try { syncRunningTimer(); } catch {}
  try { renderProfileBar(); renderManageList(); } catch (error) {
    try { window.dockAPI?.reportRuntimeError?.('settings:renderManageList', error?.message || String(error)); } catch {}
  }
  void loadIntegrationStatus();
  void loadTaskbarStatus();
  void checkLegacyMigration();
  void loadDisplays();
}

function closeSettings() {
  if (isSettingsWindow) return window.dockAPI?.closeSettings?.();
  settingsPanel.inert = true;
  settingsPanel.classList.remove('is-open');
  settingsPanel.setAttribute('aria-hidden', 'true');
  window.dockAPI?.setHeight?.(collapsedHeight());
  syncRunningTimer();
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 2200);
}

function escapeHtml(value) { return String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char])); }

document.querySelector('#closeSettings').addEventListener('click', closeSettings);
if (!isMirrorDock) {
  window.dockAPI?.onTrayOpenSettings?.(() => openSettings());
  window.dockAPI?.onTrayDesktopOnly?.((enabled) => {
    settings.desktopOnly = enabled;
    syncPreferenceControls();
    if (isSettingsWindow) savedSettings.desktopOnly = enabled;
    else persistPreferences();
  });
  window.dockAPI?.onTrayAutoHide?.((enabled) => {
    settings.autoHide = enabled;
    const toggle = document.querySelector('#autoHideToggle');
    if (toggle) toggle.checked = enabled;
    if (isSettingsWindow) {
      savedSettings.autoHide = enabled;
    } else {
      persistPreferences();
    }
  });
  window.dockAPI?.onTrayDodgeWindow?.((enabled) => {
    settings.dodgeWindow = enabled;
    syncPreferenceControls();
    if (isSettingsWindow) savedSettings.dodgeWindow = enabled;
    else persistPreferences();
  });
  window.dockAPI?.onTrayHideTaskbar?.((enabled) => {
    const nextMode = enabled ? (settings.taskbarMode === 'full-hide' ? 'full-hide' : 'auto-hide') : 'off';
    settings.taskbarMode = nextMode;
    settings.hideTaskbar = nextMode !== 'off';
    syncPreferenceControls();
    if (isSettingsWindow) { savedSettings.taskbarMode = nextMode; savedSettings.hideTaskbar = settings.hideTaskbar; }
    else persistPreferences();
  });
  window.dockAPI?.onTrayTaskbarMode?.((mode) => {
    const nextMode = ['off', 'auto-hide', 'full-hide'].includes(mode) ? mode : 'off';
    settings.taskbarMode = nextMode;
    settings.hideTaskbar = nextMode !== 'off';
    syncPreferenceControls();
    if (isSettingsWindow) { savedSettings.taskbarMode = nextMode; savedSettings.hideTaskbar = settings.hideTaskbar; }
    else persistPreferences();
  });
  window.dockAPI?.onTrayDockPosition?.((position) => {
    if (!['bottom', 'left', 'right'].includes(position)) return;
    settings.dockPosition = position;
    applyDockPreferences();
    syncPreferenceControls();
    persistPreferences();
    dockMotion.reset();
    dockMotion.refresh();
  });
  window.dockAPI?.onTrayDisplayMode?.((mode) => {
    settings.displayMode = normalizeSettings({ ...settings, displayMode: mode }).displayMode;
    syncPreferenceControls();
    persistPreferences();
  });
}
let addDialogWebMode = false;
function openAddDialog(targetGroupId = null, { webMode = false } = {}) {
  addDialogGroupId = typeof targetGroupId === 'string' && targetGroupId ? targetGroupId : null;
  addDialogWebMode = Boolean(webMode);
  const form = document.querySelector('#addForm');
  form.reset();
  document.querySelector('#addError').textContent = '';
  const heading = document.querySelector('#addDialog h2');
  const submitBtn = document.querySelector('#addDialog button[type="submit"]');
  const presetBar = document.querySelector('#webPresetBar');
  const pickerRow = document.querySelector('#addDialog .target-picker');
  const grp = addDialogGroupId ? items.find(entry => entry.id === addDialogGroupId && entry.type === 'group') : null;
  if (heading) heading.textContent = grp ? `添加到分组“${grp.name}”` : (addDialogWebMode ? '固定网页到程序坞' : '添加一个入口');
  if (submitBtn) submitBtn.textContent = grp ? '添加到分组' : (addDialogWebMode ? '固定网页' : '添加到程序坞');
  if (presetBar) presetBar.hidden = !addDialogWebMode;
  if (pickerRow) pickerRow.hidden = addDialogWebMode;
  if (form?.elements?.name) form.elements.name.placeholder = addDialogWebMode ? '例如：GitHub / 哔哩哔哩' : '例如：工作文件夹';
  if (form?.elements?.target) form.elements.target.placeholder = addDialogWebMode ? '例如：https://github.com 或直接输入域名' : '文件夹路径或 https:// 链接';
  addDialog.showModal();
}
document.querySelector('#addButton').addEventListener('click', () => openAddDialog(null));
document.querySelector('#addWebShortcutBtn')?.addEventListener('click', () => openAddDialog(null, { webMode: true }));
document.querySelector('#webPresetBar')?.addEventListener('click', event => {
  const chip = event.target.closest('.web-preset-chip');
  if (!chip) return;
  const form = document.querySelector('#addForm');
  if (form?.elements?.name) form.elements.name.value = chip.dataset.webName || '';
  if (form?.elements?.target) form.elements.target.value = chip.dataset.webUrl || '';
});
addDialog?.addEventListener('close', () => { addDialogGroupId = null; addDialogWebMode = false; });
function targetKey(target) {
  const text = String(target).trim();
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(text) ? text.replaceAll('/', '\\').toLowerCase() : text;
}

async function scanDesktop({ automatic = false } = {}) {
  if (desktopScanPending) return desktopScanPending;
  if (!window.dockAPI?.scanDesktop) {
    if (!automatic) showToast('请在程序坞应用中扫描桌面');
    return;
  }
  const button = document.querySelector('#importButton');
  button.disabled = true;
  button.textContent = '正在扫描…';
  desktopScanPending = (async () => {
    try {
      const result = await window.dockAPI.scanDesktop();
      const existing = new Set([...libraryItems, ...items].flatMap((item) => [targetKey(item.target), ...(item.collectedFrom ? [targetKey(item.collectedFrom)] : [])]));
      const freshItems = [];
      for (const item of result.items || []) {
        const key = targetKey(item.target);
        if (!safeTarget(item.target) || existing.has(key)) continue;
        existing.add(key);
        freshItems.push({ ...item, id: `desktop-${Date.now()}-${Math.random().toString(16).slice(2)}` });
      }
      if (freshItems.length) {
        const previous = libraryItems;
        libraryItems = normalizeItems([...libraryItems, ...freshItems], [], false, 2000);
        if (!writeSharedState([[LIBRARY_KEY, JSON.stringify(libraryItems)]])) { libraryItems = previous; return; }
        if (launcher.isOpen()) launcher.render();
        showToast(`已收录 ${freshItems.length} 个桌面入口到全部应用${result.warnings?.length ? '，部分桌面未能读取' : ''}`);
      } else if (result.error || result.warnings?.length) {
        showToast('部分桌面无法读取，可重新扫描或手动添加');
      } else if (!automatic) {
        showToast('桌面入口已收录到全部应用，点击星号可固定到程序坞');
      }
    } catch (error) {
      try { window.dockAPI?.reportRuntimeError?.('scan-desktop', error?.message || String(error)); } catch {}
      showToast('桌面扫描失败，可稍后重新扫描或手动添加');
    } finally {
      desktopScanPending = null;
      button.disabled = false;
      button.textContent = '重新扫描桌面';
    }
  })();
  return desktopScanPending;
}

document.querySelector('#importButton').addEventListener('click', () => void scanDesktop());

async function pickTarget(kind) {
  const errorCopy = document.querySelector('#addError');
  errorCopy.textContent = '';
  if (!window.dockAPI?.pickTarget) { errorCopy.textContent = '请在程序坞应用中选择文件，也可直接输入路径'; return; }
  const buttons = document.querySelectorAll('.target-picker button');
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const result = await window.dockAPI.pickTarget(kind);
    if (result.error) { errorCopy.textContent = '无法选择文件，请直接输入路径'; return; }
    if (result.canceled) return;
    const form = document.querySelector('#addForm');
    form.elements.target.value = result.target;
    if (!form.elements.name.value.trim()) form.elements.name.value = result.name.slice(0, 20);
  } catch {
    errorCopy.textContent = '无法选择文件，请直接输入路径';
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
}
document.querySelector('#pickFileButton').addEventListener('click', () => void pickTarget('file'));
document.querySelector('#pickFolderButton').addEventListener('click', () => void pickTarget('folder'));
document.querySelector('#quitButton').addEventListener('click', () => window.dockAPI?.quit?.());

document.querySelector('#addForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  let rawTarget = String(data.get('target') || '').trim();
  if (/^(?:javascript|data|vbscript):/i.test(rawTarget)) {
    document.querySelector('#addError').textContent = '不支持此类脚本或数据链接';
    return;
  }
  if (addDialogWebMode && rawTarget && !/^https?:\/\//i.test(rawTarget) && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[:/?#].*)?$/i.test(rawTarget)) {
    rawTarget = `https://${rawTarget}`;
  }
  const target = safeTarget(rawTarget);
  let name = boundedString(String(data.get('name') || ''), 40);
  if (!name && /^https?:\/\//i.test(target)) {
    try { name = new URL(target).hostname.replace(/^www\./i, '').slice(0, 20); } catch {}
  }
  if (!name || !target) return;
  if (hasPinnedTarget(target)) {
    document.querySelector('#addError').textContent = '这个入口已在程序坞中';
    return;
  }
  const nextDismissed = new Set(dismissedTargets);
  nextDismissed.delete(targetKey(target));
  const added = { id: `custom-${Date.now()}-${Math.random().toString(16).slice(2)}`, name, target, glyph: String(data.get('glyph') || name.slice(0, 1)).trim(), color: String(data.get('color') || 'amber'), pinned: true };
  const maybeFetchFavicon = (itemObj) => {
    if (!/^https?:\/\//i.test(itemObj.target || '') || !window.dockAPI?.fetchWebsiteFavicon) return;
    void window.dockAPI.fetchWebsiteFavicon(itemObj.target).then(res => {
      if (res?.ok && typeof res.dataUrl === 'string' && res.dataUrl.startsWith('data:image/png;base64,')) {
        try {
          customIconStore.set(itemObj, res.dataUrl);
          renderDock();
          if (settingsPanel.classList.contains('is-open')) renderManageList();
        } catch {}
      }
    }).catch(() => {});
  };
  if (addDialogGroupId) {
    const grp = items.find(entry => entry.id === addDialogGroupId && entry.type === 'group');
    if (grp) {
      if ((grp.children || []).length >= 32) {
        document.querySelector('#addError').textContent = '该分组最多容纳 32 个应用';
        return;
      }
      const nextItems = items.map(entry => entry.id === addDialogGroupId ? { ...entry, children: [...(entry.children || []), added] } : entry);
      if (!commitItems(nextItems, nextDismissed)) return;
      renderDock(); renderManageList();
      if (groupPopoverState?.groupId === addDialogGroupId) renderGroupPopover();
      addDialogGroupId = null;
      addDialog.close();
      showToast(`已添加 ${name} 到分组“${grp.name}”`);
      maybeFetchFavicon(added);
      if (launcher.isOpen()) launcher.render();
      return;
    }
  }
  if (!commitItems([...items, added], nextDismissed)) return;
  renderDock(); renderManageList(); addDialog.close(); showToast(`已添加 ${name}`);
  maybeFetchFavicon(added);
  if (launcher.isOpen()) launcher.render();
});

['autoHide', 'launch', 'magnify', 'systemInfo'].forEach((key) => {
  const toggle = document.querySelector(`#${key}Toggle`);
  toggle.checked = Boolean(settings[key]);
  toggle.addEventListener('change', async () => {
    settings[key] = toggle.checked;
    persistPreferences();
    if (key === 'launch') await window.dockAPI?.setLoginItem?.(toggle.checked);
    if (key === 'autoHide') await window.dockAPI?.setAutoHide?.(toggle.checked);
    if (key === 'magnify') {
      settings.hoverEffect = toggle.checked ? 'magnify' : (settings.hoverEffect === 'magnify' ? 'none' : settings.hoverEffect);
      document.documentElement.dataset.hoverEffect = settings.hoverEffect;
      document.body.classList.toggle('no-magnify', settings.hoverEffect !== 'magnify');
      syncPreferenceControls();
      dockMotion.reset();
    }
    if (key === 'systemInfo') {
      document.querySelector('.dock-shell').classList.toggle('system-info-disabled', !toggle.checked);
      syncSystemInfoTimers();
      scheduleReportHitRects();
    }
  });
});

lyricsToggle.checked = Boolean(settings.lyricsBar);
lyricsConfig.hidden = !settings.lyricsBar;
lyricsToggle.addEventListener('change', () => {
  settings.lyricsBar = lyricsToggle.checked;
  lyricsConfig.hidden = !settings.lyricsBar;
  persistPreferences();
  renderLyrics({ reset: true });
  if (settings.lyricsBar && !lyricsLines().length) {
    openLyricsDialog();
    showToast('请先添加歌词内容');
  }
});

const recycleBinToggle = document.querySelector('#recycleBinToggle');
recycleBinToggle.checked = settings.showRecycleBin;
recycleBinToggle.addEventListener('change', () => {
  settings.showRecycleBin = recycleBinToggle.checked;
  persistPreferences();
  renderDock();
});

document.body.classList.toggle('no-magnify', !settings.magnify);
document.querySelector('.dock-shell').classList.toggle('system-info-disabled', !settings.systemInfo);
renderLyrics({ reset: true });
if (!isSettingsWindow) void window.dockAPI?.setAutoHide?.(Boolean(settings.autoHide));
async function hydrateDefaultTargets() {
  if (!window.dockAPI?.getDefaultTargets) return;
  const targetMap = await window.dockAPI.getDefaultTargets();
  let changed = false;
  items = items.map((item) => {
    const target = targetMap?.[item.id];
    if (!item.target && target) {
      changed = true;
      return { ...item, target };
    }
    return item;
  });
  if (changed) save();
  renderDock();
}

const launcher = window.createLauncher({
  getPinned: () => flattenPinnedApps(items), getLibrary: () => libraryItems, getRecent: () => recentItems, recordRecent, keyForTarget: targetKey, escape: escapeHtml,
  getLauncherHeight: () => settings.launcherHeight,
  getLauncherConfig: () => ({
    mode: settings.launcherMode,
    gridMode: settings.launcherGridMode,
    gridCols: settings.launcherGridCols,
    gridRows: settings.launcherGridRows,
    iconScale: settings.launcherIconScale,
  }),
  getCustomSearchEngines: () => settings.customSearchEngines || '',
  getQuickBookmarks: () => settings.quickBookmarks || '',
  getQuickSnippets: () => settings.quickSnippets || '',
  getOpenWindows: () => [...openWindowsByExe.values()].flatMap(g => (g.windows || []).map(w => ({ ...w, appName: g.appName, exe: g.exe }))),
  refreshOpenWindowsForLauncher: async () => {
    if (!window.dockAPI?.listWindows) return [];
    try {
      const res = await window.dockAPI.listWindows();
      const raw = Array.isArray(res?.windows) ? res.windows : [];
      return raw.map(w => ({
        hwnd: String(w.hwnd || ''),
        title: String(w.title || ''),
        appName: String(w.appName || w.exeName || ''),
        exe: String(w.exe || ''),
        active: Boolean(w.active),
        minimized: Boolean(w.minimized),
      })).filter(w => w.hwnd);
    } catch { return []; }
  },
  focusWindowHwnd: async (hwnd) => {
    if (!hwnd || !window.dockAPI?.windowAction) return false;
    const res = await window.dockAPI.windowAction({ action: 'activate', hwnd: String(hwnd) }).catch(() => null);
    if (res?.ok) setTimeout(() => void refreshOpenWindows(true), 180);
    return Boolean(res?.ok);
  },
  isClipboardHistoryEnabled: () => Boolean(settings.clipboardHistory),
  onQuickAction: (act) => {
    if (act === 'toggle-keep-awake') void toggleKeepAwakeMode();
    else if (act === 'open-color-picker') void openScreenColorPicker();
    else if (act === 'open-focus-hub') void openFocusHubFlyout('pomo');
  },
  onFullscreenChange: async (active) => {
    const next = active === true;
    launcherFullscreenActive = next;
    lastAppliedLayoutKey = '';
    if (!isSettingsWindow) {
      await window.dockAPI?.setLayout?.({
        iconSize: settings.iconSize,
        dockWidth: settings.dockWidth,
        bottomGap: settings.dockBottomGap,
        position: settings.dockPosition,
        launcherWidth: settings.launcherWidth,
        launcherFullscreen: next,
      });
    }
  },
  onToggleMode: () => {
    settings.launcherMode = settings.launcherMode === 'fullscreen' ? 'panel' : 'fullscreen';
    syncPreferenceControls();
    persistPreferences();
    void launcher.syncSize?.();
  },
  refreshLibrary: () => scanDesktop({ automatic: true }),
  editIcon: item => void iconEditor.open(item),
  notify: showToast, beforeOpen: () => { closeFolderStack({ restoreHeight: false }); closeGroupPopover({ restoreHeight: false }); if (!isSettingsWindow) closeSettings(); }, openAdd: () => openAddDialog(null), openSettings,
  restoreDock: () => { void window.dockAPI?.setHeight?.(collapsedHeight()); syncRunningTimer(); },
  addPinned: (item) => {
    if (hasPinnedTarget(item.target)) return false;
    try { customIconStore.link(item); } catch (error) { showToast(error.message); return false; }
    const added = { ...item, id: `pinned-${Date.now()}-${Math.random().toString(16).slice(2)}`, color: 'blue', glyph: item.name.slice(0, 1), pinned: true };
    const nextDismissed = new Set(dismissedTargets);
    nextDismissed.delete(targetKey(item.target));
    if (!commitItems([...items, added], nextDismissed)) return false;
    renderDock();
    showToast(`已固定 ${item.name}`);
    return true;
  },
  removePinned: (item) => {
    const key = targetKey(item.target);
    const aliases = new Set([key, ...(item.aliases || [])]);
    const matched = flattenPinnedApps(items).filter(entry => entry.target && aliases.has(targetKey(entry.target)));
    if (!matched.length) return false;
    const nextDismissed = new Set(dismissedTargets);
    for (const entry of matched) nextDismissed.add(targetKey(entry.target));
    const nextItems = items
      .filter(entry => entry.type === 'separator' || entry.type === 'group' || !aliases.has(targetKey(entry.target)))
      .map(entry => entry.type === 'group' ? { ...entry, children: (entry.children || []).filter(c => !aliases.has(targetKey(c.target))) } : entry);
    if (!commitItems(nextItems, nextDismissed)) return false;
    renderDock();
    if (groupPopoverState) renderGroupPopover();
    showToast(`已取消固定 ${item.name}，仍可在全部应用中找到`);
    return true;
  },
});
const iconEditor = window.createIconEditor({
  store: customIconStore, notify: showToast,
  changed: () => { renderDock(); if (settingsPanel.classList.contains('is-open')) renderManageList(); if (launcher.isOpen()) launcher.render({ preserveScroll: true }); },
  beforeOpen: async () => { if (!isSettingsWindow && !launcher.isOpen()) await window.dockAPI?.setHeight?.(600); },
  afterClose: () => {
    if (!isSettingsWindow && !launcher.isOpen() && !settingsPanel.classList.contains('is-open')) void window.dockAPI?.setHeight?.(collapsedHeight());
    if (launcher.isOpen()) document.querySelector('#appSearch').focus();
    else if (!isSettingsWindow) document.querySelector('#appsButton')?.focus();
  },
});
if (!isMirrorDock) {
  window.dockAPI?.onShortcutOpenLauncher?.(() => void launcher.open());
  window.dockAPI?.onShortcutActivateSlot?.((slotIndex) => {
    if (isSettingsWindow) return;
    const idx = Number(slotIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx > 8) return;
    const slotItems = items.filter((item) => item && item.type !== 'separator');
    const target = slotItems[idx];
    if (target) void openItem(target.id);
  });
}
if (!isSettingsWindow) window.dockAPI?.onSettingsPreview?.(() => {
  launcher.close(false); dockMotion.reset(); syncRunningTimer();
});
const integrationToggle = document.querySelector('#desktopIntegrationToggle');
const integrationHint = document.querySelector('#desktopIntegrationHint');
async function loadIntegrationStatus() {
  if (!window.dockAPI?.integrationStatus) {
    integrationHint.textContent = '请在安装后的 Windows 版本中开启';
    return;
  }
  try {
    const result = await window.dockAPI.integrationStatus();
    integrationToggle.checked = result.enabled;
    integrationToggle.disabled = !result.supported;
    integrationHint.textContent = result.message || (result.supported ? '右键桌面快捷方式即可收录 · 菜单位于“显示更多选项”' : '请在安装后的 Windows 版本中开启');
  } catch { integrationHint.textContent = '设置读取失败，重新打开设置可重试'; }
}
integrationToggle.addEventListener('change', async () => {
  const desired = integrationToggle.checked;
  integrationToggle.disabled = true;
  try {
    const result = await window.dockAPI.setDesktopIntegration(desired);
    integrationToggle.checked = result.enabled;
    if (!result.ok) showToast(result.message || '右键菜单设置失败');
    else showToast(desired ? '已开启桌面右键收纳菜单' : '已关闭桌面右键菜单');
  } catch { integrationToggle.checked = !desired; showToast('右键菜单设置失败，请重试'); }
  finally { integrationToggle.disabled = false; }
});
let importPending = false;
let importAgain = false;
async function receiveDesktopImports() {
  if (!window.dockAPI?.pendingDesktopImports) return;
  if (importPending) { importAgain = true; return; }
  importPending = true;
  try {
    do {
      importAgain = false;
      const result = await window.dockAPI.pendingDesktopImports();
      if (result.error) showToast(result.error);
      for (const entry of result.items || []) {
        const oldItems = items;
        const oldDismissed = new Set(dismissedTargets);
        // Replace a previous auto-scan entry rather than adding a duplicate.
        const existing = items.find(item => targetKey(item.target) === targetKey(entry.source) || targetKey(item.target) === targetKey(entry.target) || (item.collectedFrom && targetKey(item.collectedFrom) === targetKey(entry.source)));
        const imported = { ...existing, id: existing?.id || `collected-${entry.id}`, name: entry.name,
          target: entry.target, collectedFrom: entry.source, pinned: true, color: 'blue' };
        items = items.filter(item => item !== existing && targetKey(item.target) !== targetKey(entry.source));
        items.push(imported);
        dismissedTargets.delete(targetKey(entry.source));
        if (!save()) { items = oldItems; dismissedTargets = oldDismissed; showToast('收纳保存失败，桌面快捷方式已保留'); break; }
        renderDock();
        if (settingsPanel.classList.contains('is-open')) renderManageList();
        if (launcher.isOpen()) launcher.render();
        const trashSource = Boolean(settings.trashCollectedShortcuts);
        const ack = await window.dockAPI.acknowledgeDesktopImport(entry.id, trashSource);
        showToast(
          ack.ok
            ? ack.warning || ack.message || (trashSource ? `已收纳 ${entry.name}，桌面快捷方式已移入回收站` : `已加入程序坞：${entry.name}（桌面原快捷方式已保留）`)
            : ack.message || '已加入，桌面快捷方式已保留，请重启后重试'
        );
      }
    } while (importAgain);
  } catch { showToast('收纳未完成，桌面快捷方式已保留，可重启程序重试'); }
  finally { importPending = false; }
}
if (!isSettingsWindow && !isMirrorDock) window.dockAPI?.onDesktopImportsChanged(() => void receiveDesktopImports());
settingsPanel.inert = true;
const dockMotion = window.createDockMotion(dockRow);
if (!window.dockAPI) document.body.classList.add('browser-preview');
renderDock();
async function importTaskbarPinned({ automatic = false } = {}) {
  if (!window.dockAPI?.scanTaskbarPinned) {
    if (!automatic) showToast('请在 Windows 应用中导入任务栏图标');
    return 0;
  }
  const btn = document.querySelector('#importTaskbarButton');
  if (btn && !automatic) { btn.disabled = true; btn.textContent = '导入中…'; }
  try {
    const res = await window.dockAPI.scanTaskbarPinned();
    const list = Array.isArray(res?.items) ? res.items : [];
    if (!list.length) {
      if (!automatic) showToast('未在系统任务栏中检测到已固定的快捷方式');
      return 0;
    }
    const existingTargets = new Set(flattenPinnedApps(items).map(entry => targetKey(entry.target)).filter(Boolean));
    const existingNames = new Set(flattenPinnedApps(items).map(entry => String(entry.name || '').trim().toLowerCase()).filter(Boolean));
    const fresh = [];
    for (const entry of list) {
      const tk = targetKey(entry.target);
      const nk = String(entry.name || '').trim().toLowerCase();
      if (!tk || existingTargets.has(tk)) continue;
      if (automatic && existingNames.has(nk)) continue;
      existingTargets.add(tk);
      existingNames.add(nk);
      fresh.push({
        id: `taskbar-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        name: entry.name,
        target: entry.target,
        glyph: entry.glyph || entry.name.slice(0, 1).toUpperCase(),
        color: entry.color || 'blue',
        pinned: true,
      });
    }
    if (!fresh.length) {
      if (!automatic) showToast('任务栏中的常用图标已在程序坞里');
      return 0;
    }
    const room = Math.max(0, 500 - items.length);
    const toAdd = fresh.slice(0, Math.min(automatic ? 14 : 24, room));
    if (!toAdd.length) return 0;
    if (commitItems([...items, ...toAdd])) {
      renderDock();
      if (settingsPanel.classList.contains('is-open')) renderManageList();
      if (!automatic) showToast(`已导入 ${toAdd.length} 个任务栏固定应用`);
      return toAdd.length;
    }
    return 0;
  } catch {
    if (!automatic) showToast('读取任务栏固定应用失败，请重试');
    return 0;
  } finally {
    if (btn && !automatic) { btn.disabled = false; btn.textContent = activeLocale() === 'en-US' ? 'Import Taskbar' : '导入任务栏'; }
  }
}
document.querySelector('#importTaskbarButton')?.addEventListener('click', () => void importTaskbarPinned({ automatic: false }));

function maybeShowWelcomeTaskbarTip(importedCount = 0) {
  if (!welcomeTaskbarTip || isSettingsWindow || isMirrorDock || !window.__TAURI__) return;
  if (settings.taskbarMode !== 'off') return;
  try {
    if (localStorage.getItem(WELCOME_TASKBAR_DISMISSED_KEY)) return;
  } catch { return; }
  if (welcomeTaskbarText) {
    welcomeTaskbarText.textContent = importedCount > 0
      ? `已自动同步任务栏 ${importedCount} 个常用应用 · 是否隐藏原生 Windows 任务栏防重复？`
      : '是否隐藏原生 Windows 任务栏防底部重复？退出软件会自动无损恢复';
  }
  welcomeTaskbarTip.hidden = false;
  scheduleReportHitRects();
}
function dismissWelcomeTaskbarTip() {
  try { localStorage.setItem(WELCOME_TASKBAR_DISMISSED_KEY, '1'); } catch {}
  if (welcomeTaskbarTip) welcomeTaskbarTip.hidden = true;
  scheduleReportHitRects();
}
document.querySelector('#welcomeFullHideBtn')?.addEventListener('click', () => {
  dismissWelcomeTaskbarTip();
  void applyTaskbarModePreference('full-hide');
});
document.querySelector('#welcomeAutoHideBtn')?.addEventListener('click', () => {
  dismissWelcomeTaskbarTip();
  void applyTaskbarModePreference('auto-hide');
});
document.querySelector('#welcomeDismissBtn')?.addEventListener('click', dismissWelcomeTaskbarTip);

window.dockReady = (async () => {
  if (isSettingsWindow) { openSettings(); return; }
  // Earlier releases marked automatic scans with desktop-* IDs. Move only
  // those entries to the library; explicit pins/manual/collected entries stay.
  const legacyScans = items.filter(item => item.id.startsWith('desktop-') && !item.collectedFrom);
  if (legacyScans.length) {
    const legacyIds = new Set(legacyScans.map(item => item.id));
    if (commitItems(items.filter(item => !legacyIds.has(item.id)))) renderDock();
  }
  try { await hydrateDefaultTargets(); }
  catch { showToast('默认位置读取失败，可手动添加'); }
  if (!isMirrorDock) {
    let importedTaskbar = 0;
    if (window.__TAURI__?.core?.invoke) {
      let alreadyImported = false;
      try { alreadyImported = Boolean(localStorage.getItem(TASKBAR_IMPORTED_KEY)); } catch {}
      if (!alreadyImported) {
        try { localStorage.setItem(TASKBAR_IMPORTED_KEY, '1'); } catch {}
        importedTaskbar = await importTaskbarPinned({ automatic: true });
      }
      maybeShowWelcomeTaskbarTip(importedTaskbar);
      setTimeout(() => { if (!isSettingsWindow && !isMirrorDock) void scanDesktop({ automatic: true }); }, 1800);
    } else {
      await scanDesktop({ automatic: true });
    }
    await loadIntegrationStatus();
    await receiveDesktopImports();
  }
})();
// The launch preference is persisted in localStorage, while Windows startup
// is controlled by Electron. Sync it once when the renderer is ready.
if (!isSettingsWindow && !isMirrorDock) void window.dockAPI?.setLoginItem?.(Boolean(settings.launch));

for (const id of ['iconSize', 'iconGap', 'reflectionOpacity', 'dockWidth', 'magnifyScale', 'dockBottomGap']) {
  document.querySelector(`#${id}`)?.addEventListener('input', event => {
    settings[id] = Number(event.currentTarget.value);
    syncPreferenceControls(); applyGlassSettings(); applyDockPreferences(); persistPreferences(); dockMotion.refresh();
  });
}
document.querySelector('#hoverEffectSelect')?.addEventListener('change', event => {
  const next = ['magnify', 'lift', 'glow', 'none'].includes(event.currentTarget.value) ? event.currentTarget.value : 'magnify';
  settings.hoverEffect = next;
  settings.magnify = next === 'magnify';
  const magToggle = document.querySelector('#magnifyToggle');
  if (magToggle) magToggle.checked = settings.magnify;
  document.body.classList.toggle('no-magnify', !settings.magnify);
  applyDockPreferences();
  syncPreferenceControls();
  persistPreferences();
  dockMotion.reset();
});
document.querySelector('#topBarToggle')?.addEventListener('change', event => {
  settings.topBar = event.currentTarget.checked;
  applyDockPreferences();
  persistPreferences();
  if (!isTopBarWindow && !isMirrorDock) void window.dockAPI?.setTopBar?.(settings.topBar);
});
document.querySelector('#dynamicIconsToggle')?.addEventListener('change', event => {
  settings.dynamicIcons = event.currentTarget.checked;
  window.lumeDynamicIconsEnabled = settings.dynamicIcons;
  persistPreferences();
  renderDock();
});
document.querySelector('#wheelSwitchDesktopToggle')?.addEventListener('change', event => {
  settings.wheelSwitchDesktop = event.currentTarget.checked;
  persistPreferences();
});
document.querySelector('#iconShapeSelect')?.addEventListener('change', event => {
  const val = ['original', 'squircle', 'circle'].includes(event.currentTarget.value) ? event.currentTarget.value : 'original';
  settings.iconShape = val;
  applyDockPreferences();
  persistPreferences();
});
document.querySelector('#clickSoundSelect')?.addEventListener('change', event => {
  const val = ['off', 'bubble', 'wood', 'click'].includes(event.currentTarget.value) ? event.currentTarget.value : 'off';
  settings.clickSound = val;
  persistPreferences();
  if (val !== 'off') window.lumeSoundFx?.play?.(val);
});
document.querySelector('#bossKeySelect')?.addEventListener('change', async event => {
  const prev = settings.bossKey || '';
  const next = event.currentTarget.value;
  if (window.dockAPI?.setBossKey) {
    const res = await window.dockAPI.setBossKey(next).catch(() => null);
    if (res && res.ok === false) {
      event.currentTarget.value = prev;
      showToast(res.message || '设置老板键失败');
      return;
    }
  }
  settings.bossKey = next;
  persistPreferences();
  showToast(next ? `已启用全局老板键：${next.replace('CommandOrControl', 'Ctrl')}` : '已关闭全局老板键');
});
document.querySelector('#clipboardHistoryToggle')?.addEventListener('change', async event => {
  const enabled = event.currentTarget.checked;
  settings.clipboardHistory = enabled;
  const clearBtn = document.querySelector('#clearClipboardBtn');
  if (clearBtn) clearBtn.hidden = !enabled;
  persistPreferences();
  await window.dockAPI?.setClipboardHistory?.(enabled).catch(() => null);
  showToast(enabled ? '已开启纯内存剪贴板历史（启动台输入 cb 检索）' : '已关闭并清空内存剪贴板历史');
});
document.querySelector('#clearClipboardBtn')?.addEventListener('click', async () => {
  await window.dockAPI?.clearClipboardHistory?.().catch(() => null);
  showToast('已清空内存剪贴板历史');
});
document.querySelector('#customSearchEnginesInput')?.addEventListener('input', event => {
  settings.customSearchEngines = String(event.currentTarget.value || '').slice(0, 4000);
  persistPreferences();
});
document.querySelector('#quickBookmarksInput')?.addEventListener('input', event => {
  settings.quickBookmarks = String(event.currentTarget.value || '').slice(0, 4000);
  persistPreferences();
});
document.querySelector('#quickSnippetsInput')?.addEventListener('input', event => {
  settings.quickSnippets = String(event.currentTarget.value || '').slice(0, 6000);
  persistPreferences();
});
document.querySelector('#glassTextureSelect')?.addEventListener('change', event => {
  const val = ['none', 'aurora', 'sunset', 'ocean', 'cyber', 'paper', 'custom'].includes(event.currentTarget.value) ? event.currentTarget.value : 'none';
  settings.glassTexture = val;
  if (val !== 'none' && settings.hideDockBackground) settings.hideDockBackground = false;
  applyDockPreferences();
  applyGlassSettings();
  syncPreferenceControls();
  persistPreferences();
});
for (const key of ['dockGradStart', 'dockGradEnd']) {
  document.querySelector(`#${key}`)?.addEventListener('input', event => {
    const hex = String(event.currentTarget.value || '').toUpperCase();
    if (/^#[A-F\d]{6}$/.test(hex)) {
      settings[key] = hex;
      applyDockPreferences();
      persistPreferences();
    }
  });
}
document.querySelector('#dockGradAngle')?.addEventListener('input', event => {
  settings.dockGradAngle = Math.max(0, Math.min(360, Math.round(Number(event.currentTarget.value) || 135)));
  const out = document.querySelector('#dockGradAngleValue');
  if (out) out.textContent = `${settings.dockGradAngle}°`;
  applyDockPreferences();
  persistPreferences();
});
document.querySelector('#autoProfileSwitchToggle')?.addEventListener('change', event => {
  settings.autoProfileSwitch = event.currentTarget.checked;
  persistPreferences();
  showToast(settings.autoProfileSwitch ? '已开启按前景软件自动切换场景' : '已关闭自动场景切换');
});
document.querySelector('#profileMatchAppsInput')?.addEventListener('input', event => {
  const rule = boundedString(event.currentTarget.value, 200);
  const nextProfiles = {
    activeId: profileState.activeId,
    list: profileState.list.map(p => p.id === profileState.activeId ? { ...p, matchApps: rule } : p),
  };
  if (writeSharedState([[PROFILES_KEY, JSON.stringify(nextProfiles)]])) {
    profileState = nextProfiles;
  }
});
document.querySelector('#copyThemeCodeBtn')?.addEventListener('click', async () => {
  const code = window.themeShare?.encodeThemeCode?.(settings);
  if (!code) { showToast('无法生成主题分享码'); return; }
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(code);
  } catch {}
  showToast('已复制主题分享码（不含本机软件路径），可直接发给好友一键导入');
});
const themeCodeDialog = document.querySelector('#themeCodeDialog');
const themeCodeInput = document.querySelector('#themeCodeInput');
document.querySelector('#importThemeCodeBtn')?.addEventListener('click', () => {
  if (!themeCodeDialog || !themeCodeInput) return;
  themeCodeInput.value = '';
  themeCodeDialog.showModal();
  themeCodeInput.focus();
});
document.querySelector('#themeCodeForm')?.addEventListener('submit', (event) => {
  if (event.submitter?.value === 'cancel') return;
  event.preventDefault();
  const res = window.themeShare?.decodeThemeCode?.(themeCodeInput?.value || '');
  if (!res?.ok) {
    showToast(res?.message || '主题分享码无效');
    return;
  }
  Object.assign(settings, res.patch);
  settings = normalizeSettings(settings);
  applyTheme();
  applyGlassSettings();
  applyDockPreferences({ forceLayout: true });
  syncPreferenceControls();
  document.body.classList.toggle('no-magnify', !settings.magnify);
  if (!isTopBarWindow && !isMirrorDock) void window.dockAPI?.setTopBar?.(Boolean(settings.topBar));
  renderDock();
  persistPreferences();
  themeCodeDialog?.close();
  showToast(`已成功导入主题分享码（同步 ${res.count} 项外观与动效）`);
});
function changeAccent(color) {
  settings.accentColor = normalizeSettings({ ...settings, accentColor: color }).accentColor;
  syncPreferenceControls(); applyDockPreferences(); persistPreferences();
}
document.querySelector('#accentColor').addEventListener('input', event => changeAccent(event.currentTarget.value));
document.querySelectorAll('[data-accent]').forEach(button => button.addEventListener('click', () => changeAccent(button.dataset.accent)));
document.querySelector('#wallpaperAccentBtn')?.addEventListener('click', async () => {
  const btn = document.querySelector('#wallpaperAccentBtn');
  if (!window.dockAPI?.extractWallpaperAccent) { showToast('当前环境不支持壁纸取色'); return; }
  if (btn) btn.disabled = true;
  try {
    const res = await window.dockAPI.extractWallpaperAccent();
    if (!res?.ok || !res.accent) {
      showToast(res?.message || '未能从当前壁纸提取到强调色');
      return;
    }
    changeAccent(res.accent);
    const paletteRow = document.querySelector('#wallpaperPaletteRow');
    if (paletteRow && Array.isArray(res.palette) && res.palette.length) {
      paletteRow.replaceChildren();
      const label = document.createElement('span');
      label.textContent = activeLocale() === 'en-US' ? 'Wallpaper:' : '壁纸推荐：';
      paletteRow.appendChild(label);
      for (const hex of res.palette.slice(0, 4)) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.style.setProperty('--swatch', hex);
        sw.title = hex;
        sw.setAttribute('aria-label', hex);
        sw.addEventListener('click', () => changeAccent(hex));
        paletteRow.appendChild(sw);
      }
      paletteRow.hidden = false;
    }
    showToast(activeLocale() === 'en-US' ? `Applied wallpaper accent ${res.accent}` : `已应用壁纸主题色 ${res.accent}`);
  } catch {
    showToast('壁纸取色失败');
  } finally {
    if (btn) btn.disabled = false;
  }
});
async function toggleSystemAndDockTheme() {
  const currentlyDark = document.documentElement.dataset.theme === 'dark';
  const nextDark = !currentlyDark;
  if (window.dockAPI?.setSystemTheme) {
    try { await window.dockAPI.setSystemTheme(nextDark); } catch {}
  }
  settings.theme = nextDark ? 'dark' : 'light';
  applyTheme();
  syncPreferenceControls();
  persistPreferences();
  const tbThemeBtn = document.querySelector('#tbThemeToggleBtn');
  if (tbThemeBtn) tbThemeBtn.textContent = nextDark ? '☾' : '☀';
  showToast(nextDark
    ? (activeLocale() === 'en-US' ? 'Switched Windows & Dock to Dark mode' : '已同步切换 Windows 与程序坞为深色模式')
    : (activeLocale() === 'en-US' ? 'Switched Windows & Dock to Light mode' : '已同步切换 Windows 与程序坞为浅色模式'));
}
document.querySelector('#toggleSystemThemeBtn')?.addEventListener('click', () => void toggleSystemAndDockTheme());
document.querySelector('#compactDockSize')?.addEventListener('click', () => {
  settings.iconSize = 44;
  settings.iconGap = 3;
  settings.dockWidth = 68;
  settings.magnifyScale = 142;
  settings.dockBottomGap = 4;
  syncPreferenceControls(); applyDockPreferences(); persistPreferences(); dockMotion.refresh();
  showToast('已切换为 14 寸小屏紧凑尺寸');
});
document.querySelector('#resetDockSize').addEventListener('click', () => {
  settings.iconSize = defaultSettings.iconSize;
  settings.iconGap = defaultSettings.iconGap;
  settings.dockWidth = defaultSettings.dockWidth;
  settings.magnifyScale = defaultSettings.magnifyScale;
  settings.dockBottomGap = defaultSettings.dockBottomGap;
  syncPreferenceControls(); applyDockPreferences(); persistPreferences(); dockMotion.refresh();
});
for (const id of ['launcherWidth', 'launcherHeight', 'launcherOpacity', 'launcherBlur', 'launcherIconScale', 'launcherGridCols', 'launcherGridRows']) {
  document.querySelector(`#${id}`)?.addEventListener('input', event => {
    settings[id] = Number(event.currentTarget.value);
    syncPreferenceControls();
    applyGlassSettings();
    applyDockPreferences();
    if (!isSettingsWindow && launcher.isOpen()) {
      if (id === 'launcherHeight') void launcher.syncSize?.();
      else if (id === 'launcherIconScale' || id === 'launcherGridCols' || id === 'launcherGridRows') launcher.render({ preserveScroll: true });
    }
    persistPreferences();
  });
}
document.querySelector('#launcherModeSelect')?.addEventListener('change', event => {
  settings.launcherMode = event.currentTarget.value === 'fullscreen' ? 'fullscreen' : 'panel';
  syncPreferenceControls();
  applyDockPreferences();
  if (!isSettingsWindow && launcher.isOpen()) void launcher.syncSize?.();
  persistPreferences();
});
document.querySelector('#launcherGridModeSelect')?.addEventListener('change', event => {
  settings.launcherGridMode = event.currentTarget.value === 'custom' ? 'custom' : 'auto';
  syncPreferenceControls();
  if (!isSettingsWindow && launcher.isOpen()) launcher.render({ preserveScroll: true });
  persistPreferences();
});
document.querySelector('#resetLauncherStyle')?.addEventListener('click', () => {
  settings.launcherWidth = defaultSettings.launcherWidth;
  settings.launcherHeight = defaultSettings.launcherHeight;
  settings.launcherOpacity = defaultSettings.launcherOpacity;
  settings.launcherBlur = defaultSettings.launcherBlur;
  settings.launcherMode = defaultSettings.launcherMode;
  settings.launcherGridMode = defaultSettings.launcherGridMode;
  settings.launcherGridCols = defaultSettings.launcherGridCols;
  settings.launcherGridRows = defaultSettings.launcherGridRows;
  settings.launcherIconScale = defaultSettings.launcherIconScale;
  syncPreferenceControls();
  applyGlassSettings();
  applyDockPreferences();
  if (!isSettingsWindow && launcher.isOpen()) void launcher.syncSize?.();
  persistPreferences();
});
document.querySelector('#addSeparator').addEventListener('click', () => {
  if (items.length >= 500) { showToast('最多可保存 500 个入口'); return; }
  if (!commitItems([...items, {id: `separator-${Date.now()}-${Math.random().toString(16).slice(2)}`, type: 'separator', name: '分隔线'}])) return;
  renderDock(); renderManageList();
});
document.querySelector('#addClockWidgetBtn')?.addEventListener('click', () => {
  if (items.some(i => i.target === 'ms-clock:' || i.dynamicKind === 'clock')) { showToast('程序坞里已有动态时钟图标'); return; }
  if (items.length >= 500) { showToast('最多可保存 500 个入口'); return; }
  if (!commitItems([...items, { id: `dynamic-clock`, name: '时钟', target: 'ms-clock:', dynamicKind: 'clock', color: 'blue', glyph: '🕒', pinned: true }])) return;
  renderDock(); renderManageList();
  showToast('已添加实时走针动态时钟图标');
});
document.querySelector('#addMediaDiscBtn')?.addEventListener('click', () => {
  if (items.some(i => i.target === 'lume:media-disc' || i.dynamicKind === 'media-disc')) { showToast('程序坞里已有迷你唱片图标'); return; }
  if (items.length >= 500) { showToast('最多可保存 500 个入口'); return; }
  if (!commitItems([...items, { id: `dynamic-media-disc`, name: '迷你唱片', target: 'lume:media-disc', dynamicKind: 'media-disc', color: 'rose', glyph: '♪', pinned: true }])) return;
  renderDock(); renderManageList();
  showToast('已添加迷你唱片图标（点击播放/暂停，滚轮调音量）');
});
document.querySelector('#addSystemActionSelect')?.addEventListener('change', event => {
  const actId = event.currentTarget.value;
  event.currentTarget.value = '';
  if (!actId) return;
  const catalog = window.dockIcons?.SYSTEM_ACTION_CATALOG || [];
  const spec = catalog.find(entry => entry.id === actId);
  if (!spec) return;
  if (hasPinnedTarget(spec.target)) { showToast(`程序坞里已有「${spec.name}」`); return; }
  if (items.length >= 500) { showToast('最多可保存 500 个入口'); return; }
  const nextItem = {
    id: `action-${spec.id}-${Date.now()}`,
    name: activeLocale() === 'en-US' ? spec.nameEn : spec.name,
    target: spec.target,
    color: 'blue',
    glyph: spec.name.slice(0, 1),
    pinned: true,
  };
  if (!commitItems([...items, nextItem])) return;
  renderDock(); renderManageList();
  showToast(`已将「${nextItem.name}」固定到程序坞`);
});
document.querySelector('#importIconPackBtn')?.addEventListener('click', async () => {
  if (!window.dockAPI?.importIconPack) { showToast('批量换图标包仅在桌面客户端可用'); return; }
  const flat = flattenPinnedApps(items).filter(it => it.target && !it.target.startsWith('lume-action:') && !it.target.startsWith('preview:'));
  if (!flat.length) { showToast('当前没有可替换图标的固定应用'); return; }
  const targets = flat.map(it => ({ id: it.id, name: it.name, target: it.target }));
  try {
    const res = await window.dockAPI.importIconPack(targets);
    if (!res || res.canceled) return;
    if (!res.ok) { showToast(res.message || '图标包导入失败'); return; }
    const byId = new Map(flat.map(it => [it.id, it]));
    let applied = 0;
    for (const m of (res.matched || [])) {
      const targetItem = byId.get(m.id);
      if (targetItem && m.iconDataUrl) {
        try {
          customIconStore.set(targetItem, m.iconDataUrl);
          applied++;
        } catch {}
      }
    }
    if (applied > 0) {
      renderDock();
      if (settingsPanel.classList.contains('is-open')) renderManageList();
      if (launcher.isOpen()) launcher.render({ preserveScroll: true });
      showToast(`已成功批量替换 ${applied} 个图标（共扫描 ${res.scanned || 0} 张图片）`);
    } else {
      showToast(`扫描了 ${res.scanned || 0} 张图片，未匹配到当前固定应用名（可按软件名或进程名命名 PNG）`);
    }
  } catch { showToast('批量导入图标包失败，请重试'); }
});
document.querySelector('#resetAllCustomIconsBtn')?.addEventListener('click', () => {
  const existing = customIconStore.export();
  if (!existing.length) { showToast('当前没有自定义或批量替换的图标'); return; }
  if (!window.confirm(`确认清除全部 ${existing.length} 个自定义图标并还原为系统默认图标吗？`)) return;
  try {
    customIconStore.clear();
    void window.dockAPI?.notifySharedState?.({ source: window.dockAPI?.getWindowLabel?.() || 'settings' });
    renderDock();
    if (settingsPanel.classList.contains('is-open')) renderManageList();
    if (launcher.isOpen()) launcher.render({ preserveScroll: true });
    showToast(`已清除 ${existing.length} 个自定义图标，恢复默认外观`);
  } catch {
    showToast('重置自定义图标失败');
  }
});
async function loadTaskbarStatus() {
  if (!taskbarModeSelect) return;
  if (!window.dockAPI?.taskbarStatus) {
    taskbarModeSelect.disabled = true;
    if (hideTaskbarHint) hideTaskbarHint.textContent = '仅在 Windows Tauri 精简版中支持系统任务栏联动';
    return;
  }
  try {
    const st = await window.dockAPI.taskbarStatus();
    taskbarModeSelect.disabled = !st?.supported;
    taskbarModeSelect.value = settings.taskbarMode || 'off';
    if (hideTaskbarHint && !st?.supported) {
      hideTaskbarHint.textContent = st?.message || '仅在 Windows 环境下支持系统任务栏联动';
    }
  } catch {
    taskbarModeSelect.disabled = false;
  }
}
async function applyTaskbarModePreference(desiredMode) {
  const prevMode = settings.taskbarMode || 'off';
  const nextMode = ['off', 'auto-hide', 'full-hide'].includes(desiredMode) ? desiredMode : 'off';
  settings.taskbarMode = nextMode;
  settings.hideTaskbar = nextMode !== 'off';
  if (taskbarModeSelect) taskbarModeSelect.value = nextMode;
  persistPreferences();
  if (nextMode !== 'off') dismissWelcomeTaskbarTip();
  const applyFn = window.dockAPI?.setTaskbarMode
    ? () => window.dockAPI.setTaskbarMode(nextMode)
    : (window.dockAPI?.setTaskbarAutoHide ? () => window.dockAPI.setTaskbarAutoHide(nextMode !== 'off') : null);
  if (!applyFn) return;
  if (taskbarModeSelect) taskbarModeSelect.disabled = true;
  try {
    const res = await applyFn();
    if (!res?.ok) {
      settings.taskbarMode = prevMode;
      settings.hideTaskbar = prevMode !== 'off';
      if (taskbarModeSelect) taskbarModeSelect.value = prevMode;
      persistPreferences();
      showToast(res?.message || '切换系统任务栏模式失败');
    } else if (res.supported) {
      const msg = nextMode === 'full-hide'
        ? '已彻底隐藏 Windows 任务栏（贴边不冲突，右键设置图标或退出软件可随时恢复）'
        : (nextMode === 'auto-hide' ? '已自动隐藏 Windows 任务栏（退出后将自动恢复）' : '已恢复显示 Windows 原生任务栏');
      showToast(msg);
    }
  } catch {
    settings.taskbarMode = prevMode;
    settings.hideTaskbar = prevMode !== 'off';
    if (taskbarModeSelect) taskbarModeSelect.value = prevMode;
    persistPreferences();
    showToast('切换系统任务栏模式失败');
  } finally {
    if (taskbarModeSelect) taskbarModeSelect.disabled = false;
  }
}
taskbarModeSelect?.addEventListener('change', () => void applyTaskbarModePreference(taskbarModeSelect.value));

for (const key of ['desktopOnly', 'dodgeWindow', 'runningIndicators', 'notificationBadges', 'showRunningApps', 'showRemovableDrives', 'windowFocusOnClick', 'hideOnFullscreen', 'showSystemMonitor', 'trashCollectedShortcuts']) {
  document.querySelector(`#${key}Toggle`)?.addEventListener('change', event => {
    settings[key] = event.currentTarget.checked; persistPreferences();
    if (key === 'desktopOnly') void window.dockAPI?.setDesktopOnly?.(settings[key]);
    if (key === 'hideOnFullscreen') void window.dockAPI?.setFullscreenHide?.(settings[key]);
    if (key === 'dodgeWindow') void window.dockAPI?.setDodgeWindow?.(settings[key]);
    if (key === 'showRunningApps' || key === 'notificationBadges') syncDynamicRunningSection();
    if (key === 'showRemovableDrives') void refreshRemovableDrives(true);
    if (key === 'showSystemMonitor') syncSystemMonitorTimer();
    syncRunningTimer();
  });
}
function refreshVisibleDockStyles() {
  if (isSettingsWindow || isTopBarWindow || !nativeVisible || powerPaused || document.hidden) return;
  syncSharedState();
  requestAnimationFrame(() => {
    if (!nativeVisible || powerPaused || document.hidden) return;
    applyTheme();
    applyGlassSettings();
    applyDockPreferences();
    dockMotion.setVisible(true);
    scheduleReportHitRects();
  });
}
function clearDockRowFocus() {
  if (isSettingsWindow || isTopBarWindow || !dockRow) return;
  if (document.activeElement && dockRow.contains(document.activeElement)) {
    document.activeElement.blur();
  }
}
function syncActivityState() {
  const active = isForegroundActive();
  if (active && !isSettingsWindow) {
    if (document.activeElement && dockRow?.contains(document.activeElement) && !document.activeElement.matches(':focus-visible')) {
      document.activeElement.blur();
    }
    refreshVisibleDockStyles();
  }
  dockMotion.setVisible(nativeVisible && !powerPaused);
  launcher.setPaused?.(powerPaused);
  syncRunningTimer();
  syncSystemInfoTimers();
  renderLyrics();
  if (!active) { clearDockRowFocus(); resetDropHint(); clearLaunchAnimations(); closeFolderStack({ restoreHeight: false }); closeGroupPopover({ restoreHeight: false }); }
  if (!powerPaused) { hydrateDockIcons(); hydrateManageIcons(); void refreshRecycleBinState(false); }
}
window.dockAPI?.onVisibilityChanged?.(visible => { nativeVisible = visible; syncActivityState(); });
window.dockAPI?.onResized?.(() => {
  if (isSettingsWindow || isTopBarWindow) return;
  dockMotion.reset();
  dockMotion.refresh();
  scheduleReportHitRects();
  requestAnimationFrame(() => { dockMotion.refresh(); scheduleReportHitRects(); });
});
window.addEventListener('blur', () => {
  if (isSettingsWindow || isTopBarWindow) return;
  clearDockRowFocus();
  dockMotion.reset();
});
window.dockAPI?.onPowerStateChanged?.(paused => {
  if (powerPaused === paused) return;
  powerPaused = paused;
  if (powerPaused) iconRequestGeneration++;
  syncActivityState();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !isSettingsWindow) refreshVisibleDockStyles();
  syncRunningTimer();
});
new MutationObserver(syncRunningTimer).observe(document.querySelector('#launcherPanel'), {attributes: true, attributeFilter: ['hidden']});
window.addEventListener('resize', () => {
  if (!isSettingsWindow && !isTopBarWindow) dockMotion.refresh();
  scheduleReportHitRects();
});
dockRow.addEventListener('scroll', () => scheduleReportHitRects(), { passive: true });
window.addEventListener('beforeunload', () => { clearInterval(runningTimer); clearInterval(windowsTimer); clearInterval(recycleBinTimer); clearInterval(sysMonitorTimer); clearTimeout(runningLaunchTimer); clearTimeout(windowsDirtyTimer); });
applyDockPreferences({ forceLayout: true }); syncPreferenceControls(); syncRunningTimer();
if (!isSettingsWindow && !isTopBarWindow && !isMirrorDock) {
  void window.dockAPI?.setDesktopOnly?.(settings.desktopOnly !== false);
  void window.dockAPI?.setFullscreenHide?.(settings.hideOnFullscreen);
  void window.dockAPI?.setDodgeWindow?.(Boolean(settings.dodgeWindow));
  void window.dockAPI?.setTopBar?.(Boolean(settings.topBar));
  if (window.dockAPI?.setTaskbarMode) void window.dockAPI.setTaskbarMode(settings.taskbarMode || 'off');
  else void window.dockAPI?.setTaskbarAutoHide?.(Boolean(settings.hideTaskbar));
  void window.dockAPI?.setDisplayMode?.(settings.displayMode);
  if (typeof window.dockAPI?.queryRecycleBin === 'function') {
    void refreshRecycleBinState(true);
    recycleBinTimer = setInterval(() => { if (isForegroundActive()) void refreshRecycleBinState(false); }, 15000);
  }
  if (settings.mediaBar) void window.dockAPI?.setMediaEnabled?.(true);
  if (settings.launcherShortcut !== defaultSettings.launcherShortcut) {
    void window.dockAPI?.setLauncherShortcut?.(settings.launcherShortcut);
  }
  if (settings.bossKey) {
    void window.dockAPI?.setBossKey?.(settings.bossKey);
  }
  if (settings.clipboardHistory) {
    void window.dockAPI?.setClipboardHistory?.(true);
  }
  if (settings.slotShortcutMode !== 'off') {
    void window.dockAPI?.setSlotShortcutMode?.(settings.slotShortcutMode);
  }
} else if (isMirrorDock && typeof window.dockAPI?.queryRecycleBin === 'function') {
  void refreshRecycleBinState(true);
  recycleBinTimer = setInterval(() => { if (isForegroundActive()) void refreshRecycleBinState(false); }, 15000);
}

// Both windows load the same local document and share its Storage partition.
// On Windows WebView2, hidden (auto-hidden) windows may defer DOM storage events,
// so Tauri also broadcasts explicit `dock:state-sync` IPC events as a guaranteed path.
let sharedStateTimer;
let pendingSyncHint = null;
function scheduleSharedStateSync(hint = null) {
  if (hint && typeof hint.settingsJson === 'string' && hint.settingsJson) {
    pendingSyncHint = hint;
  }
  clearTimeout(sharedStateTimer);
  sharedStateTimer = setTimeout(() => {
    const nextHint = pendingSyncHint;
    pendingSyncHint = null;
    syncSharedState(nextHint);
  }, 0);
}
window.addEventListener('storage', event => {
  if (event.key === WEATHER_CACHE_KEY) { paintWeatherUI(readCachedWeather()); return; }
  if (event.key !== null && !savedState.has(event.key) && event.key !== window.customIcons.STORAGE_KEY) return;
  scheduleSharedStateSync();
});
const myWindowLabel = window.dockAPI?.getWindowLabel?.() || '';
window.dockAPI?.onSharedStateSync?.((payload) => {
  if (payload?.source && myWindowLabel && payload.source === myWindowLabel) return;
  scheduleSharedStateSync(payload || null);
});
function syncSharedState(hint = null) {
  const iconsChanged = customIconStore.sync();
  const previous = settings;
  let hintedSettings = null;
  if (hint && typeof hint.settingsJson === 'string' && hint.settingsJson) {
    try { hintedSettings = JSON.parse(hint.settingsJson); } catch { hintedSettings = null; }
  }
  const incoming = normalizeSettings(hintedSettings || readJSON(SETTINGS_KEY, defaultSettings));
  const dirty = Object.fromEntries(Object.keys(settings).filter(key => settings[key] !== savedSettings[key]).map(key => [key, settings[key]]));
  savedSettings = { ...incoming };
  savedState.set(SETTINGS_KEY, JSON.stringify(incoming));
  settings = { ...incoming, ...dirty };
  const incomingItems = normalizeItems(readJSON(STORAGE_KEY, defaults), defaults, true);
  const itemsJSON = JSON.stringify(incomingItems);
  const itemsChanged = itemsJSON !== savedState.get(STORAGE_KEY);
  if (itemsChanged) { items = incomingItems; savedState.set(STORAGE_KEY, itemsJSON); }
  const incomingDismissed = readJSON(DISMISSED_KEY, []);
  dismissedTargets = new Set(Array.isArray(incomingDismissed) ? incomingDismissed.map(safeTarget).filter(Boolean).slice(0, 500) : []);
  savedState.set(DISMISSED_KEY, JSON.stringify([...dismissedTargets]));
  const incomingRecent = normalizeRecent(readJSON(RECENT_KEY, []));
  const recentJSON = JSON.stringify(incomingRecent);
  const recentChanged = recentJSON !== savedState.get(RECENT_KEY);
  if (recentChanged) recentItems = incomingRecent;
  savedState.set(RECENT_KEY, recentJSON);
  const incomingLibrary = normalizeItems(readJSON(LIBRARY_KEY, []), [], false, 2000);
  const libraryJSON = JSON.stringify(incomingLibrary);
  const libraryChanged = libraryJSON !== savedState.get(LIBRARY_KEY);
  if (libraryChanged) libraryItems = incomingLibrary;
  savedState.set(LIBRARY_KEY, libraryJSON);
  const incomingProfiles = normalizeProfiles(readJSON(PROFILES_KEY, null), items);
  const profilesJSON = JSON.stringify(incomingProfiles);
  const profilesChanged = profilesJSON !== savedState.get(PROFILES_KEY);
  if (profilesChanged) profileState = incomingProfiles;
  savedState.set(PROFILES_KEY, profilesJSON);
  syncPreferenceControls(); applyDockPreferences(); applyGlassSettings(); applyTheme();
  if (!isSettingsWindow && previous.clickEffect !== settings.clickEffect && settings.clickEffect !== 'off') {
    const sample = dockRow?.querySelector('.dock-item');
    if (sample) pulseDockArticle(sample);
  }
  if (previous.language !== settings.language) applyLanguage();
  if (profilesChanged || itemsChanged) renderProfileBar();
  themeSelect.value = settings.theme;
  for (const [id, outputId, unit] of glassControls) {
    document.getElementById(id).value = settings[id];
    document.getElementById(outputId).textContent = `${settings[id]}${unit}`;
  }
  for (const key of ['autoHide', 'launch', 'magnify', 'systemInfo']) document.getElementById(`${key}Toggle`).checked = settings[key];
  recycleBinToggle.checked = settings.showRecycleBin;
  lyricsToggle.checked = settings.lyricsBar; lyricsConfig.hidden = !settings.lyricsBar;
  document.body.classList.toggle('no-magnify', !settings.magnify);
  dockShell.classList.toggle('system-info-disabled', !settings.systemInfo);
  if (itemsChanged || iconsChanged || previous.showRecycleBin !== settings.showRecycleBin) {
    if (itemsChanged && groupPopoverState && !items.some(i => i.type === 'group' && i.id === groupPopoverState.groupId)) {
      closeGroupPopover();
    }
    if (itemsChanged && folderStackState && !items.some(i => i.id === folderStackState.itemId)) {
      closeFolderStack();
    }
    renderDock();
    if (groupPopoverState) renderGroupPopover();
    if (settingsPanel.classList.contains('is-open')) renderManageList();
  }
  if (folderStackState && previous.folderStackView !== settings.folderStackView) applyFolderStackView();
  if (launcher.isOpen()) {
    const modeChanged = previous.launcherMode !== settings.launcherMode;
    const gridChanged = previous.launcherGridMode !== settings.launcherGridMode
      || previous.launcherGridCols !== settings.launcherGridCols
      || previous.launcherGridRows !== settings.launcherGridRows
      || previous.launcherIconScale !== settings.launcherIconScale;
    if (previous.launcherHeight !== settings.launcherHeight || modeChanged) void launcher.syncSize?.();
    if (itemsChanged || libraryChanged || recentChanged || iconsChanged || modeChanged || gridChanged) launcher.render({ preserveScroll: true });
  }
  if (iconsChanged) iconEditor.refresh();
  if (itemsChanged || previous.runningIndicators !== settings.runningIndicators || previous.notificationBadges !== settings.notificationBadges || previous.showRunningApps !== settings.showRunningApps || previous.showRemovableDrives !== settings.showRemovableDrives || previous.windowFocusOnClick !== settings.windowFocusOnClick) {
    syncDynamicRunningSection();
    if (previous.showRemovableDrives !== settings.showRemovableDrives) void refreshRemovableDrives(true);
    syncRunningTimer();
  }
  if (previous.systemInfo !== settings.systemInfo || previous.showSystemMonitor !== settings.showSystemMonitor) syncSystemInfoTimers();
  if (previous.showWeather !== settings.showWeather || previous.weatherCity !== settings.weatherCity || previous.weatherUnit !== settings.weatherUnit) {
    paintWeatherUI(readCachedWeather());
    syncWeatherTimer();
  }
  if (Object.keys(settings).some(key => key.startsWith('lyrics') && settings[key] !== previous[key])) renderLyrics({ reset: true });
  if (!isSettingsWindow && !isTopBarWindow && !isMirrorDock) {
    if (previous.desktopOnly !== settings.desktopOnly) void window.dockAPI?.setDesktopOnly?.(settings.desktopOnly !== false);
    if (previous.hideOnFullscreen !== settings.hideOnFullscreen) void window.dockAPI?.setFullscreenHide?.(settings.hideOnFullscreen);
    if (previous.dodgeWindow !== settings.dodgeWindow) void window.dockAPI?.setDodgeWindow?.(settings.dodgeWindow);
    if (previous.topBar !== settings.topBar) void window.dockAPI?.setTopBar?.(Boolean(settings.topBar));
    if (previous.taskbarMode !== settings.taskbarMode) {
      if (window.dockAPI?.setTaskbarMode) void window.dockAPI.setTaskbarMode(settings.taskbarMode || 'off');
      else void window.dockAPI?.setTaskbarAutoHide?.(settings.taskbarMode !== 'off');
    }
    if (previous.autoHide !== settings.autoHide) void window.dockAPI?.setAutoHide?.(settings.autoHide);
    if (previous.displayMode !== settings.displayMode) void window.dockAPI?.setDisplayMode?.(settings.displayMode);
    if (previous.mediaBar !== settings.mediaBar) { renderMediaBar(); void window.dockAPI?.setMediaEnabled?.(settings.mediaBar); }
    if (previous.launcherShortcut !== settings.launcherShortcut) void window.dockAPI?.setLauncherShortcut?.(settings.launcherShortcut);
    if (previous.slotShortcutMode !== settings.slotShortcutMode) void window.dockAPI?.setSlotShortcutMode?.(settings.slotShortcutMode);
    if (previous.launch !== settings.launch) void window.dockAPI?.setLoginItem?.(settings.launch);
  } else if (isMirrorDock && previous.mediaBar !== settings.mediaBar) {
    renderMediaBar();
  }
  if (previous.dynamicIcons !== settings.dynamicIcons) {
    window.lumeDynamicIconsEnabled = settings.dynamicIcons !== false;
    renderDock();
  }
  if (previous.iconSize !== settings.iconSize || previous.iconGap !== settings.iconGap || previous.magnify !== settings.magnify || previous.hoverEffect !== settings.hoverEffect || previous.magnifyScale !== settings.magnifyScale || previous.dockPosition !== settings.dockPosition) {
    dockMotion.reset();
    dockMotion.refresh();
    if (previous.dockPosition !== settings.dockPosition && !isSettingsWindow && !isTopBarWindow) {
      requestAnimationFrame(() => { dockMotion.refresh(); scheduleReportHitRects(); });
      setTimeout(() => { dockMotion.refresh(); scheduleReportHitRects(); }, 140);
    }
  }
  statusCopy.textContent = `已固定 ${items.filter(item => item.type !== 'separator').length} 个应用`;
}
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (document.querySelector('dialog[open]')) return;
  if (hasOpenStatusFlyout()) {
    event.preventDefault();
    closeAllStatusFlyouts();
    return;
  }
  if (groupPopover && !groupPopover.hidden) {
    event.preventDefault();
    closeGroupPopover();
    return;
  }
  if (folderStackPanel && !folderStackPanel.hidden) {
    event.preventDefault();
    closeFolderStack();
    return;
  }
  if (isSettingsWindow) closeSettings();
});

// === Dynamic live icons (Clock / Calendar / Spinning Media Disc) ===
function refreshDynamicIconsInDock() {
  if (isSettingsWindow || isTopBarWindow || !dockRow) return;
  const enabled = settings.dynamicIcons !== false;
  const now = new Date();
  const dark = document.documentElement.dataset.theme !== 'light';
  const lang = activeLocale();
  const accent = settings.accentColor || '#0A84FF';
  const playing = Boolean(window.lumeMediaPlaying);
  for (const article of dockRow.querySelectorAll('.dock-item[data-id]')) {
    const item = items.find(i => i.id === article.dataset.id);
    if (!item || window.customIconStore?.get(item)) continue;
    const dk = window.dockIcons?.dynamicKindFor?.(item);
    if (!dk) continue;
    const img = article.querySelector('.dock-icon img');
    if (!img) continue;
    if (dk === 'clock' && enabled) {
      img.src = window.dockIcons.dynamicClockDataUrl(now, dark);
    } else if (dk === 'calendar' && enabled) {
      const dateKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${lang}`;
      if (dateKey !== refreshDynamicIconsInDock._dateKey || !img.src.startsWith('data:image/svg+xml')) {
        img.src = window.dockIcons.dynamicCalendarDataUrl(now, lang);
        refreshDynamicIconsInDock._dateKey = dateKey;
      }
    } else if (dk === 'media-disc') {
      article.classList.toggle('is-media-spinning', enabled && playing);
      if (enabled) img.src = window.dockIcons.dynamicMediaDiscDataUrl(playing, accent);
    }
  }
}
if (!isSettingsWindow && !isTopBarWindow) {
  setInterval(() => {
    if (!isForegroundActive() || settings.dynamicIcons === false) return;
    const hasClock = items.some(i => window.dockIcons?.dynamicKindFor?.(i) === 'clock');
    const now = new Date();
    const dateKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${activeLocale()}`;
    if (hasClock || dateKey !== refreshDynamicIconsInDock._dateKey) refreshDynamicIconsInDock();
  }, 1000);
}

// === Dock wheel & precision touchpad two-finger horizontal swipe switch Virtual Desktops ===
let lastDesktopWheelAt = 0;
let desktopWheelAccum = 0;
let desktopWheelLastEventAt = 0;
function handleDesktopWheel(event) {
  if (!settings.wheelSwitchDesktop || !window.dockAPI?.switchVirtualDesktop) return;
  if (event.target.closest('.dock-item, .sound-chip, .media-chip, .topbar-media, .tray-proxy-popover')) return;
  if (dockRow?.classList.contains('is-scrollable') && event.target.closest('#dockRow')) return;
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
  const delta = horizontal ? event.deltaX : event.deltaY;
  if (Math.abs(delta) < 3) return;
  event.preventDefault();
  const now = performance.now();
  if (now - lastDesktopWheelAt < 420) {
    desktopWheelAccum = 0;
    return;
  }
  if (now - desktopWheelLastEventAt > 240) desktopWheelAccum = 0;
  desktopWheelLastEventAt = now;
  // Precision touchpad emits many small deltaX steps; accumulate momentum and fire once cleanly.
  if (horizontal && Math.abs(delta) < 60) {
    desktopWheelAccum += delta;
    if (Math.abs(desktopWheelAccum) < 65) return;
    const dir = desktopWheelAccum > 0 ? 1 : -1;
    desktopWheelAccum = 0;
    lastDesktopWheelAt = now;
    void window.dockAPI.switchVirtualDesktop(dir);
    return;
  }
  if (Math.abs(delta) < 10) return;
  desktopWheelAccum = 0;
  lastDesktopWheelAt = now;
  void window.dockAPI.switchVirtualDesktop(delta > 0 ? 1 : -1);
}
if (!isSettingsWindow) {
  dockShell?.addEventListener('wheel', handleDesktopWheel, { passive: false });
}

// === Zero-injection System Tray Proxy + macOS Wi-Fi & Liquid Glass Control Center Flyouts ===
const trayProxyPopover = document.querySelector('#trayProxyPopover');
const trayProxyList = document.querySelector('#trayProxyList');
const trayProxyEmpty = document.querySelector('#trayProxyEmpty');
const wifiPopover = document.querySelector('#wifiPopover');
const calendarPopover = document.querySelector('#calendarPopover');
const volumePopover = document.querySelector('#volumePopover');
const perfPopover = document.querySelector('#perfPopover');
const focusHubPopover = document.querySelector('#focusHubPopover');
const eyedropperPopover = document.querySelector('#eyedropperPopover');
const weatherPopover = document.querySelector('#weatherPopover');
let trayProxyLoading = false;
let inlineTrayLastSig = '';
let calViewYear = new Date().getFullYear();
let calViewMonth = new Date().getMonth();
let currentVolumeState = { supported: false, percent: 50, muted: false };
let latestWifiState = { supported: false, radioOn: false, connectedSsid: null, signal: 0, networks: [] };
let latestRadioState = { supported: false, wifiAvailable: false, wifiOn: null, bluetoothAvailable: false, bluetoothOn: null };
let wifiPendingPasswordSsid = '';
let perfFlyoutTimer = null;
let flyoutOpenedAt = 0;

function allStatusFlyouts() {
  return [trayProxyPopover, wifiPopover, calendarPopover, volumePopover, perfPopover, focusHubPopover, eyedropperPopover, weatherPopover];
}

function hasOpenStatusFlyout() {
  return allStatusFlyouts().some(el => el && !el.hidden);
}

function syncTopBarActiveButtons() {
  document.querySelector('#tbTrayProxyBtn')?.classList.toggle('is-open', Boolean(trayProxyPopover && !trayProxyPopover.hidden));
  document.querySelector('#tbWifiBtn')?.classList.toggle('is-open', Boolean(wifiPopover && !wifiPopover.hidden));
  document.querySelector('#tbControlCenterBtn')?.classList.toggle('is-open', Boolean(volumePopover && !volumePopover.hidden));
  document.querySelector('#tbClockBtn')?.classList.toggle('is-open', Boolean(calendarPopover && !calendarPopover.hidden));
}

function closeAllStatusFlyouts({ restoreWindow = true } = {}) {
  const wasOpen = hasOpenStatusFlyout();
  stopEyedropperPolling();
  for (const el of allStatusFlyouts()) {
    if (el) el.hidden = true;
  }
  const passForm = document.querySelector('#wifiPassForm');
  if (passForm) passForm.hidden = true;
  wifiPendingPasswordSsid = '';
  clearInterval(perfFlyoutTimer);
  perfFlyoutTimer = null;
  syncTopBarActiveButtons();
  if (!wasOpen || !restoreWindow) return;
  if (isTopBarWindow) {
    void window.dockAPI?.setTopBarHeight?.(32);
  } else if (!launcher.isOpen() && !settingsPanel.classList.contains('is-open')) {
    void window.dockAPI?.setPopoverOpen?.(false);
    scheduleReportHitRects();
  }
}

async function openStatusFlyout(targetEl, topBarHeightPx) {
  if (!targetEl) return false;
  if (!targetEl.hidden) {
    closeAllStatusFlyouts();
    return false;
  }
  closeAllStatusFlyouts({ restoreWindow: false });
  flyoutOpenedAt = Date.now();
  if (isTopBarWindow) {
    await window.dockAPI?.setTopBarHeight?.(topBarHeightPx);
  } else {
    closeFolderStack({ restoreHeight: false });
    closeGroupPopover({ restoreHeight: false });
    await window.dockAPI?.setPopoverOpen?.(true);
  }
  targetEl.hidden = false;
  syncTopBarActiveButtons();
  scheduleReportHitRects();
  return true;
}

if (isTopBarWindow) {
  window.addEventListener('blur', () => {
    if (hasOpenStatusFlyout() && Date.now() - flyoutOpenedAt > 220) {
      closeAllStatusFlyouts();
    }
  });
}

function resolveLocalTrayIcon(entry) {
  if (entry?.icon && typeof entry.icon === 'string' && entry.icon.startsWith('data:image/')) {
    return entry.icon;
  }
  const clean = String(entry?.name || '').trim().toLowerCase();
  if (!clean) return '';
  const base = clean.split(/\s[-—·|]\s|\s*\(|\s*（|[:：]/)[0].trim();
  const pool = [...flattenPinnedApps(items), ...(Array.isArray(libraryItems) ? libraryItems : [])];
  for (const app of pool) {
    const an = String(app?.name || '').trim().toLowerCase();
    if (!an) continue;
    if (an === clean || an === base || (base.length >= 2 && (an.includes(base) || base.includes(an)))) {
      const custom = window.customIconStore?.get?.(app);
      if (custom) return custom;
      if (app.icon && typeof app.icon === 'string' && app.icon.startsWith('data:image/')) return app.icon;
    }
  }
  return '';
}

function renderTopBarTrayStrip(list) {
  const strip = document.querySelector('#tbTrayStrip');
  if (!strip) return;
  const visible = Array.isArray(list) ? list.slice(0, 10) : [];
  const sig = visible.map(e => `${e.name}|${e.unread || 0}|${e.icon ? e.icon.length : 0}`).join('§');
  if (sig === inlineTrayLastSig) return;
  inlineTrayLastSig = sig;
  strip.replaceChildren();
  for (const entry of visible) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'topbar-tray-item';
    btn.title = `${entry.name}（左键唤起 · 右键菜单）`;
    const iconSrc = resolveLocalTrayIcon(entry);
    if (iconSrc) {
      const img = document.createElement('img');
      img.className = 'topbar-tray-icon';
      img.src = iconSrc;
      img.alt = '';
      btn.appendChild(img);
    } else {
      const glyph = document.createElement('span');
      glyph.className = 'topbar-tray-glyph';
      glyph.textContent = (entry.name || '?').slice(0, 1).toUpperCase();
      btn.appendChild(glyph);
    }
    if (Number(entry.unread) > 0) {
      const num = document.createElement('span');
      num.className = 'topbar-tray-unread';
      num.textContent = String(entry.unread);
      btn.appendChild(num);
    }
    btn.addEventListener('click', () => {
      closeAllStatusFlyouts();
      void window.dockAPI?.activateSystemTrayIcon?.(entry.name, false);
    });
    btn.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      closeAllStatusFlyouts();
      void window.dockAPI?.activateSystemTrayIcon?.(entry.name, true);
    });
    strip.appendChild(btn);
  }
}

async function refreshTopBarTrayStrip() {
  if (!isTopBarWindow || !window.dockAPI?.listSystemTrayIcons) return;
  try {
    const res = await window.dockAPI.listSystemTrayIcons();
    renderTopBarTrayStrip(Array.isArray(res?.items) ? res.items : []);
  } catch {}
}

async function refreshTrayProxyList() {
  if (!trayProxyList || trayProxyLoading) return;
  trayProxyLoading = true;
  try {
    const res = await window.dockAPI?.listSystemTrayIcons?.();
    const list = Array.isArray(res?.items) ? res.items : [];
    if (isTopBarWindow) renderTopBarTrayStrip(list);
    trayProxyList.replaceChildren();
    if (!list.length) {
      if (trayProxyEmpty) trayProxyEmpty.hidden = false;
      return;
    }
    if (trayProxyEmpty) trayProxyEmpty.hidden = true;
    for (const entry of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tray-proxy-item';
      btn.title = `${entry.name}（左键唤起 · 右键呼出原软件菜单）`;
      const iconSrc = resolveLocalTrayIcon(entry);
      if (iconSrc) {
        const img = document.createElement('img');
        img.className = 'tray-proxy-img';
        img.src = iconSrc;
        img.alt = '';
        btn.appendChild(img);
      } else {
        const badge = document.createElement('span');
        badge.className = 'tray-proxy-badge';
        badge.textContent = (entry.name || '?').slice(0, 1).toUpperCase();
        btn.appendChild(badge);
      }
      const label = document.createElement('span');
      label.className = 'tray-proxy-name';
      label.textContent = Number(entry.unread) > 0 ? `${entry.name} (${entry.unread})` : entry.name;
      btn.appendChild(label);
      btn.addEventListener('click', async () => {
        closeAllStatusFlyouts();
        await window.dockAPI?.activateSystemTrayIcon?.(entry.name, false);
      });
      btn.addEventListener('contextmenu', async (ev) => {
        ev.preventDefault();
        closeAllStatusFlyouts();
        await window.dockAPI?.activateSystemTrayIcon?.(entry.name, true);
      });
      trayProxyList.appendChild(btn);
    }
  } catch {
    if (trayProxyEmpty) trayProxyEmpty.hidden = false;
  } finally {
    trayProxyLoading = false;
  }
}

async function openTrayProxyPopover() {
  if (!(await openStatusFlyout(trayProxyPopover, 332))) return;
  await refreshTrayProxyList();
}

function wifiSignalBars(signal) {
  const s = Number(signal) || 0;
  if (s >= 65) return '3';
  if (s >= 35) return '2';
  return '1';
}

function paintWifiAndRadioUI() {
  const isEn = activeLocale() === 'en-US';
  const wifiOn = latestWifiState.supported
    ? Boolean(latestWifiState.radioOn)
    : (latestRadioState.wifiOn === true);
  const ssid = latestWifiState.connectedSsid || '';
  const sig = Number(latestWifiState.signal) || 0;

  const tbWifi = document.querySelector('#tbWifiBtn');
  if (tbWifi) {
    tbWifi.dataset.wifiState = !wifiOn ? 'off' : (ssid ? 'on' : 'disconnected');
    tbWifi.dataset.wifiBars = wifiSignalBars(sig);
    tbWifi.title = !wifiOn
      ? (isEn ? 'Wi-Fi: Off (Click to manage)' : 'Wi-Fi：已关闭（点击控制）')
      : ssid
        ? `Wi-Fi: ${ssid} (${sig}%)`
        : (isEn ? 'Wi-Fi: Not Connected' : 'Wi-Fi：未连接（点击选择网络）');
  }
  const dockWifi = document.querySelector('#wifiStatus');
  if (dockWifi) {
    dockWifi.textContent = ssid ? `📶 ${ssid}` : (wifiOn ? 'Wi-Fi' : (isEn ? 'Wi-Fi Off' : 'Wi-Fi 已关'));
  }

  const ccWifiToggle = document.querySelector('#ccWifiToggleBtn');
  const ccWifiSub = document.querySelector('#ccWifiSub');
  if (ccWifiToggle) {
    ccWifiToggle.setAttribute('aria-pressed', String(wifiOn));
    ccWifiToggle.classList.toggle('is-active', wifiOn);
  }
  if (ccWifiSub) {
    ccWifiSub.textContent = !wifiOn
      ? (isEn ? 'Off' : '已关闭')
      : ssid || (isEn ? 'Not Connected' : '未连接');
  }

  const btAvail = Boolean(latestRadioState.bluetoothAvailable);
  const btOn = latestRadioState.bluetoothOn === true;
  const ccBtToggle = document.querySelector('#ccBtToggleBtn');
  const ccBtSub = document.querySelector('#ccBtSub');
  if (ccBtToggle) {
    ccBtToggle.setAttribute('aria-pressed', String(btOn));
    ccBtToggle.classList.toggle('is-active', btOn);
  }
  if (ccBtSub) {
    ccBtSub.textContent = !btAvail
      ? (isEn ? 'Unavailable' : '未检测到')
      : btOn
        ? (isEn ? 'On' : '打开')
        : (isEn ? 'Off' : '关闭');
  }

  const sw = document.querySelector('#wifiRadioSwitch');
  if (sw) sw.setAttribute('aria-checked', String(wifiOn));
}

function renderWifiFlyout() {
  const isEn = activeLocale() === 'en-US';
  const connCard = document.querySelector('#wifiConnectedCard');
  const connSsid = document.querySelector('#wifiConnectedSsid');
  const connMeta = document.querySelector('#wifiConnectedMeta');
  const listEl = document.querySelector('#wifiNetworkList');
  const headingEl = document.querySelector('#wifiListHeading');
  const emptyEl = document.querySelector('#wifiEmptyNote');
  if (!listEl) return;

  paintWifiAndRadioUI();
  const wifiOn = Boolean(latestWifiState.radioOn);
  const ssid = latestWifiState.connectedSsid || '';
  if (connCard) connCard.hidden = !(wifiOn && ssid);
  if (connSsid) connSsid.textContent = ssid || '--';
  if (connMeta) connMeta.textContent = isEn ? `Connected · ${latestWifiState.signal || 0}%` : `已连接 · 信号 ${latestWifiState.signal || 0}%`;

  const nets = Array.isArray(latestWifiState.networks) ? latestWifiState.networks : [];
  const otherNets = nets.filter(n => !n.connected);
  listEl.replaceChildren();
  if (!wifiOn) {
    if (headingEl) headingEl.hidden = true;
    if (emptyEl) {
      emptyEl.hidden = false;
      emptyEl.textContent = isEn ? 'Wi-Fi is turned off. Flip the switch above to enable it.' : 'Wi-Fi 已关闭，拨动上方开关即可重新开启';
    }
    return;
  }
  if (!otherNets.length && !ssid) {
    if (headingEl) headingEl.hidden = true;
    if (emptyEl) {
      emptyEl.hidden = false;
      emptyEl.textContent = latestWifiState.error || (isEn ? 'No Wi-Fi networks found nearby.' : '暂未扫描到附近的 Wi-Fi 网络');
    }
    return;
  }
  if (headingEl) headingEl.hidden = otherNets.length === 0;
  if (emptyEl) emptyEl.hidden = true;

  for (const net of otherNets) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `wifi-net-row${net.connected ? ' is-connected' : ''}`;
    row.setAttribute('role', 'listitem');
    const badge = document.createElement('span');
    badge.className = 'wifi-net-badge';
    badge.innerHTML = '<svg viewBox="0 0 20 16" width="13" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2.2 5.8a11.5 11.5 0 0 1 15.6 0"/><path d="M5.1 8.8a7.4 7.4 0 0 1 9.8 0"/><path d="M8.1 11.7a3.2 3.2 0 0 1 3.8 0"/><circle cx="10" cy="14" r="1.2" fill="currentColor" stroke="none"/></svg>';
    const nameEl = document.createElement('span');
    nameEl.className = 'wifi-net-name';
    nameEl.textContent = net.ssid;
    const tags = document.createElement('span');
    tags.className = 'wifi-net-tags';
    const pieces = [];
    if (net.hasProfile) pieces.push(isEn ? 'Saved' : '已保存');
    if (net.secured) pieces.push('🔒');
    pieces.push(`${net.signal}%`);
    tags.textContent = pieces.join(' · ');
    row.append(badge, nameEl, tags);
    row.addEventListener('click', () => void handleConnectWifiNetwork(net));
    listEl.appendChild(row);
  }
}

async function refreshWifiAndRadioState(triggerScan = false) {
  try {
    const [wifi, radio] = await Promise.all([
      window.dockAPI?.getWifiState?.(triggerScan).catch(() => null),
      window.dockAPI?.getRadioStates?.().catch(() => null),
    ]);
    if (wifi) latestWifiState = wifi;
    if (radio) latestRadioState = radio;
    paintWifiAndRadioUI();
    if (wifiPopover && !wifiPopover.hidden) renderWifiFlyout();
  } catch {}
}

async function openWifiFlyout() {
  if (!(await openStatusFlyout(wifiPopover, 456))) return;
  renderWifiFlyout();
  await refreshWifiAndRadioState(true);
}

async function handleConnectWifiNetwork(net) {
  if (!net?.ssid || !window.dockAPI?.connectWifi) return;
  const passForm = document.querySelector('#wifiPassForm');
  const passInput = document.querySelector('#wifiPassInput');
  const passTarget = document.querySelector('#wifiPassTarget');
  if (passForm) passForm.hidden = true;
  const res = await window.dockAPI.connectWifi(net.ssid, null).catch(() => null);
  if (res?.ok) {
    showToast(res.message || `正在连接 ${net.ssid}…`);
    setTimeout(() => void refreshWifiAndRadioState(false), 1600);
    setTimeout(() => void refreshWifiAndRadioState(false), 3600);
    return;
  }
  if (res?.message === 'NEED_PASSWORD' && passForm && passInput) {
    wifiPendingPasswordSsid = net.ssid;
    if (passTarget) passTarget.textContent = `连接到 “${net.ssid}”`;
    passInput.value = '';
    passForm.hidden = false;
    passInput.focus();
    return;
  }
  if (res?.message) showToast(res.message);
}

async function toggleRadioFromUI(kind) {
  if (!window.dockAPI?.setRadioState) {
    void window.dockAPI?.openTarget?.(kind === 'bluetooth' ? 'ms-settings:bluetooth' : 'ms-settings:network-wifi');
    return;
  }
  const currentOn = kind === 'bluetooth'
    ? latestRadioState.bluetoothOn === true
    : (latestWifiState.supported ? Boolean(latestWifiState.radioOn) : latestRadioState.wifiOn === true);
  const res = await window.dockAPI.setRadioState(kind, !currentOn).catch(() => null);
  if (!res?.ok && res?.message) showToast(res.message);
  setTimeout(() => void refreshWifiAndRadioState(false), 450);
  setTimeout(() => void refreshWifiAndRadioState(false), 1600);
}

function renderCalendarFlyout() {
  const grid = document.querySelector('#calGrid');
  const monthLabel = document.querySelector('#calMonthLabel');
  const lunarSummary = document.querySelector('#calLunarSummary');
  if (!grid || !window.lumeCalendar) return;
  const today = new Date();
  const isEn = activeLocale() === 'en-US';
  if (monthLabel) {
    monthLabel.textContent = isEn
      ? new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long' }).format(new Date(calViewYear, calViewMonth, 1))
      : `${calViewYear}年${calViewMonth + 1}月`;
  }
  const todayLunar = window.lumeCalendar.getLunarInfo(today);
  if (lunarSummary) {
    lunarSummary.textContent = todayLunar.month
      ? `${todayLunar.yearName ? `${todayLunar.yearName}年 ` : ''}${todayLunar.month}${todayLunar.dayText}${todayLunar.festival ? ` · ${todayLunar.festival}` : ''}`
      : '';
  }
  const weekdaysEl = document.querySelector('#calWeekdays');
  if (weekdaysEl) {
    const names = isEn ? ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] : ['一', '二', '三', '四', '五', '六', '日'];
    [...weekdaysEl.children].forEach((span, idx) => { span.textContent = names[idx] || ''; });
  }
  const { cells } = window.lumeCalendar.buildMonthGrid(calViewYear, calViewMonth, today);
  grid.replaceChildren();
  for (const c of cells) {
    const el = document.createElement('div');
    el.className = `cal-cell${c.inMonth ? '' : ' is-outside'}${c.isToday ? ' is-today' : ''}${c.isWeekend ? ' is-weekend' : ''}${c.lunar.isFestival ? ' is-festival' : ''}`;
    el.setAttribute('role', 'gridcell');
    const daySpan = document.createElement('span');
    daySpan.className = 'cal-day';
    daySpan.textContent = String(c.day);
    const subSpan = document.createElement('span');
    subSpan.className = 'cal-sub';
    subSpan.textContent = c.lunar.subLabel || '';
    el.append(daySpan, subSpan);
    grid.appendChild(el);
  }
}

async function toggleCalendarFlyout() {
  const now = new Date();
  calViewYear = now.getFullYear();
  calViewMonth = now.getMonth();
  renderCalendarFlyout();
  await openStatusFlyout(calendarPopover, 356);
}

function paintVolumeUI(vol) {
  if (!vol) return;
  currentVolumeState = {
    supported: Boolean(vol.supported),
    percent: Math.max(0, Math.min(100, Math.round(Number(vol.percent) || 0))),
    muted: Boolean(vol.muted),
  };
  const icon = currentVolumeState.muted || currentVolumeState.percent === 0 ? '🔇' : currentVolumeState.percent < 45 ? '🔉' : '🔊';
  const pctLabel = document.querySelector('#volPercentLabel');
  const slider = document.querySelector('#volSliderInput');
  const muteBtn = document.querySelector('#volMuteBtn');
  if (pctLabel) pctLabel.textContent = currentVolumeState.muted ? '静音' : `${currentVolumeState.percent}%`;
  if (slider && document.activeElement !== slider) slider.value = String(currentVolumeState.percent);
  if (muteBtn) {
    muteBtn.textContent = icon;
    muteBtn.classList.toggle('is-muted', currentVolumeState.muted);
  }
  const tbSound = document.querySelector('#tbSoundBtn');
  if (tbSound && currentVolumeState.supported) {
    tbSound.textContent = currentVolumeState.muted ? '🔇 静音' : `${icon} ${currentVolumeState.percent}%`;
  }
  if (soundStatusEl && currentVolumeState.supported) {
    soundStatusEl.textContent = currentVolumeState.muted ? '🔇 静音' : `${icon} ${currentVolumeState.percent}%`;
  }
}

async function refreshSystemVolumeUI() {
  if (!window.dockAPI?.getSystemVolume) return;
  try {
    const vol = await window.dockAPI.getSystemVolume();
    if (vol?.supported) paintVolumeUI(vol);
  } catch {}
}

async function refreshControlCenterBrightness() {
  const wrap = document.querySelector('#ccBrightnessWrap');
  const valEl = document.querySelector('#ccBrightnessVal');
  const slider = document.querySelector('#ccBrightnessSlider');
  if (!wrap || !window.dockAPI?.getDisplayBrightness) return;
  try {
    const st = await window.dockAPI.getDisplayBrightness();
    if (st?.supported) {
      const pct = Math.max(0, Math.min(100, Math.round(Number(st.percent) || 0)));
      wrap.hidden = false;
      if (valEl) valEl.textContent = `${pct}%`;
      if (slider && document.activeElement !== slider) slider.value = String(pct);
    } else {
      wrap.hidden = true;
    }
  } catch {
    wrap.hidden = true;
  }
}

const appMixerTimers = new Map();
function renderControlCenterMixer(sessions) {
  const wrap = document.querySelector('#ccMixerWrap');
  const listEl = document.querySelector('#ccMixerList');
  const countEl = document.querySelector('#ccMixerCount');
  if (!wrap || !listEl) return;
  const rows = Array.isArray(sessions) ? sessions.slice(0, 8) : [];
  if (!rows.length) {
    wrap.hidden = true;
    listEl.innerHTML = '';
    if (countEl) countEl.textContent = '0';
    return;
  }
  wrap.hidden = false;
  if (countEl) countEl.textContent = String(rows.length);
  listEl.innerHTML = rows.map(s => {
    const pct = Math.max(0, Math.min(100, Math.round(Number(s.percent) || 0)));
    const muted = Boolean(s.muted) || pct === 0;
    return `<div class="cc-mixer-row${s.active ? ' is-active' : ''}" data-mixer-pid="${s.pid}" role="listitem">
      <button class="cc-mixer-mute${muted ? ' is-muted' : ''}" type="button" data-mixer-mute="${s.pid}" aria-pressed="${muted}" title="切换静音">${muted ? '🔇' : '🔊'}</button>
      <span class="cc-mixer-name" title="${escapeHtml(s.name)}"><i class="cc-mixer-dot" aria-hidden="true"></i>${escapeHtml(s.name)}</span>
      <input class="vol-range cc-mixer-slider" type="range" min="0" max="100" step="1" value="${pct}" data-mixer-slider="${s.pid}" aria-label="${escapeHtml(s.name)} 音量" />
      <span class="cc-mixer-pct">${muted ? '静音' : `${pct}%`}</span>
    </div>`;
  }).join('');
}

async function refreshControlCenterMixer() {
  const wrap = document.querySelector('#ccMixerWrap');
  if (!wrap || !window.dockAPI?.listAudioSessions) { if (wrap) wrap.hidden = true; return; }
  try {
    const res = await window.dockAPI.listAudioSessions();
    if (res?.supported && Array.isArray(res.sessions) && res.sessions.length) {
      renderControlCenterMixer(res.sessions);
    } else {
      renderControlCenterMixer([]);
    }
  } catch {
    renderControlCenterMixer([]);
  }
}

document.querySelector('#ccMixerList')?.addEventListener('input', (event) => {
  const slider = event.target.closest('[data-mixer-slider]');
  if (!slider) return;
  const pid = Number(slider.dataset.mixerSlider) || 0;
  const pct = Math.max(0, Math.min(100, Math.round(Number(slider.value) || 0)));
  const row = slider.closest('.cc-mixer-row');
  const pctEl = row?.querySelector('.cc-mixer-pct');
  const muteBtn = row?.querySelector('.cc-mixer-mute');
  if (pctEl) pctEl.textContent = pct === 0 ? '静音' : `${pct}%`;
  if (muteBtn) {
    muteBtn.textContent = pct === 0 ? '🔇' : '🔊';
    muteBtn.classList.toggle('is-muted', pct === 0);
    muteBtn.setAttribute('aria-pressed', String(pct === 0));
  }
  clearTimeout(appMixerTimers.get(pid));
  appMixerTimers.set(pid, setTimeout(() => {
    void window.dockAPI?.setAppAudioVolume?.(pid, pct, pct === 0 ? true : false).catch(() => null);
  }, 45));
});

document.querySelector('#ccMixerList')?.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-mixer-mute]');
  if (!btn) return;
  const pid = Number(btn.dataset.mixerMute) || 0;
  const nextMuted = btn.getAttribute('aria-pressed') !== 'true';
  const res = await window.dockAPI?.setAppAudioVolume?.(pid, null, nextMuted).catch(() => null);
  if (res?.supported && Array.isArray(res.sessions)) renderControlCenterMixer(res.sessions);
});

async function toggleVolumeFlyout() {
  if (!(await openStatusFlyout(volumePopover, 556))) return;
  void refreshSystemVolumeUI();
  void refreshControlCenterBrightness();
  void refreshControlCenterMixer();
  void refreshWifiAndRadioState(false);
  void refreshKeepAwakeUI();
  if (window.dockAPI?.getMediaState) {
    void window.dockAPI.getMediaState().then(st => {
      if (st) {
        mediaState = st;
        renderMediaBar();
      }
    }).catch(() => {});
  } else {
    renderMediaBar();
  }
  const themeTile = document.querySelector('#ccTileTheme .cc-round-glyph');
  if (themeTile) themeTile.textContent = document.documentElement.dataset.theme === 'dark' ? '☾' : '☀';
}

function buildSparkPoints(samples, maxVal, width = 240, height = 50) {
  if (!samples.length) return '';
  const peak = Math.max(maxVal, 1024);
  const step = samples.length > 1 ? width / (samples.length - 1) : width;
  return samples.map((val, idx) => {
    const x = (idx * step).toFixed(1);
    const ratio = Math.max(0, Math.min(1, val / peak));
    const y = (height - 3 - ratio * (height - 7)).toFixed(1);
    return `${x},${y}`;
  }).join(' ');
}

function recordPerfSample(snap) {
  if (!snap?.supported) return;
  recordPerfSample._lastSnap = snap;
  const hist = recordPerfSample._history || (recordPerfSample._history = []);
  hist.push({ down: Math.max(0, Number(snap.netDownBps) || 0), up: Math.max(0, Number(snap.netUpBps) || 0) });
  if (hist.length > 30) hist.shift();
  const pop = document.querySelector('#perfPopover');
  if (pop && !pop.hidden) renderPerfFlyout(snap);
}

function renderPerfFlyout(snap) {
  const s = snap || recordPerfSample._lastSnap;
  const hist = recordPerfSample._history || [];
  const cpu = Math.max(0, Math.min(100, Math.round(Number(s?.cpuPercent) || 0)));
  const mem = Math.max(0, Math.min(100, Math.round(Number(s?.memPercent) || 0)));
  const down = formatCompactRate(s?.netDownBps || 0);
  const up = formatCompactRate(s?.netUpBps || 0);
  const cpuVal = document.querySelector('#perfCpuVal');
  const memVal = document.querySelector('#perfMemVal');
  const cpuBar = document.querySelector('#perfCpuBar');
  const memBar = document.querySelector('#perfMemBar');
  const netLbl = document.querySelector('#perfNetLiveLabel');
  const memDet = document.querySelector('#perfMemDetail');
  const peakLbl = document.querySelector('#perfPeakLabel');
  const rxLine = document.querySelector('#perfSparkRx');
  const txLine = document.querySelector('#perfSparkTx');
  if (cpuVal) cpuVal.textContent = `${cpu}%`;
  if (memVal) memVal.textContent = `${mem}%`;
  if (cpuBar) cpuBar.style.width = `${cpu}%`;
  if (memBar) memBar.style.width = `${mem}%`;
  if (netLbl) netLbl.textContent = `↓${down}/s ↑${up}/s`;
  if (memDet) memDet.textContent = s?.memTotalGb ? `${s.memUsedGb} / ${s.memTotalGb} GB` : `MEM ${mem}%`;
  const downs = hist.map(p => p.down);
  const ups = hist.map(p => p.up);
  const peak = Math.max(1024, ...downs, ...ups);
  if (peakLbl) peakLbl.textContent = `峰值 ${formatCompactRate(peak)}/s`;
  if (rxLine) rxLine.setAttribute('points', buildSparkPoints(downs, peak));
  if (txLine) txLine.setAttribute('points', buildSparkPoints(ups, peak));
}

async function togglePerfFlyout() {
  if (!(await openStatusFlyout(perfPopover, 266))) return;
  const pull = async () => {
    try {
      const snap = await window.dockAPI?.getSystemMonitor?.();
      if (snap?.supported) recordPerfSample(snap);
      else renderPerfFlyout(recordPerfSample._lastSnap);
    } catch {
      renderPerfFlyout(recordPerfSample._lastSnap);
    }
  };
  await pull();
  clearInterval(perfFlyoutTimer);
  perfFlyoutTimer = setInterval(() => { if (!perfPopover.hidden) void pull(); }, 1500);
}

document.querySelector('#calPrevMonthBtn')?.addEventListener('click', () => {
  calViewMonth -= 1;
  if (calViewMonth < 0) { calViewMonth = 11; calViewYear -= 1; }
  renderCalendarFlyout();
});
document.querySelector('#calNextMonthBtn')?.addEventListener('click', () => {
  calViewMonth += 1;
  if (calViewMonth > 11) { calViewMonth = 0; calViewYear += 1; }
  renderCalendarFlyout();
});
document.querySelector('#calTodayBtn')?.addEventListener('click', () => {
  const now = new Date();
  calViewYear = now.getFullYear();
  calViewMonth = now.getMonth();
  renderCalendarFlyout();
});
document.querySelector('#calOpenSettingsBtn')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.openTarget?.('ms-settings:dateandtime');
});
let volSendTimer = null;
document.querySelector('#volSliderInput')?.addEventListener('input', (event) => {
  const val = Math.max(0, Math.min(100, Math.round(Number(event.currentTarget.value) || 0)));
  paintVolumeUI({ supported: true, percent: val, muted: val === 0 });
  clearTimeout(volSendTimer);
  volSendTimer = setTimeout(() => {
    void window.dockAPI?.setSystemVolume?.(val, val === 0 ? true : false).then(v => { if (v?.supported) paintVolumeUI(v); });
  }, 35);
});
document.querySelector('#volMuteBtn')?.addEventListener('click', async () => {
  const nextMuted = !currentVolumeState.muted;
  if (window.dockAPI?.setSystemVolume) {
    const v = await window.dockAPI.setSystemVolume(null, nextMuted);
    if (v?.supported) paintVolumeUI(v);
  } else if (window.dockAPI?.adjustVolume) {
    await window.dockAPI.adjustVolume(0, true);
  }
});
document.querySelector('#volOpenSettingsBtn')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.openTarget?.('ms-settings:sound');
});
let brightnessSendTimer = null;
document.querySelector('#ccBrightnessSlider')?.addEventListener('input', (event) => {
  const pct = Math.max(0, Math.min(100, Math.round(Number(event.currentTarget.value) || 0)));
  const valEl = document.querySelector('#ccBrightnessVal');
  if (valEl) valEl.textContent = `${pct}%`;
  clearTimeout(brightnessSendTimer);
  brightnessSendTimer = setTimeout(() => {
    void window.dockAPI?.setDisplayBrightness?.(pct).catch(() => null);
  }, 80);
});
document.querySelector('#ccTileAwake')?.addEventListener('click', () => void toggleKeepAwakeMode());
document.querySelector('#ccTileTheme')?.addEventListener('click', async () => {
  await toggleSystemAndDockTheme();
  const sp = document.querySelector('#ccTileTheme .cc-round-glyph');
  if (sp) sp.textContent = document.documentElement.dataset.theme === 'dark' ? '☾' : '☀';
});
document.querySelector('#ccWifiToggleBtn')?.addEventListener('click', () => void toggleRadioFromUI('wifi'));
document.querySelector('#ccBtToggleBtn')?.addEventListener('click', () => void toggleRadioFromUI('bluetooth'));
document.querySelector('#ccTileWifi')?.addEventListener('click', () => void openWifiFlyout());
document.querySelector('#ccTileBluetooth')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.openTarget?.('ms-settings:bluetooth');
});
document.querySelector('#ccTileScreenshot')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.runSystemAction?.('screenshot');
});
document.querySelector('#ccTileEyedropper')?.addEventListener('click', () => void openScreenColorPicker());
document.querySelector('#ccTileFocus')?.addEventListener('click', () => void openFocusHubFlyout('pomo'));
document.querySelector('#ccTileQuickSettings')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.openQuickSettings?.();
});
document.querySelector('#ccOpenSettingsBtn')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  if (isTopBarWindow) void window.dockAPI?.openSettings?.();
  else openSettings();
});
const sendControlCenterMedia = async (action) => {
  if (!window.dockAPI?.controlMedia) return;
  await window.dockAPI.controlMedia(action).catch(() => null);
  if (window.dockAPI?.getMediaState) {
    setTimeout(() => {
      void window.dockAPI.getMediaState().then(st => { if (st) { mediaState = st; renderMediaBar(); } }).catch(() => {});
    }, 260);
  }
};
document.querySelector('#ccMediaPrev')?.addEventListener('click', () => void sendControlCenterMedia('previous'));
document.querySelector('#ccMediaPlay')?.addEventListener('click', () => void sendControlCenterMedia('play-pause'));
document.querySelector('#ccMediaNext')?.addEventListener('click', () => void sendControlCenterMedia('next'));

document.querySelector('#wifiRadioSwitch')?.addEventListener('click', () => void toggleRadioFromUI('wifi'));
document.querySelector('#wifiRefreshBtn')?.addEventListener('click', () => void refreshWifiAndRadioState(true));
document.querySelector('#wifiDisconnectBtn')?.addEventListener('click', async () => {
  const res = await window.dockAPI?.disconnectWifi?.().catch(() => null);
  if (res?.message) showToast(res.message);
  setTimeout(() => void refreshWifiAndRadioState(false), 600);
});
document.querySelector('#wifiPassCancel')?.addEventListener('click', () => {
  const passForm = document.querySelector('#wifiPassForm');
  if (passForm) passForm.hidden = true;
  wifiPendingPasswordSsid = '';
});
document.querySelector('#wifiPassForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = document.querySelector('#wifiPassInput');
  const pass = input?.value || '';
  const ssid = wifiPendingPasswordSsid;
  if (!ssid || !pass.trim() || !window.dockAPI?.connectWifi) return;
  const passForm = document.querySelector('#wifiPassForm');
  if (passForm) passForm.hidden = true;
  wifiPendingPasswordSsid = '';
  const res = await window.dockAPI.connectWifi(ssid, pass).catch(() => null);
  if (res?.message) showToast(res.message);
  setTimeout(() => void refreshWifiAndRadioState(false), 1800);
  setTimeout(() => void refreshWifiAndRadioState(false), 4000);
});
document.querySelector('#wifiQuickSettingsBtn')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.openQuickSettings?.();
});
document.querySelector('#wifiOpenSettingsBtn')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.openTarget?.('ms-settings:network-wifi');
});

document.querySelectorAll('[data-shutdown-min]').forEach(btn => {
  btn.addEventListener('click', async () => {
    const mins = Number(btn.dataset.shutdownMin) || 30;
    const res = await window.dockAPI?.scheduleShutdown?.(mins).catch(() => null);
    if (res?.message) showToast(res.message);
    else showToast(`已预约 ${mins} 分钟后关机`);
  });
});
document.querySelector('#ccShutdownCancelBtn')?.addEventListener('click', async () => {
  const res = await window.dockAPI?.scheduleShutdown?.(0).catch(() => null);
  if (res?.message) showToast(res.message);
});
document.querySelector('#perfOpenTaskMgrBtn')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.openTarget?.('taskmgr.exe');
});

document.querySelector('#trayProxyBtn')?.addEventListener('click', () => void openTrayProxyPopover());
document.querySelector('#tbTrayProxyBtn')?.addEventListener('click', () => void openTrayProxyPopover());
document.querySelector('#trayProxyClose')?.addEventListener('click', () => closeAllStatusFlyouts());
document.querySelector('#trayProxyRefresh')?.addEventListener('click', () => void refreshTrayProxyList());
document.querySelector('#trayProxyPromote')?.addEventListener('click', async () => {
  const res = await window.dockAPI?.promoteTrayIcons?.().catch(() => null);
  if (res?.message) showToast(res.message);
  setTimeout(() => void refreshTrayProxyList(), 400);
});
document.querySelector('#trayProxyOverflow')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  void window.dockAPI?.openNativeTrayOverflow?.();
});
document.addEventListener('pointerdown', (event) => {
  if (!hasOpenStatusFlyout()) return;
  if (event.target.closest('#trayProxyPopover, #wifiPopover, #calendarPopover, #volumePopover, #perfPopover, #focusHubPopover, #eyedropperPopover, #weatherPopover, #trayProxyBtn, #tbTrayProxyBtn, #tbTrayStrip, #wifiStatus, #tbWifiBtn, #tbControlCenterBtn, #systemTime, #tbClockBtn, #soundStatus, #sysMonitorStatus, #tbSysMonBtn, #focusStatusBtn, #screenColorPickerBtn, #weatherStatus, #tbWeatherBtn')) return;
  closeAllStatusFlyouts();
});

// === v0.19.0: Keep-Awake (Caffeine), Screen Pixel Eyedropper, and Pomodoro + Offline Quick Notes ===
const QUICK_NOTES_KEY = 'lume-dock-quick-notes-v1';
const AWAKE_DURATION_CYCLE = [0, 30, 60, 120];
let keepAwakeState = { supported: false, active: false, minutes: 0, remainingSec: 0 };
let keepAwakeDurationIdx = 0;

function paintKeepAwakeUI(st) {
  if (st) keepAwakeState = { ...keepAwakeState, ...st };
  const active = Boolean(keepAwakeState.active);
  const minsLeft = keepAwakeState.remainingSec > 0 ? Math.ceil(keepAwakeState.remainingSec / 60) : 0;
  const label = active ? (minsLeft > 0 ? `☕ ${minsLeft}m` : '☕') : '☕';
  const tip = active
    ? (minsLeft > 0 ? `防息屏已开启（剩余约 ${minsLeft} 分钟，点击关闭，右键切换时长）` : '防息屏已开启（持续模式，点击关闭，右键切换时长）')
    : '防息屏咖啡因模式（左键开启 · 右键切换定时）';
  for (const id of ['#tbKeepAwakeBtn', '#keepAwakeStatusBtn']) {
    const el = document.querySelector(id);
    if (!el) continue;
    el.classList.toggle('is-lit', active);
    el.textContent = label;
    el.title = tip;
    el.setAttribute('aria-pressed', String(active));
  }
  const ccAwake = document.querySelector('#ccTileAwake');
  if (ccAwake) {
    ccAwake.classList.toggle('is-lit', active);
    ccAwake.setAttribute('aria-pressed', String(active));
  }
}

async function refreshKeepAwakeUI() {
  if (!window.dockAPI?.getKeepAwake) return;
  try {
    const st = await window.dockAPI.getKeepAwake();
    if (st) paintKeepAwakeUI(st);
  } catch {}
}

async function toggleKeepAwakeMode(customMinutes = null) {
  if (!window.dockAPI?.setKeepAwake) {
    showToast('防息屏咖啡因模式仅在桌面客户端可用');
    return;
  }
  const nextActive = customMinutes !== null ? true : !keepAwakeState.active;
  const mins = customMinutes !== null ? customMinutes : AWAKE_DURATION_CYCLE[keepAwakeDurationIdx];
  try {
    const st = await window.dockAPI.setKeepAwake(nextActive, mins);
    paintKeepAwakeUI(st);
    if (st?.active) {
      showToast(mins > 0 ? `已开启防息屏咖啡因模式（${mins} 分钟后自动恢复）` : '已开启防息屏咖啡因模式（退出程序自动恢复）');
    } else {
      showToast('已关闭防息屏模式，恢复系统默认电源策略');
    }
  } catch {
    showToast('切换防息屏状态失败');
  }
}

function cycleKeepAwakeDuration(event) {
  event.preventDefault();
  keepAwakeDurationIdx = (keepAwakeDurationIdx + 1) % AWAKE_DURATION_CYCLE.length;
  const mins = AWAKE_DURATION_CYCLE[keepAwakeDurationIdx];
  void toggleKeepAwakeMode(mins);
}

for (const id of ['#tbKeepAwakeBtn', '#keepAwakeStatusBtn']) {
  const el = document.querySelector(id);
  el?.addEventListener('click', () => void toggleKeepAwakeMode());
  el?.addEventListener('contextmenu', cycleKeepAwakeDuration);
}
if (!isSettingsWindow) {
  void refreshKeepAwakeUI();
  setInterval(() => { if (!document.hidden && keepAwakeState.active) void refreshKeepAwakeUI(); }, 15000);
}

// --- Screen Pixel Eyedropper ---
let eyedropperTimer = null;
let eyedropperOpenedAt = 0;
let eyedropperLocked = false;
let eyedropperCurrent = { hex: '#0A84FF', r: 10, g: 132, b: 255 };

function stopEyedropperPolling() {
  clearInterval(eyedropperTimer);
  eyedropperTimer = null;
}

function paintEyedropperSample(sample, locked = false) {
  const hex = typeof sample?.hex === 'string' && /^#[a-f\d]{6}$/i.test(sample.hex) ? sample.hex.toUpperCase() : '#0A84FF';
  const r = Math.max(0, Math.min(255, Number(sample?.r) || 0));
  const g = Math.max(0, Math.min(255, Number(sample?.g) || 0));
  const b = Math.max(0, Math.min(255, Number(sample?.b) || 0));
  eyedropperCurrent = { hex, r, g, b };
  const swatch = document.querySelector('#eyedropperSwatch');
  const hexEl = document.querySelector('#eyedropperHex');
  const rgbEl = document.querySelector('#eyedropperRgb');
  const hintEl = document.querySelector('#eyedropperHint');
  if (swatch) swatch.style.setProperty('--picked', hex);
  if (hexEl) hexEl.textContent = hex;
  if (rgbEl) rgbEl.textContent = `RGB(${r}, ${g}, ${b})`;
  if (hintEl) hintEl.textContent = locked ? `已锁定 ${hex}（已复制到剪贴板）` : '移动指针实时取色 · 左键锁定 · Esc 退出';
}

async function lockCurrentEyedropperColor() {
  eyedropperLocked = true;
  stopEyedropperPolling();
  paintEyedropperSample(eyedropperCurrent, true);
  try {
    if (window.dockAPI?.copyClipboardText) await window.dockAPI.copyClipboardText(eyedropperCurrent.hex);
    else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(eyedropperCurrent.hex);
  } catch {}
  showToast(`已取色并复制：${eyedropperCurrent.hex}`);
}

async function openScreenColorPicker() {
  if (!eyedropperPopover) return;
  if (!window.dockAPI?.sampleCursorPixel) {
    showToast('屏幕像素取色仅在 Windows 桌面客户端可用');
    return;
  }
  eyedropperLocked = false;
  eyedropperOpenedAt = performance.now();
  if (isSettingsWindow) {
    eyedropperPopover.hidden = false;
  } else {
    if (!(await openStatusFlyout(eyedropperPopover, 196))) return;
  }
  const poll = async () => {
    if (eyedropperLocked || eyedropperPopover.hidden) return;
    try {
      const sample = await window.dockAPI.sampleCursorPixel();
      if (!sample || eyedropperLocked || eyedropperPopover.hidden) return;
      paintEyedropperSample(sample, false);
      const elapsed = performance.now() - eyedropperOpenedAt;
      if (elapsed > 260 && (sample.escDown || sample.rightDown)) {
        closeAllStatusFlyouts();
        return;
      }
      if (elapsed > 260 && sample.leftDown) {
        await lockCurrentEyedropperColor();
      }
    } catch {}
  };
  await poll();
  stopEyedropperPolling();
  eyedropperTimer = setInterval(() => void poll(), 65);
}

document.querySelector('#tbColorPickerBtn')?.addEventListener('click', () => void openScreenColorPicker());
document.querySelector('#screenColorPickerBtn')?.addEventListener('click', () => void openScreenColorPicker());
document.querySelector('#eyedropperCloseBtn')?.addEventListener('click', () => closeAllStatusFlyouts());
document.querySelector('#eyedropperLockBtn')?.addEventListener('click', () => void lockCurrentEyedropperColor());
document.querySelector('#eyedropperApplyAccentBtn')?.addEventListener('click', () => {
  const hex = eyedropperCurrent.hex;
  stopEyedropperPolling();
  if (hex && /^#[A-F\d]{6}$/i.test(hex)) {
    settings.accentColor = hex.toUpperCase();
    applyDockPreferences();
    syncPreferenceControls();
    persistPreferences();
    showToast(`已将 ${hex} 设为程序坞强调色`);
  }
  closeAllStatusFlyouts();
});

// --- Focus Hub: Pomodoro Timer + Offline Quick Notes ---
let focusActiveTab = 'pomo';
let pomoDurationSec = 25 * 60;
let pomoRemainingSec = 25 * 60;
let pomoRunning = false;
let pomoTimer = null;

function formatPomo(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function paintPomoUI() {
  const disp = document.querySelector('#pomoDisplay');
  const toggleBtn = document.querySelector('#pomoToggleBtn');
  if (disp) disp.textContent = formatPomo(pomoRemainingSec);
  if (toggleBtn) toggleBtn.textContent = pomoRunning ? '暂停专注' : (pomoRemainingSec < pomoDurationSec ? '继续专注' : '开始专注');
  for (const id of ['#tbFocusBtn', '#focusStatusBtn']) {
    const el = document.querySelector(id);
    if (!el) continue;
    el.classList.toggle('is-lit', pomoRunning);
    el.textContent = pomoRunning ? `🍅 ${formatPomo(pomoRemainingSec)}` : '🍅';
  }
}

function setPomoMinutes(mins) {
  clearInterval(pomoTimer);
  pomoTimer = null;
  pomoRunning = false;
  pomoDurationSec = Math.max(1, Math.min(180, Number(mins) || 25)) * 60;
  pomoRemainingSec = pomoDurationSec;
  paintPomoUI();
}

function togglePomoRunning() {
  if (pomoRunning) {
    clearInterval(pomoTimer);
    pomoTimer = null;
    pomoRunning = false;
    paintPomoUI();
    return;
  }
  if (pomoRemainingSec <= 0) pomoRemainingSec = pomoDurationSec;
  pomoRunning = true;
  paintPomoUI();
  clearInterval(pomoTimer);
  pomoTimer = setInterval(() => {
    pomoRemainingSec -= 1;
    if (pomoRemainingSec <= 0) {
      pomoRemainingSec = 0;
      pomoRunning = false;
      clearInterval(pomoTimer);
      pomoTimer = null;
      paintPomoUI();
      window.lumeSoundFx?.playChime?.();
      showToast('🍅 专注倒计时完成！起来活动放松一下吧');
      return;
    }
    paintPomoUI();
  }, 1000);
}

function readQuickNotes() {
  const raw = readJSON(QUICK_NOTES_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(n => n && typeof n === 'object' && typeof n.text === 'string' && n.text.trim())
    .map(n => ({ id: String(n.id || Date.now()), text: boundedString(n.text, 200), done: Boolean(n.done) }))
    .slice(0, 50);
}

function saveQuickNotes(list) {
  try { localStorage.setItem(QUICK_NOTES_KEY, JSON.stringify(list.slice(0, 50))); } catch {}
}

function renderQuickNotes() {
  const listEl = document.querySelector('#quickNoteList');
  const emptyEl = document.querySelector('#quickNotesEmpty');
  const clearDoneBtn = document.querySelector('#clearDoneNotesBtn');
  if (!listEl) return;
  const notes = readQuickNotes();
  listEl.replaceChildren();
  if (emptyEl) emptyEl.hidden = notes.length > 0;
  if (clearDoneBtn) clearDoneBtn.hidden = focusActiveTab !== 'notes' || !notes.some(n => n.done);
  for (const note of notes) {
    const li = document.createElement('li');
    li.className = `notes-item${note.done ? ' is-done' : ''}`;
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = note.done;
    chk.setAttribute('aria-label', `标记完成 ${note.text}`);
    chk.addEventListener('change', () => {
      const next = readQuickNotes().map(n => n.id === note.id ? { ...n, done: chk.checked } : n);
      saveQuickNotes(next);
      renderQuickNotes();
    });
    const txt = document.createElement('span');
    txt.className = 'notes-text';
    txt.textContent = note.text;
    txt.title = note.text;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'notes-act-btn';
    copyBtn.textContent = '⧉';
    copyBtn.title = '复制内容';
    copyBtn.addEventListener('click', async () => {
      try {
        if (window.dockAPI?.copyClipboardText) await window.dockAPI.copyClipboardText(note.text);
        else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(note.text);
        showToast('已复制便签内容');
      } catch {}
    });
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'notes-act-btn';
    delBtn.textContent = '×';
    delBtn.title = '删除便签';
    delBtn.addEventListener('click', () => {
      saveQuickNotes(readQuickNotes().filter(n => n.id !== note.id));
      renderQuickNotes();
    });
    li.append(chk, txt, copyBtn, delBtn);
    listEl.appendChild(li);
  }
}

function selectFocusTab(tab) {
  focusActiveTab = tab === 'notes' ? 'notes' : 'pomo';
  const pomoPane = document.querySelector('#focusPanePomo');
  const notesPane = document.querySelector('#focusPaneNotes');
  const pomoTab = document.querySelector('#focusTabPomo');
  const notesTab = document.querySelector('#focusTabNotes');
  const metaEl = document.querySelector('#focusHubMeta');
  if (pomoPane) pomoPane.hidden = focusActiveTab !== 'pomo';
  if (notesPane) notesPane.hidden = focusActiveTab !== 'notes';
  if (pomoTab) pomoTab.setAttribute('aria-selected', String(focusActiveTab === 'pomo'));
  if (notesTab) notesTab.setAttribute('aria-selected', String(focusActiveTab === 'notes'));
  if (metaEl) metaEl.textContent = focusActiveTab === 'notes' ? '离线保存在本机，永不上传' : '离线本地运行 · 到点和弦提醒';
  renderQuickNotes();
  paintPomoUI();
}

async function openFocusHubFlyout(tab = null) {
  if (!focusHubPopover) return;
  if (tab) selectFocusTab(tab);
  else selectFocusTab(focusActiveTab);
  await openStatusFlyout(focusHubPopover, 326);
  if (focusActiveTab === 'notes') document.querySelector('#quickNoteInput')?.focus();
}

document.querySelector('#tbFocusBtn')?.addEventListener('click', () => void openFocusHubFlyout());
document.querySelector('#focusStatusBtn')?.addEventListener('click', () => void openFocusHubFlyout());
document.querySelector('#focusTabPomo')?.addEventListener('click', () => selectFocusTab('pomo'));
document.querySelector('#focusTabNotes')?.addEventListener('click', () => selectFocusTab('notes'));
document.querySelectorAll('[data-pomo-min]').forEach(btn => {
  btn.addEventListener('click', () => setPomoMinutes(Number(btn.dataset.pomoMin)));
});
document.querySelector('#pomoToggleBtn')?.addEventListener('click', togglePomoRunning);
document.querySelector('#pomoResetBtn')?.addEventListener('click', () => setPomoMinutes(Math.round(pomoDurationSec / 60)));
document.querySelector('#quickNoteForm')?.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = document.querySelector('#quickNoteInput');
  const text = boundedString(input?.value || '', 200);
  if (!text) return;
  const next = [{ id: `note-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`, text, done: false }, ...readQuickNotes()];
  saveQuickNotes(next);
  if (input) input.value = '';
  renderQuickNotes();
});
document.querySelector('#clearDoneNotesBtn')?.addEventListener('click', () => {
  saveQuickNotes(readQuickNotes().filter(n => !n.done));
  renderQuickNotes();
});
paintPomoUI();

// === Standalone macOS-style Top Status Bar Controller (?view=topbar) ===
if (isTopBarWindow) {
  document.querySelector('#tbWinXBtn')?.addEventListener('click', () => void window.dockAPI?.openWinXMenu?.());
  document.querySelector('#tbLauncherBtn')?.addEventListener('click', () => void window.dockAPI?.openLauncherFromBar?.());
  document.querySelector('#tbPrevDesktopBtn')?.addEventListener('click', () => void window.dockAPI?.switchVirtualDesktop?.(-1));
  document.querySelector('#tbTaskViewBtn')?.addEventListener('click', () => void window.dockAPI?.openTaskView?.());
  document.querySelector('#tbNextDesktopBtn')?.addEventListener('click', () => void window.dockAPI?.switchVirtualDesktop?.(1));
  document.querySelector('#tbClockBtn')?.addEventListener('click', () => void toggleCalendarFlyout());
  document.querySelector('#tbLyricsBtn')?.addEventListener('click', () => void window.dockAPI?.openSettings?.());
  document.querySelector('#tbMediaPrev')?.addEventListener('click', () => void sendControlCenterMedia('previous'));
  document.querySelector('#tbMediaPlay')?.addEventListener('click', () => void sendControlCenterMedia('play-pause'));
  document.querySelector('#tbMediaNext')?.addEventListener('click', () => void sendControlCenterMedia('next'));
  document.querySelector('#tbSysMonBtn')?.addEventListener('click', () => void togglePerfFlyout());
  document.querySelector('#tbWifiBtn')?.addEventListener('click', () => void openWifiFlyout());
  const tbControlCenter = document.querySelector('#tbControlCenterBtn');
  tbControlCenter?.addEventListener('click', () => void toggleVolumeFlyout());
  tbControlCenter?.addEventListener('wheel', handleVolumeWheel, { passive: false });
  tbControlCenter?.addEventListener('auxclick', (e) => {
    if (e.button === 1 && window.dockAPI?.adjustVolume) {
      e.preventDefault();
      void Promise.resolve(window.dockAPI.adjustVolume(0, true)).then(() => void refreshSystemVolumeUI());
    }
  });

  let topBarSlowTick = 0;
  const refreshTopBarTelemetry = async () => {
    updateSystemTime();
    const tbLyrics = document.querySelector('#tbLyricsBtn');
    if (tbLyrics) {
      const lines = lyricsLines();
      const showLyr = Boolean(settings.lyricsBar && lines.length);
      tbLyrics.hidden = !showLyr;
      if (showLyr) tbLyrics.textContent = `♪ ${lines[lyricsIndex % lines.length]}`;
    }
    try {
      const winRes = await window.dockAPI?.listWindows?.();
      const activeWin = Array.isArray(winRes?.windows) ? winRes.windows.find(w => w.active) : null;
      const appEl = document.querySelector('#tbActiveApp');
      if (appEl) {
        const isEn = activeLocale() === 'en-US';
        appEl.textContent = activeWin?.appName || (isEn ? 'Desktop' : '桌面');
      }
    } catch {}
    try {
      const bat = await window.dockAPI?.getBattery?.();
      const batEl = document.querySelector('#tbBatteryChip');
      if (batEl) {
        if (bat && Number.isFinite(bat.percent)) {
          batEl.hidden = false;
          batEl.textContent = `${bat.charging ? '⚡' : ''}${Math.round(bat.percent)}%`;
        } else {
          batEl.hidden = true;
        }
      }
    } catch {}
    void refreshSystemVolumeUI();
    if (topBarSlowTick % 2 === 0) {
      void refreshTopBarTrayStrip();
      void refreshWifiAndRadioState(false);
    }
    topBarSlowTick++;
    try {
      const tbMon = document.querySelector('#tbSysMonBtn');
      if (tbMon && window.dockAPI?.getSystemMonitor) {
        if (settings.showSystemMonitor) {
          const snap = await window.dockAPI.getSystemMonitor();
          if (snap?.supported) {
            recordPerfSample(snap);
            tbMon.hidden = false;
            tbMon.textContent = `↓${formatCompactRate(snap.netDownBps)} ↑${formatCompactRate(snap.netUpBps)} · CPU ${Math.round(snap.cpuPercent || 0)}%`;
          } else tbMon.hidden = true;
        } else {
          tbMon.hidden = true;
        }
      }
    } catch {}
  };
  void refreshTopBarTelemetry();
  setInterval(() => { if (!document.hidden && !powerPaused) void refreshTopBarTelemetry(); }, 2000);
}
// === v0.23.0: Optional Minimal Weather Capsule (Default OFF, Zero Background Traffic) ===
function formatWeatherTemp(tempC) {
  const c = Math.round(Number(tempC) || 0);
  if (settings.weatherUnit === 'f') return `${Math.round((c * 9) / 5 + 32)}°F`;
  return `${c}°C`;
}

function readCachedWeather() {
  try {
    const raw = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
    if (!raw || typeof raw !== 'object' || !raw.ok) return null;
    return raw;
  } catch { return null; }
}

function paintWeatherUI(snap = null) {
  if (snap && snap.ok) lastWeatherSnap = snap;
  const activeSnap = (snap && snap.ok) ? snap : (lastWeatherSnap || readCachedWeather());
  const city = String(settings.weatherCity || '').trim();
  const visible = Boolean(settings.showWeather && city);
  const matched = activeSnap && activeSnap.queryCity && activeSnap.queryCity.toLowerCase() === city.toLowerCase() ? activeSnap : null;
  const chipText = matched ? `${matched.icon || '⛅'} ${formatWeatherTemp(matched.tempC)}` : `⛅ ${city.slice(0, 8)}`;
  const isEn = activeLocale() === 'en-US';
  for (const id of ['#weatherStatus', '#tbWeatherBtn']) {
    const el = document.querySelector(id);
    if (!el) continue;
    el.hidden = !visible;
    if (visible) {
      el.textContent = chipText;
      el.title = matched
        ? `${matched.city} · ${isEn ? (matched.conditionEn || matched.condition) : matched.condition} · ${formatWeatherTemp(matched.tempC)}`
        : `${city} · 点击获取实时天气`;
    }
  }
  const pop = document.querySelector('#weatherPopover');
  if (!pop) return;
  const titleEl = document.querySelector('#weatherCityTitle');
  const rangeEl = document.querySelector('#weatherRangeLabel');
  const iconEl = document.querySelector('#weatherBigIcon');
  const tempEl = document.querySelector('#weatherBigTemp');
  const condEl = document.querySelector('#weatherCondLabel');
  const feelsEl = document.querySelector('#weatherFeelsVal');
  const humEl = document.querySelector('#weatherHumVal');
  const windEl = document.querySelector('#weatherWindVal');
  const updEl = document.querySelector('#weatherUpdatedLabel');
  if (matched) {
    if (titleEl) titleEl.textContent = matched.city || city;
    if (rangeEl) rangeEl.textContent = `${formatWeatherTemp(matched.tempMinC)} ~ ${formatWeatherTemp(matched.tempMaxC)}`;
    if (iconEl) iconEl.textContent = matched.icon || '⛅';
    if (tempEl) tempEl.textContent = formatWeatherTemp(matched.tempC);
    if (condEl) condEl.textContent = isEn ? (matched.conditionEn || matched.condition) : matched.condition;
    if (feelsEl) feelsEl.textContent = formatWeatherTemp(matched.feelsLikeC);
    if (humEl) humEl.textContent = `${matched.humidity}%`;
    if (windEl) windEl.textContent = `${matched.windKmh} km/h`;
    if (updEl) {
      const ts = Number(matched.fetchedAtMs) || Date.now();
      const d = new Date(ts);
      const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      updEl.textContent = isEn ? `Updated ${hhmm}` : `更新于 ${hhmm}`;
    }
  } else {
    if (titleEl) titleEl.textContent = city || '实时天气';
    if (rangeEl) rangeEl.textContent = '-- ~ --';
    if (iconEl) iconEl.textContent = '⛅';
    if (tempEl) tempEl.textContent = '--°';
    if (condEl) condEl.textContent = city ? '点击下方“刷新”获取实况' : '请在设置填写城市名';
    if (feelsEl) feelsEl.textContent = '--';
    if (humEl) humEl.textContent = '--%';
    if (windEl) windEl.textContent = '-- km/h';
    if (updEl) updEl.textContent = '按需低频刷新';
  }
}

async function refreshWeather({ force = false, silent = true } = {}) {
  const city = String(settings.weatherCity || '').trim();
  if (!settings.showWeather || !city) {
    paintWeatherUI(null);
    return null;
  }
  const cached = readCachedWeather();
  if (!force && cached && cached.queryCity?.toLowerCase() === city.toLowerCase() && (Date.now() - (Number(cached.fetchedAtMs) || 0)) < 25 * 60 * 1000) {
    paintWeatherUI(cached);
    return cached;
  }
  if (weatherPending || !window.dockAPI?.fetchWeather) {
    paintWeatherUI(cached);
    return cached;
  }
  weatherPending = true;
  try {
    const res = await window.dockAPI.fetchWeather(city);
    if (res?.ok) {
      const enriched = { ...res, queryCity: city, fetchedAtMs: Date.now() };
      try { localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(enriched)); } catch {}
      paintWeatherUI(enriched);
      if (!silent) showToast(`已更新 ${enriched.city} 天气：${enriched.icon} ${formatWeatherTemp(enriched.tempC)}`);
      return enriched;
    }
    if (!silent) showToast(res?.message || '获取天气失败，请检查城市名或网络');
    paintWeatherUI(cached);
    return null;
  } catch {
    if (!silent) showToast('获取天气失败，请稍后重试');
    return null;
  } finally {
    weatherPending = false;
  }
}

function syncWeatherTimer() {
  clearInterval(weatherTimer);
  weatherTimer = null;
  paintWeatherUI(readCachedWeather());
  if (isSettingsWindow || !settings.showWeather || !String(settings.weatherCity || '').trim() || !isForegroundActive() || !window.dockAPI?.fetchWeather) {
    return;
  }
  void refreshWeather({ force: false, silent: true });
  weatherTimer = setInterval(() => {
    if (!document.hidden && !powerPaused && settings.showWeather) void refreshWeather({ force: true, silent: true });
  }, 30 * 60 * 1000);
}

async function toggleWeatherFlyout() {
  if (!(await openStatusFlyout(weatherPopover, 232))) return;
  paintWeatherUI(readCachedWeather());
  void refreshWeather({ force: false, silent: true });
}

document.querySelector('#weatherStatus')?.addEventListener('click', () => void toggleWeatherFlyout());
document.querySelector('#tbWeatherBtn')?.addEventListener('click', () => void toggleWeatherFlyout());
document.querySelector('#weatherRefreshBtn')?.addEventListener('click', () => void refreshWeather({ force: true, silent: false }));
document.querySelector('#weatherConfigBtn')?.addEventListener('click', () => {
  closeAllStatusFlyouts();
  if (isTopBarWindow) void window.dockAPI?.openSettings?.();
  else {
    openSettings();
    setTimeout(() => document.querySelector('#weatherCityInput')?.focus(), 120);
  }
});
document.querySelector('#showWeatherToggle')?.addEventListener('change', (event) => {
  settings.showWeather = event.currentTarget.checked;
  const cfg = document.querySelector('#weatherConfig');
  if (cfg) cfg.hidden = !settings.showWeather;
  persistPreferences();
  syncWeatherTimer();
  if (settings.showWeather && settings.weatherCity) void refreshWeather({ force: false, silent: true });
});
document.querySelector('#weatherCityInput')?.addEventListener('input', (event) => {
  settings.weatherCity = boundedString(event.currentTarget.value || '', 48);
  persistPreferences();
});
document.querySelector('#weatherCityInput')?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void refreshWeather({ force: true, silent: false });
  }
});
document.querySelector('#weatherUnitSelect')?.addEventListener('change', (event) => {
  settings.weatherUnit = event.currentTarget.value === 'f' ? 'f' : 'c';
  persistPreferences();
  paintWeatherUI(readCachedWeather());
});
document.querySelector('#weatherFetchNowBtn')?.addEventListener('click', () => {
  const input = document.querySelector('#weatherCityInput');
  if (input) settings.weatherCity = boundedString(input.value || '', 48);
  if (!settings.weatherCity) { showToast('请先输入城市名称（如 上海 / Beijing）'); input?.focus(); return; }
  settings.showWeather = true;
  const tg = document.querySelector('#showWeatherToggle');
  if (tg) tg.checked = true;
  persistPreferences();
  void refreshWeather({ force: true, silent: false });
});
syncWeatherTimer();

window.addEventListener('beforeunload', () => { clearTimeout(sharedStateTimer); clearInterval(perfFlyoutTimer); clearInterval(pomoTimer); clearInterval(weatherTimer); stopEyedropperPolling(); });
