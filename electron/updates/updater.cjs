'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { NsisUpdater } = require('electron-updater');
const { downloadInstaller } = require('./feed.cjs');
const { INSTALLER, compareVersion, versionFloor, verifyFile, fail } = require('./manifest.cjs');
const { RETIRED, readSignedWithRing } = require('./trustRing.cjs');

// Only the application-owned signed provider can supply UpdateInfo. Default
// network redirects and fallback installation paths are intentionally unused.
class SignedNsisUpdater extends NsisUpdater {
  constructor(key, appVersion, retiredKeys = RETIRED) {
    super();
    this.key = key;
    this.retiredKeys = retiredKeys;
    this.appVersion = appVersion;
    this.autoDownload = false;
    this.autoInstallOnAppQuit = false;
    this.allowDowngrade = false;
    this.disableDifferentialDownload = true;
    this.disableWebInstaller = true;
    this.logger = null;
  }
  get installerPath() { return this.verifiedPath ?? null; }
  readOffer() {
    if (!this.offer) fail('NO_APPROVED_UPDATE');
    // نفس قايمة المفاتيح اللي الكنترولر بيقبل بيها: بيان موقّع بمفتاح قديم لسه في مدته بيتنزّل عادي.
    const p = readSignedWithRing(this.offer, Date.now(), { current: this.key, retired: this.retiredKeys }).payload;
    if (p.sequence < versionFloor(this.appVersion) || compareVersion(p.version, this.appVersion) <= 0) fail('NOT_NEWER');
    return p;
  }
  async getUpdateInfoAndProvider() {
    const p = this.readOffer();
    const file = { url: p.url, size: p.size, sha512: p.sha512 };
    return {
      info: { version: p.version, files: [file], path: file.url, sha512: file.sha512, releaseDate: p.issuedAt },
      provider: { fileExtraDownloadHeaders: null, resolveFiles: () => [{ url: new URL(p.url), info: file }] },
    };
  }
  hasVerifiedInstaller(p) {
    if (!p || !this.verifiedPath) return false;
    try { verifyFile(this.verifiedPath, p); return true; } catch { return false; }
  }
  async downloadApproved(raw) {
    this.offer = Buffer.from(raw);
    if (!(await this.checkForUpdates())?.isUpdateAvailable) fail('NOT_NEWER');
    this.verifiedPath = null;
    const p = this.readOffer();
    const cache = path.join(this.app.userDataPath, 'verified-update-cache');
    fs.mkdirSync(cache, { mode: 0o700, recursive: true });
    if (!fs.lstatSync(cache).isDirectory()) fail('INVALID_UPDATE_CACHE');
    const fingerprint = createHash('sha256').update(p.sha512).digest('hex');
    const folder = path.join(cache, fingerprint);
    const target = path.join(folder, INSTALLER);
    try {
      if (fs.lstatSync(folder).isDirectory()) {
        verifyFile(target, p);
        this.verifiedPath = target;
        return;
      }
      fail('INVALID_UPDATE_CACHE');
    } catch (e) {
      if (e.code === 'INVALID_UPDATE_CACHE') throw e;
      if (fs.existsSync(folder)) fs.rmSync(folder, { recursive: true, force: true });
    }
    try {
      const st = fs.statfsSync(cache);
      if (Number(st.bavail) * Number(st.bsize) < p.size * 2) fail('DISK_SPACE');
    } catch (e) { if (e && e.code === 'DISK_SPACE') throw e; }
    const stage = fs.mkdtempSync(path.join(cache, 'partial-'));
    const installer = path.join(stage, INSTALLER);
    try {
      await downloadInstaller(p, installer, percent => this.emit('download-progress', { percent }));
      verifyFile(installer, this.readOffer());
      if (fs.existsSync(folder)) fs.rmSync(folder, { recursive: true, force: true });
      fs.renameSync(stage, folder);
      this.verifiedPath = target;
      for (const e of fs.readdirSync(cache, { withFileTypes: true })) {
        if (e.isDirectory() && /^[a-f0-9]{64}$/.test(e.name) && e.name !== fingerprint) {
          try { fs.rmSync(path.join(cache, e.name), { recursive: true, force: true }); } catch { /* old cached update */ }
        }
      }
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  }

  quitAndInstallAuthorized() {
    this.permitInstall = true;
    try { this.quitAndInstall(false, true); }
    finally { this.permitInstall = false; }
  }
  // Bypass built-in BaseUpdater.install, which expects its own on-disk cache and
  // may fall back to a second launcher. Leave exactly one launch path.
  install() {
    try { return this.doInstall(); }
    catch (e) { this.dispatchError(e); return false; }
  }
  doInstall() {
    if (!this.permitInstall || !this.installerPath) fail('INSTALL_NOT_AUTHORIZED');
    const p = this.readOffer();
    verifyFile(this.installerPath, p);
    // PowerShell's FileShare.Read holds the actual file locked against replacement
    // while checking its digest/version and until the OS starts the same image.
    // Read the shipped script from ASAR without unpacking it to a mutable file.
    const script = fs.readFileSync(path.join(__dirname, 'install-locked.ps1'), 'utf8');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const systemRoot = /^[A-Za-z]:\\Windows$/i.test(String(process.env.SystemRoot || '')) ? process.env.SystemRoot : 'C:\\Windows';
    const shell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const helper = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true, stdio: 'ignore', env: { SystemRoot: systemRoot, AGRI_INSTALL_FILE: this.installerPath,
        AGRI_INSTALL_SHA512: p.sha512, AGRI_INSTALL_SIZE: String(p.size), AGRI_INSTALL_VERSION: p.version },
    });
    const timer = setTimeout(() => { helper.kill(); }, 120_000);
    let completed = false;
    const finish = (code) => {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      if (code === 0) this.app.quit();
      else this.dispatchError(new Error('VERIFIED_LAUNCH_FAILED'));
    };
    helper.once('error', () => finish(1));
    helper.once('exit', code => finish(code));
    return false; // Only an acknowledged helper success can close the application.
  }
}
module.exports = { SignedNsisUpdater };
