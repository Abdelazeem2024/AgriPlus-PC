'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPairSync } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-update-key-check-'));
try {
  for (const n of ['scripts/update-key-gate.cjs','scripts/update-release.cjs','scripts/inject-update-pubkey.cjs','electron/updates/manifest.cjs','electron/updates/trust.cjs']) {
    const dest = path.join(tmp, n);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', n), dest);
  }
  const node = (script, ...args) => spawnSync(process.execPath, [path.join(tmp, 'scripts', script), ...args], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
  const gate = () => node('update-key-gate.cjs');
  const publicFile = path.join(tmp, 'public.pem');
  const trust = path.join(tmp, 'electron/updates/trust.cjs');
  // الحارس بيقيس «الشجرة من غير مفتاح» — والشجرة الحقيقية فيها مفتاح عام شرعي مثبَّت، فنسخة
  // المرآة بتبدأ من الحالة الافتراضية (`null`) زي ما الأداة بتسيبها قبل التضمين. من غير ده
  // الفحص الأول بيقيس وجود المفتاح في الشجرة بدل ما يقيس رفض المفتاح الغائب.
  fs.writeFileSync(trust, "'use strict';\n// Public Ed25519 key for Agri Plus updates; this is not a license key.\nmodule.exports = null;\n");
  assert.equal(gate().status, 0, 'Default null disables the channel safely for non-release builds.');
  assert.equal(node('update-key-gate.cjs', '--require').status, 1, 'Release gate requires a real key.');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  fs.copyFileSync(path.join(__dirname, '..', 'package.json'), path.join(tmp, 'package.json'));
  const build = spawnSync(npm, ['run', 'electron:build:win'], { cwd: tmp, encoding: 'utf8', shell: process.platform === 'win32' });
  assert.equal(build.status, 1);
  assert.match(build.stderr, /Public update key is missing/);
  assert.doesNotMatch(build.stdout, /^> [^\n ]+ verify:assets$/m);
  fs.writeFileSync(publicFile, generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' }));
  assert.equal(node('update-release.cjs', 'embed', publicFile).status, 0);
  assert.equal(gate().status, 0);
  fs.appendFileSync(trust, '// extra\n');
  assert.equal(gate().status, 1, 'Trailing source fails static validation.');
  assert.equal(node('update-release.cjs', 'embed', publicFile).status, 0);
  fs.writeFileSync(path.join(tmp, 'innocent.txt'), `-----BEGIN ${'PRIVATE'} KEY-----\nfixture marker\n`);
  assert.equal(gate().status, 1, 'Even a private block in an unrelated file blocks the build.');
  fs.unlinkSync(path.join(tmp, 'innocent.txt'));
  fs.writeFileSync(path.join(tmp, 'innocent.bin'), generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }));
  assert.equal(gate().status, 1, 'DER key without a known filename is rejected.');
  assert.equal(node('update-release.cjs', 'keygen', path.join(tmp,'private.pem'), path.join(tmp,'another.pem')).status, 1);
  assert.equal(fs.existsSync(path.join(tmp,'private.pem')), false);
  console.log('PASS: null trust is a build error; canonical key passes; trailing trust source, private blocks and Ed25519 DER material rejected.');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
