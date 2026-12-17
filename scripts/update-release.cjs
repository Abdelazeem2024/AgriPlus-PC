'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createPrivateKey, createPublicKey, generateKeyPairSync, sign } = require('node:crypto');
const { DOMAIN, installerUrl, compareVersion, versionFloor, validThrough, publicKey, validate, readSigned, digestFile } = require('../electron/updates/manifest.cjs');
const root = fs.realpathSync(path.join(__dirname, '..'));
const trust = path.join(root, 'electron/updates/trust.cjs');
const [mode, ...args] = process.argv.slice(2);
function separate(file) {
  const full = path.resolve(file);
  const parent = fs.realpathSync(path.dirname(full));
  const real = fs.existsSync(full) ? fs.realpathSync(full) : path.join(parent, path.basename(full));
  const rel = path.relative(root, real);
  if (!rel || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))) throw new Error('Private key path must be outside the project.');
  return real;
}
function readPrivate(file) {
  // AGP-080 (قرار المالك ١٥ ديسمبر): المفتاح الخاص ما يتقريش نص صريح من ملف PEM. لازم يكون
  // مختوم على الجهاز (DPAPI) — نسخ الملف لجهاز تاني ما بيفكّش. الرسالة بتسمّي السبب والإجراء.
  const keyStore = require('./update-key-store.cjs');
  const store = keyStore.createKeyStore();
  const realFile = separate(file);
  const pemText = store.openFromFile(realFile);
  const key = createPrivateKey(pemText);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 update key.');
  return key;
}
function requireFullProject() {
  // A copy of this tool dropped inside the phone bundle must not pretend to be the PC build tool.
  if (!fs.existsSync(path.join(root, 'package.json')) || !fs.existsSync(trust)) throw new Error('الأداة دي منقولة لوحدها: أزرار الكمبيوتر محتاجة شجرة البرنامج الكاملة. زرار «حط المفتاح العام في نسخة الهاتف» شغّال هنا عادي.');
}
function requireMatchingTrust(key) {
  if (!fs.existsSync(trust)) throw new Error('الأداة دي منقولة لوحدها: أزرار الكمبيوتر محتاجة شجرة البرنامج الكاملة (فيها electron/updates/trust.cjs). زرار نسخة الهاتف شغّال هنا عادي.');
  const embedded = require(trust);
  const expected = publicKey(embedded).export({ type: 'spki', format: 'der' });
  const actual = createPublicKey(key).export({ type: 'spki', format: 'der' });
  if (!expected.equals(actual)) throw new Error('Private key does not match the public key embedded in this source.');
}
function version(v) { compareVersion(v, v); return v; }
function outputManifest(key, p, out) {
  const stamp = new Date().toISOString();
  const full = validate({ ...p, issuedAt: stamp, expiresAt: validThrough(stamp) }, Date.now());
  const data = Buffer.from(JSON.stringify(full));
  const env = { payload: data.toString('base64url'), signature: sign(null, Buffer.concat([DOMAIN, data]), key).toString('base64url') };
  const raw = Buffer.from(JSON.stringify(env) + '\n');
  readSigned(raw, createPublicKey(key));
  fs.writeFileSync(out, raw, { flag: 'wx' });
  console.log(`Manifest written: ${out}`);
}
try {
  if (mode === 'keygen' && args.length === 2) {
    const [privateFile, publicFile] = args;
    const outside = separate(privateFile);
    if (fs.existsSync(outside) || fs.existsSync(publicFile) || path.resolve(publicFile) === outside) throw new Error('Choose new output filenames; files are never overwritten.');
    // AGP-080 (مقاس المشرف ١١:٢١): المفتاح الخاص كان بيتصدّر pkcs8/pem **بلا تشفير** — أي حد
    // يقرا الملف يوقّع تحديثات مقبولة. لازم كلمة سر: `AGRI_UPDATE_KEY_PASSPHRASE`.
    const passphrase = String(process.env.AGRI_UPDATE_KEY_PASSPHRASE || '');
    if (passphrase.length < 12) {
      throw new Error('مفتاح التحديث الخاص ما يتصدّرش بلا تشفير. حدّد AGRI_UPDATE_KEY_PASSPHRASE (١٢ حرف على الأقل) ثم أعد الأمر.');
    }
    const p = generateKeyPairSync('ed25519');
    const encrypted = p.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase });
    if (!/ENCRYPTED/.test(String(encrypted))) throw new Error('التصدير طلع بلا تشفير — وقفنا بدل ما نكتب مفتاح خام.');
    fs.writeFileSync(outside, encrypted, { flag: 'wx', mode: 0o600 });
    fs.writeFileSync(publicFile, p.publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx', mode: 0o644 });
    console.log('Key pair created. Keep the private file offline; copy only the public file to the build process.');
  } else if (mode === 'embed' && args.length === 1) {
    requireFullProject();
    const supplied = fs.readFileSync(args[0], 'utf8');
    const pem = publicKey(supplied).export({ type: 'spki', format: 'pem' });
    const current = require(trust);
    if (current != null && publicKey(current).export({ type: 'spki', format: 'pem' }) !== pem) throw new Error('Refusing to replace the existing trust key.');
    fs.writeFileSync(trust, `'use strict';\n// Public Ed25519 key for Agri Plus updates; this is not a license key.\nmodule.exports = ${JSON.stringify(pem)};\n`);
    console.log('Public key embedded. Rebuild to apply.');
  } else if (mode === 'sign' && args.length === 5) {
    requireFullProject();
    const [privateFile, binary, releaseVersion, tag, out] = args;
    const key = readPrivate(privateFile);
    requireMatchingTrust(key);
    const p = { schema: 1, product: 'com.agriplus.app', platform: 'win32', arch: 'x64', channel: 'stable', version: version(releaseVersion),
      sequence: versionFloor(releaseVersion), tag, url: installerUrl(tag), ...digestFile(binary) };
    const { execFileSync } = require('node:child_process');
    if (process.platform !== 'win32') throw new Error('Signing release installers requires Windows file version verification.');
    execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      '$v = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:AGRI_SIGN_INPUT); if ($v.ProductName -cne "Agri Plus" -or $v.ProductVersion -cne $env:AGRI_SIGN_VERSION) { exit 3 }'],
      { env: { ...process.env, AGRI_SIGN_INPUT: path.resolve(binary), AGRI_SIGN_VERSION: releaseVersion }, windowsHide: true, stdio: 'ignore' });
    if (JSON.stringify(digestFile(binary)) !== JSON.stringify({ size: p.size, sha512: p.sha512 })) {
      throw new Error('Installer changed during signing.');
    }
    outputManifest(key, p, out);
  } else if (mode === 'renew' && args.length === 3) {
    requireFullProject();
    const [privateFile, oldFile, out] = args;
    const key = readPrivate(privateFile);
    requireMatchingTrust(key);
    const raw = fs.readFileSync(oldFile);
    // Authenticate expired metadata at its issue time. No URLs or hashes are edited.
    if (raw.length > 32768) throw new Error('Manifest too large.');
    const envelope = JSON.parse(raw.toString('utf8'));
    const old = JSON.parse(Buffer.from(envelope.payload, 'base64url').toString('utf8'));
    const verified = readSigned(raw, createPublicKey(key), Date.parse(old.issuedAt));
    outputManifest(key, { ...verified, sequence: verified.sequence + 1 }, out);
  } else if (mode === 'pubkey-hex' && args.length === 2) {
    // One key for both builds: the phone tree reads the same public key the PC updater trusts.
    const [publicFile, treeDir] = args;
    const key = publicKey(fs.readFileSync(publicFile, 'utf8'));
    const tree = fs.realpathSync(path.resolve(treeDir));
    const publicDir = path.join(tree, 'public');
    const pkg = path.join(tree, 'package.json');
    if (!fs.existsSync(pkg) || !fs.statSync(pkg).isFile()) throw new Error('المجلد المختار مش شجرة تطبيق: مفيش package.json جواه.');
    if (!fs.existsSync(publicDir) || !fs.statSync(publicDir).isDirectory()) throw new Error('المجلد المختار مفيهوش مجلد public.');
    const raw = Buffer.from(key.export({ type: 'spki', format: 'der' })).subarray(-32);
    const hex = raw.toString('hex');
    if (hex.length !== 64) throw new Error('طول المفتاح غلط — مش Ed25519.');
    const target = path.join(publicDir, 'update-pubkey.txt');
    if (fs.existsSync(target)) {
      const existing = fs.readFileSync(target, 'utf8').trim().toLowerCase();
      if (existing !== hex) throw new Error('نسخة الهاتف فيها مفتاح تاني بالفعل. لو عايز تبدّله، امسح public/update-pubkey.txt بنفسك الأول.');
    }
    fs.writeFileSync(target, hex + '\n');
    console.log(`Public key written: ${target}`);
  } else {
    throw new Error('Usage: keygen <private-outside-project.pem> <public.pem> | embed <public.pem> | pubkey-hex <public.pem> <phone-tree> | sign <private.pem> <Setup.exe> <version> <tag> <new.json> | renew <private.pem> <old.json> <new.json>');
  }
} catch (e) { console.error(e.message); process.exitCode = 1; }
