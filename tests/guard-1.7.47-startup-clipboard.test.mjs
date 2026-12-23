import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const main = fs.readFileSync(path.join(root, 'electron/main.cjs'), 'utf8');
const hw = fs.readFileSync(path.join(root, 'electron/hardwareId.cjs'), 'utf8');

// Clipboard: handler must take (_event, text), never event-as-data.
assert.match(main, /handle\('write-clipboard-text', \(_event, text\)/);
assert.doesNotMatch(main, /handle\('write-clipboard-text', \(text\)/);
// No handle() handler may name its first param as data-like without event first.
for (const m of main.matchAll(/handle\('([^']+)', \((text|data|payload|value|code)\)/g)) {
  assert.fail(`handler ${m[1]} receives event as ${m[2]}`);
}
// Window-first: loading page shown, integrity deferred to boot steps after createWindow.
const whenReady = main.slice(main.indexOf('app.whenReady()'));
assert.ok(whenReady.indexOf('createWindow()') < whenReady.indexOf('runBootIntegrityCheck()'),
  'window must be created before integrity check');
assert.ok(whenReady.indexOf('createWindow()') < whenReady.indexOf('evaluateBootLicenseState()'),
  'window must be created before license evaluation');
assert.match(main, /loading\.html/);
assert.ok(fs.existsSync(path.join(root, 'electron/loading.html')));
// Hardware: async + disk cache + shorter timeout.
assert.match(hw, /resolveAsync/);
assert.match(hw, /configureCachePath/);
assert.doesNotMatch(hw, /timeout: 8000/);
// Startup timings persisted + in diagnostics report.
assert.match(main, /startup-timings\.json/);
assert.match(main, /startupTimingsMs/);
// Version: derived from package.json (never a stale hardcoded release);
// this guard's fixes landed in 1.7.47, so the tree must be at least that.
const pkgVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
assert.match(pkgVersion, /^\d+\.\d+\.\d+$/, `package.json version is semver: ${pkgVersion}`);
const verParts = (v) => v.split('.').map(Number);
const [pa, pb, pc] = verParts(pkgVersion);
assert.ok(pa > 1 || (pa === 1 && (pb > 7 || (pb === 7 && pc >= 47))),
  `package.json version ${pkgVersion} >= 1.7.47 (guard floor)`);
console.log('guard-1.7.47-startup-clipboard: PASS');
