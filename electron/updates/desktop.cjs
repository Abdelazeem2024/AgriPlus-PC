'use strict';
const { app, ipcMain, net, powerMonitor, Notification } = require('electron');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { createController } = require('./controller.cjs');
const { SignedNsisUpdater } = require('./updater.cjs');
const pem = require('./trust.cjs');
function startDesktopUpdates(getWindow, safeToClose, trustedUpdateBoot, backupBeforeInstall) {
  const enabled = trustedUpdateBoot === true && app.isPackaged && process.platform === 'win32' && process.arch === 'x64';
  const win = () => {
    const w = getWindow();
    return w && !w.isDestroyed() ? w : null;
  };
  const allowed = (ev) => {
    const wc = win()?.webContents;
    if (!enabled || !wc || ev.sender !== wc || ev.senderFrame !== wc.mainFrame) return false;
    try { return path.resolve(fileURLToPath(ev.senderFrame.url)) === path.resolve(app.getAppPath(), 'dist', 'index.html'); }
    catch { return false; }
  };
  const send = (channel, value) => win()?.webContents.send(channel, value);
  async function prepareInstall() {
    if (!(await safeToClose())) return false;
    // R-150: نسخة قاعدة قبل التثبيت — فشلها يوقف التثبيت لا يمر صامتًا.
    if (typeof backupBeforeInstall === 'function') {
      try { if (!(await backupBeforeInstall())) return false; } catch { return false; }
    }
    return new Promise((resolve) => {
      const wc = win()?.webContents;
      if (!wc) return resolve(false);
      const token = randomUUID();
      const done = (ok) => { clearTimeout(timer); ipcMain.off('agri-update:flush-result', result); resolve(ok); };
      const result = (ev, t, ok) => {
        if (!allowed(ev) || ev.sender !== wc || t !== token) return;
        done(ok === true);
      };
      const timer = setTimeout(() => done(false), 15_000);
      ipcMain.on('agri-update:flush-result', result);
      try { wc.send('agri-update:flush', token); } catch { done(false); }
    });
  }
  const controller = createController({ appVersion: app.getVersion(), pem: enabled ? pem : null,
    statePath: path.join(app.getPath('userData'), 'desktop-update-state.json'),
    send: (state) => {
      send('agri-update:state', state);
      if (state && state.banner && state.phase === 'available' && state.version && Notification && Notification.isSupported()) {
        // M32: إشعار ويندوز مرة واحدة لكل نسخة، محفوظاً بين التشغيلات.
        try {
          const notifiedPath = path.join(app.getPath('userData'), 'update-notified-version.txt');
          let notified = '';
          try { notified = fs.readFileSync(notifiedPath, 'utf8').trim(); } catch { notified = ''; }
          if (notified !== String(state.version)) {
            new Notification({ title: 'Agri Plus', body: 'يوجد تحديث، هل تريد التحديث الآن؟' }).show();
            fs.writeFileSync(notifiedPath, String(state.version));
          }
        } catch { /* إشعار */ }
      }
    }, online: () => net.isOnline(), prepareInstall,
    // «موافق» في الواجهة هي الموافقة الوحيدة: تنزيل وتثبيت مباشرة بلا حوار تاني.
    // حماية الشغل غير المحفوظ في prepareInstall (flush + نسخة قبل التثبيت) زي ما هي.
    confirmInstall: async () => true,
    makeUpdater: (key, version, retired) => new SignedNsisUpdater(key, version, retired) });
  const handlers = { state: 'snapshot', check: 'check', dismiss: 'dismiss', download: 'download', install: 'install', approve: 'approve' };
  for (const [channel, action] of Object.entries(handlers)) {
    ipcMain.handle(`agri-update:${channel}`, (ev) => {
      if (!allowed(ev)) return { phase: 'disabled' };
      return controller[action]?.(channel === 'check' ? 'manual' : undefined) ?? controller.snapshot();
    });
  }
  ipcMain.handle('agri-update:set-auto', (ev, enabled) => {
    if (!allowed(ev)) return { phase: 'disabled' };
    return controller.setAutoUpdate?.(enabled === true) ?? controller.snapshot();
  });
  ipcMain.on('agri-update:online', (ev) => { if (allowed(ev)) void controller.check?.('reconnected'); });
  powerMonitor.on('resume', () => { void controller.check?.('reconnected'); });
  app.once('will-quit', () => controller.stop?.());
  void controller.check?.('startup');
}
module.exports = { startDesktopUpdates };
