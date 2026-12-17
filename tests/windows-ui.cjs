const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lume-windows-ui-')));
require('../main');

const launches = [];
const windowActions = [];
const dodgeChanges = [];
let mockContextAction = null;
let mockWindows = [
  {
    hwnd: '1001', pid: 401, title: 'main.js - Visual Studio Code',
    exe: 'C:\\Apps\\VSCode\\Code.exe', exeKey: 'c:\\apps\\vscode\\code.exe',
    appName: 'Visual Studio Code', minimized: false, active: true, topmostExternal: true,
  },
  {
    hwnd: '1002', pid: 401, title: 'README.md - Visual Studio Code',
    exe: 'C:\\Apps\\VSCode\\Code.exe', exeKey: 'c:\\apps\\vscode\\code.exe',
    appName: 'Visual Studio Code', minimized: false, active: false, topmostExternal: false,
  },
  {
    hwnd: '2001', pid: 502, title: 'Untitled - Notepad',
    exe: 'C:\\Windows\\System32\\notepad.exe', exeKey: 'c:\\windows\\system32\\notepad.exe',
    appName: 'Notepad', minimized: false, active: false, topmostExternal: false,
  },
];

for (const name of [
  'scan-desktop', 'get-icon', 'list-apps', 'dock:running-targets', 'open-target',
  'dock:list-windows', 'dock:window-action', 'dock:set-dodge-window', 'dock:context-menu',
]) {
  ipcMain.removeHandler(name);
}

ipcMain.handle('scan-desktop', () => ({ items: [] }));
ipcMain.handle('list-apps', () => ({ items: [], warnings: [] }));
ipcMain.handle('get-icon', () => null);
ipcMain.handle('open-target', (_event, target) => { launches.push(target); return { ok: true }; });
ipcMain.handle('dock:running-targets', (_event, targets) => ({
  targets: (targets || []).filter(t => /Code\.lnk$/i.test(t)),
  resolved: { 'C:\\Desktop\\Code.lnk': 'c:\\apps\\vscode\\code.exe' },
  supported: true,
}));
let mockAttentionExes = [];
ipcMain.handle('dock:list-windows', () => ({ windows: mockWindows, attentionExes: mockAttentionExes, supported: true }));
ipcMain.handle('dock:window-action', (_event, payload) => {
  windowActions.push(payload);
  if (payload?.action === 'close') {
    mockWindows = mockWindows.filter(w => w.hwnd !== payload.hwnd);
  }
  if (payload?.action === 'reveal-app') {
    const matched = /traywechat/i.test(String(payload?.target || ''));
    return matched ? { ok: true, action: 'revealed' } : { ok: false };
  }
  if (payload?.action === 'toggle-topmost') {
    return { ok: true, action: payload?.pinned ? 'unpinned' : 'pinned' };
  }
  return { ok: true, action: payload?.action };
});
ipcMain.handle('dock:set-dodge-window', (_event, enabled) => { dodgeChanges.push(Boolean(enabled)); });
ipcMain.handle('dock:context-menu', (_event, descriptor) => {
  const chosen = typeof mockContextAction === 'function' ? mockContextAction(descriptor) : mockContextAction;
  mockContextAction = null;
  return { action: chosen };
});

setTimeout(() => { console.error('Windows UI test timed out'); app.exit(1); }, 35000).unref();

app.whenReady().then(async () => {
  const win = BrowserWindow.getAllWindows()[0];
  const js = (source) => win.webContents.executeJavaScript(source);
  const pause = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));
  async function until(expr, label) {
    for (let i = 0; i < 80; i++) {
      if (await js(expr)) return;
      await pause(30);
    }
    assert.fail('Timed out waiting for: ' + label);
  }

  try {
    if (win.webContents.isLoading()) await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    await js('window.dockReady');
    await js(`commitItems([{ id: 'vscode', name: 'VS Code', target: 'C:\\\\Desktop\\\\Code.lnk', color: 'blue', glyph: 'V', pinned: true }]); renderDock(); syncRunningTimer();`);
    await until(`document.querySelectorAll('.dock-running-item').length === 1 && document.querySelector('.dock-item[data-id="vscode"].is-running.has-multi-windows') !== null`, 'pinned .lnk matched & unpinned Notepad shown in dynamic running section');

    // 1. Left click on multi-window frontmost pinned app cycles to second window instead of spawning open-target
    await js(`document.querySelector('.dock-item[data-id="vscode"] .dock-icon').click()`);
    await pause(60);
    assert.equal(launches.length, 0, 'clicking running pinned app must not spawn duplicate open-target');
    assert.deepEqual(windowActions.at(-1), { action: 'activate', hwnd: '1002' });

    // 2. Shift+click forces launching a new instance
    await js(`document.querySelector('.dock-item[data-id="vscode"] .dock-icon').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`);
    await pause(60);
    assert.equal(launches.at(-1), 'C:\\Desktop\\Code.lnk', 'Shift+click launches new instance');

    // 3. Left click on background unpinned running app focuses it
    await js(`document.querySelector('.dock-running-item .dock-icon').click()`);
    await pause(60);
    assert.deepEqual(windowActions.at(-1), { action: 'activate', hwnd: '2001' });

    // 4. Hovering running pinned icon does not open a window preview popover or expand Dock height
    const collapsedBounds = win.getBounds();
    await js(`(() => { const el = document.querySelector('.dock-item[data-id="vscode"]'); el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })); })()`);
    await pause(340);
    assert.equal(await js(`document.querySelector('#windowPopover')`), null, 'window preview popover is removed');
    assert.ok(Math.abs(win.getBounds().height - collapsedBounds.height) <= 2, 'hovering icon keeps Dock collapsed height');

    // 5. Right-clicking dynamic running app and choosing pin-running pins it and removes it from dynamic section
    let seenDescriptor = null;
    mockContextAction = (desc) => { seenDescriptor = desc; return 'pin-running'; };
    await js(`document.querySelector('.dock-running-item').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
    await until(`items.some(i => /notepad\\.exe$/i.test(i.target)) && document.querySelectorAll('.dock-running-item').length === 0`, 'pinning dynamic app moves it to pinned items without duplication');
    assert.equal(seenDescriptor?.kind, 'running-app');
    assert.equal(seenDescriptor?.windows?.length, 1);

    // 6. Toggling smart dodge & showRunningApps preferences
    await js(`(() => { const t = document.querySelector('#dodgeWindowToggle'); t.checked = true; t.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await pause(50);
    assert.equal(dodgeChanges.at(-1), true, 'dodgeWindowToggle invokes dock:set-dodge-window');

    // 7. Dock Profiles: create a blank "办公" profile, add a distinct app, switch back via right-click settings menu
    await js(`(() => {
      document.querySelector('#addProfileButton').click();
      document.querySelector('#profileNameInput').value = '办公';
      document.querySelector('#profileCloneToggle').checked = false;
      document.querySelector('#profileForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    })()`);
    await pause(60);
    assert.equal(await js('profileState.list.length'), 2);
    assert.equal(await js('items.length'), 0, 'blank profile starts with 0 pinned items');
    await js(`commitItems([{ id: 'work-app', name: 'WorkApp', target: 'C:\\\\Work\\\\App.exe', color: 'mint', glyph: 'W', pinned: true }]); renderDock();`);
    assert.equal(await js('document.querySelectorAll(".dock-item[data-id]").length'), 1);

    // Switch back to default profile via Settings icon right-click menu
    let settingsMenuDesc = null;
    mockContextAction = (desc) => { settingsMenuDesc = desc; return 'switch-profile:default'; };
    await js(`document.querySelector('#settingsButton').closest('.dock-item').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
    await until(`profileState.activeId === 'default' && items.some(i => i.id === 'vscode')`, 'switched back to default profile via settings context menu');
    assert.equal(settingsMenuDesc?.profiles?.length, 2);

    // 8. Virtual App Groups: create group from right-click menu, move another app in, open popover, eject, and ungroup
    await js(`(() => {
      const grp = createGroup('开发套件', 'vscode');
      if (!grp) throw new Error('createGroup failed');
    })()`);
    await until(`document.querySelectorAll('.dock-group-item').length === 1 && document.querySelectorAll('.dock-group-item .dock-group-cell').length === 4`, 'group rendered with 2x2 tile icon');
    // Group inherits running indicator from its child VS Code
    assert.equal(await js(`document.querySelector('.dock-group-item').classList.contains('is-running')`), true, 'group lights up running indicator when child runs');
    // Click group icon to open popover
    await js(`document.querySelector('.dock-group-item .dock-icon').click()`);
    await until(`!document.querySelector('#groupPopover').hidden && document.querySelectorAll('#groupPopoverGrid .group-app-card').length === 1`, 'group popover opens with child card');
    // Eject child back to main Dock
    await js(`document.querySelector('#groupPopoverGrid .group-app-eject').click()`);
    await until(`items.some(i => i.id === 'vscode') && document.querySelectorAll('#groupPopoverGrid .group-app-card').length === 0`, 'eject returns child to main dock');
    // Move VS Code back into group via right-click context menu action
    const groupId = await js(`items.find(i => i.type === 'group').id`);
    mockContextAction = () => `move-to-group:${groupId}`;
    await js(`document.querySelector('.dock-item[data-id="vscode"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
    await until(`!items.some(i => i.id === 'vscode') && items.find(i => i.id === ${JSON.stringify(groupId)})?.children?.length === 1`, 'right-click move-to-group moves item into group');
    // Ungroup restores child in-place and removes group
    await js(`ungroupItem(${JSON.stringify(groupId)})`);
    await until(`!items.some(i => i.type === 'group') && items.some(i => i.id === 'vscode')`, 'ungroup restores apps cleanly');

    // 9. Three-layer shortcut window matching (wrapper/versioned dir) + slot shortcut skips separators
    mockWindows.push({
      hwnd: '3001', pid: 603, title: 'WeChat',
      exe: 'D:\\Apps\\WeChat\\WeChat.exe', exeKey: 'd:\\apps\\wechat\\wechat.exe',
      appName: 'WeChat', minimized: false, active: false, topmostExternal: false,
    });
    const launchesBeforeWrap = launches.length;
    await js(`(() => {
      resolvedTargetExes.set(targetKey('C:\\\\Desktop\\\\WeChat.lnk'), 'd:\\\\apps\\\\wechat\\\\wechatlauncher.exe');
      commitItems([
        { id: 'vscode', name: 'VS Code', target: 'C:\\\\Desktop\\\\Code.lnk', color: 'blue', glyph: 'V', pinned: true },
        { id: 'sep-slot', type: 'separator', name: '分隔线' },
        { id: 'wechat', name: 'WeChat', target: 'C:\\\\Desktop\\\\WeChat.lnk', color: 'mint', glyph: 'W', pinned: true },
      ]);
      renderDock();
    })()`);
    await js(`refreshOpenWindows(true)`);
    await until(`document.querySelector('.dock-item[data-id="wechat"].is-running') !== null`, 'wrapper launcher .lnk matches sibling main exe in same install dir');
    // Activate slot 1 (2nd pinned app) via global slot shortcut -> skips separator and activates WeChat without launching duplicate
    win.webContents.send('shortcut:activate-slot', 1);
    await pause(80);
    assert.equal(launches.length, launchesBeforeWrap, 'activating wrapper shortcut via slot 1 must focus existing window instead of relaunching');
    assert.deepEqual(windowActions.at(-1), { action: 'activate', hwnd: '3001' });

    // 9b. Tray-hidden app (e.g. WeChat closed via X to system tray): clicking icon invokes reveal-app
    //     and restores the hidden main window instead of calling open-target (which spawns a duplicate login window).
    await js(`(() => {
      commitItems([
        ...items,
        { id: 'tray-wechat', name: 'TrayWeChat', target: 'D:\\\\Apps\\\\TrayWeChat\\\\TrayWeChat.exe', color: 'mint', glyph: 'W', pinned: true },
      ]);
      renderDock();
    })()`);
    const launchesBeforeTrayReveal = launches.length;
    await js(`document.querySelector('.dock-item[data-id="tray-wechat"] .dock-icon').click()`);
    await pause(80);
    assert.equal(launches.length, launchesBeforeTrayReveal, 'tray-hidden app reveal must not call open-target');
    assert.deepEqual(windowActions.at(-1), { action: 'reveal-app', target: 'D:\\Apps\\TrayWeChat\\TrayWeChat.exe' });
    // Shift+click still bypasses reveal-app and launches a new instance directly
    await js(`document.querySelector('.dock-item[data-id="tray-wechat"] .dock-icon').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`);
    await pause(80);
    assert.equal(launches.at(-1), 'D:\\Apps\\TrayWeChat\\TrayWeChat.exe', 'Shift+click still launches new instance');

    // 10. Bilingual UI toggle: switch to en-US and verify live DOM + Dock built-in labels, then restore zh-CN
    await js(`(() => {
      const sel = document.querySelector('#languageSelect');
      sel.value = 'en-US';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await until(`document.documentElement.lang === 'en-US' && document.querySelector('#settingsPanel .panel-header h1').textContent === 'Dock Settings' && document.querySelector('.launcher-dock-item .dock-label').textContent === 'All Apps'`, 'UI translates live to en-US');
    await js(`(() => {
      const sel = document.querySelector('#languageSelect');
      sel.value = 'zh-CN';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await until(`document.documentElement.lang === 'zh-CN' && document.querySelector('#settingsPanel .panel-header h1').textContent === '程序坞设置' && document.querySelector('.launcher-dock-item .dock-label').textContent === '全部应用'`, 'UI restores cleanly to zh-CN');

    // 14. Unread badges & background Shell Flash dot, Liquid Glass preset, wheel window cycling, and All-Displays mode
    mockWindows = [
      {
        hwnd: '3001', pid: 601, title: '(5) VS Code',
        exe: 'C:\\Apps\\VSCode\\Code.exe', exeKey: 'c:\\apps\\vscode\\code.exe',
        appName: 'Visual Studio Code', minimized: false, active: false, topmostExternal: false,
        attention: true, unreadCount: 5,
      },
      {
        hwnd: '3002', pid: 601, title: 'Settings - VS Code',
        exe: 'C:\\Apps\\VSCode\\Code.exe', exeKey: 'c:\\apps\\vscode\\code.exe',
        appName: 'Visual Studio Code', minimized: false, active: true, topmostExternal: true,
        attention: false, unreadCount: 0,
      },
    ];
    mockAttentionExes = ['c:\\apps\\traywechat\\weixin.exe'];
    await js(`commitItems([
      { id: 'vscode', name: 'VS Code', target: 'C:\\\\Desktop\\\\Code.lnk', color: 'blue', glyph: 'V', pinned: true },
      { id: 'wx', name: 'WeChat', target: 'C:\\\\Apps\\\\TrayWeChat\\\\Weixin.exe', color: 'mint', glyph: 'W', pinned: true },
    ]); renderDock(); void refreshOpenWindows(true);`);
    await until(`document.querySelector('.dock-item[data-id="vscode"] .dock-badge')?.textContent === '5'`, 'unread numeric badge renders on Dock icon');
    await until(`document.querySelector('.dock-item[data-id="wx"] .dock-badge.is-dot') !== null`, 'background Shell Flash red dot renders on tray-hidden app');

    // Wheel scroll over multi-window VS Code icon cycles to the next window
    const beforeWheel = windowActions.length;
    await js(`(() => {
      const icon = document.querySelector('.dock-item[data-id="vscode"] .dock-icon');
      icon.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
    })()`);
    await pause(80);
    const wheelAct = windowActions.slice(beforeWheel).find(a => a.action === 'activate');
    assert.ok(wheelAct && wheelAct.hwnd === '3001', 'wheel scroll over multi-window icon cycles to next window');

    // Liquid Glass preset sets optical data-glass-style="liquid" and All-Displays option is selectable
    await js(`document.querySelector('[data-preset="liquid-glass"]').click()`);
    assert.equal(await js(`document.documentElement.dataset.glassStyle`), 'liquid', 'Liquid Glass preset activates optical style');
    assert.equal(await js(`Boolean(document.querySelector('#displayModeSelect option[value="all"]'))`), true, 'All-Displays mode option exists');

    // 16. Vertical side Dock (left & right, scrollable & non-scrollable) keeps icons centered inside glass pill and scrolls smoothly
    const measureSideAlignment = async () => js(`(() => {
      const dock = document.querySelector('#dock');
      const dockRect = dock.getBoundingClientRect();
      const before = getComputedStyle(dock, '::before');
      const glassW = parseFloat(before.width);
      const leftPx = parseFloat(before.left);
      const rightPx = parseFloat(before.right);
      const pos = document.body.dataset.dockPosition;
      const glassLeft = pos === 'right' ? (dockRect.right - rightPx - glassW) : (dockRect.left + leftPx);
      const glassRight = glassLeft + glassW;
      const iconRect = document.querySelector('#dockRow .dock-item').getBoundingClientRect();
      return {
        pos,
        scrollable: document.querySelector('#dockRow').classList.contains('is-scrollable'),
        glassLeft, glassRight, glassCenter: (glassLeft + glassRight) / 2,
        iconLeft: iconRect.left, iconRight: iconRect.right, iconCenter: (iconRect.left + iconRect.right) / 2,
      };
    })()`);
    await js(`(() => {
      const many = Array.from({ length: 18 }, (_, i) => ({
        id: 'side-app-' + i, name: 'App ' + i, target: 'C:\\\\Apps\\\\App' + i + '.exe', color: 'blue', glyph: 'A', pinned: true,
      }));
      commitItems(many);
      settings.dockPosition = 'left';
      applyDockPreferences({ forceLayout: true });
      renderDock();
    })()`);
    await until(`window.innerWidth <= 220 && document.querySelector('#dockRow').classList.contains('is-scrollable') && document.querySelector('#dockRow').scrollHeight > document.querySelector('#dockRow').clientHeight`, 'vertical side dock computes real scrollable overflow');
    await pause(120);
    const leftAlign = await measureSideAlignment();
    assert.ok(
      Math.abs(leftAlign.glassCenter - leftAlign.iconCenter) <= 1.5 && leftAlign.glassLeft < leftAlign.iconLeft && leftAlign.glassRight > leftAlign.iconRight,
      `left scrollable dock glass pill misaligned with icons: ${JSON.stringify(leftAlign)}`
    );
    await js(`(() => {
      const row = document.querySelector('#dockRow');
      row.dispatchEvent(new WheelEvent('wheel', { deltaY: 160, bubbles: true, cancelable: true }));
    })()`);
    assert.ok(await js(`document.querySelector('#dockRow').scrollTop > 0`), 'mouse wheel scrolls vertical side dock smoothly');
    await js(`settings.dockPosition = 'right'; applyDockPreferences({ forceLayout: true }); renderDock();`);
    await until(`window.innerWidth <= 220 && document.body.dataset.dockPosition === 'right' && document.querySelector('#dockRow').classList.contains('is-scrollable')`, 'right vertical side dock switches cleanly');
    await pause(120);
    const rightAlign = await measureSideAlignment();
    assert.ok(
      Math.abs(rightAlign.glassCenter - rightAlign.iconCenter) <= 1.5 && rightAlign.glassLeft < rightAlign.iconLeft && rightAlign.glassRight > rightAlign.iconRight,
      `right scrollable dock glass pill misaligned with icons: ${JSON.stringify(rightAlign)}`
    );
    // Also verify compact iconSize (44px) non-scrollable left/right alignment
    await js(`(() => {
      commitItems([
        { id: 'c1', name: 'A', target: 'C:\\\\Apps\\\\A.exe', color: 'blue', glyph: 'A', pinned: true },
        { id: 'c2', name: 'B', target: 'C:\\\\Apps\\\\B.exe', color: 'mint', glyph: 'B', pinned: true },
      ]);
      settings.iconSize = 44;
      settings.dockPosition = 'left';
      applyDockPreferences({ forceLayout: true });
      renderDock();
    })()`);
    await pause(120);
    const compactLeft = await measureSideAlignment();
    assert.ok(
      Math.abs(compactLeft.glassCenter - compactLeft.iconCenter) <= 1.5 && compactLeft.glassLeft < compactLeft.iconLeft && compactLeft.glassRight > compactLeft.iconRight,
      `compact left dock misaligned: ${JSON.stringify(compactLeft)}`
    );
    await js(`settings.iconSize = 64; settings.dockPosition = 'bottom'; applyDockPreferences({ forceLayout: true }); renderDock();`);

    // 16. v0.18.0 + v0.19.0: Hover window card quick snap/pin, multi-window Tile & Focus mode + Auto-Profile switch
    mockWindows = [
      {
        hwnd: '5001', pid: 701, title: 'index.ts - Visual Studio Code',
        exe: 'C:\\Apps\\VSCode\\Code.exe', exeKey: 'c:\\apps\\vscode\\code.exe',
        appName: 'Visual Studio Code', minimized: false, active: true, topmostExternal: true, topmost: false,
      },
      {
        hwnd: '5002', pid: 701, title: 'app.js - Visual Studio Code',
        exe: 'C:\\Apps\\VSCode\\Code.exe', exeKey: 'c:\\apps\\vscode\\code.exe',
        appName: 'Visual Studio Code', minimized: false, active: false, topmostExternal: false, topmost: false,
      },
    ];
    await js(`commitItems([
      { id: 'vscode', name: 'VS Code', target: 'C:\\\\Desktop\\\\Code.lnk', color: 'blue', glyph: 'V', pinned: true },
    ]); renderDock(); void refreshOpenWindows(true);`);
    await until(`document.querySelector('.dock-item[data-id="vscode"].is-running') !== null`, 'vscode running ready for auto-profile test');

    // Auto-Profile switches automatically when foreground window matches profile matchApps rule
    await js(`(() => {
      profileState = {
        activeId: 'default',
        list: [
          { id: 'default', name: '默认', items },
          { id: 'dev-auto', name: '开发', matchApps: 'code, cursor', items: [{ id: 'dev-term', name: '终端', target: 'C:\\\\Windows\\\\wt.exe', color: 'slate', glyph: 'T', pinned: true }] },
        ],
      };
      settings.autoProfileSwitch = true;
      lastManualProfileSwitchAt = 0;
    })()`);
    await js(`void refreshOpenWindows(true)`);
    await until(`profileState.activeId === 'dev-auto' && items.some(i => i.id === 'dev-term')`, 'auto-profile switches Dock when foreground app matches rule');

    console.log('Windows UI passed: .lnk window matching, click focus/cycle, Shift+click new instance, dynamic unpinned running section, no hover window popover, pin-from-running, smart dodge toggle, Dock Profiles & Auto-Profile, Virtual App Groups, bilingual i18n, badges, Liquid Glass, wheel cycle & side scroll.');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
