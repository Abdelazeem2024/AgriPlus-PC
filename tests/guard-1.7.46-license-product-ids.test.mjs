import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const license = require('../electron/license.cjs');

const payload = (productId) => ({
  productId,
  machineId: 'MACHINE-TEST',
  type: 'PERM',
  expiry: 'PERM',
  firstActivation: '20261221',
  reissueCount: 0,
  issuedAt: '20261221',
});

assert.deepEqual(license.ACCEPTED_PRODUCT_IDS, ['PROD-001', 'PROD-002']);
assert.equal(license.evaluatePayload(payload('PROD-001'), 'MACHINE-TEST', true).valid, true);
assert.equal(license.evaluatePayload(payload('PROD-002'), 'MACHINE-TEST', true).valid, true);
assert.equal(license.evaluatePayload(payload('PROD-003'), 'MACHINE-TEST', true).valid, false);
assert.equal(license.evaluatePayload(payload('PROD-001'), 'OTHER-MACHINE', true).valid, false);
assert.equal(license.evaluatePayload(payload('PROD-001'), 'MACHINE-TEST', false).valid, false);

const licenseState = require('../electron/licenseState.cjs');
const day = 24 * 60 * 60 * 1000;
const start = Date.UTC(2026, 0, 1);
assert.equal(licenseState.trialExpiredAt(new Date(start).toISOString(), start + 30 * day - 1), false);
assert.equal(licenseState.trialExpiredAt(new Date(start).toISOString(), start + 30 * day), true);

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
assert.match(app, /gateLocked && location\.pathname !== '\/settings'/);
assert.doesNotMatch(app, /location\.pathname !== '\/reports'/);
assert.match(app, /trialExpiredLock\(/);

const settings = readFileSync(new URL('../src/pages/Settings.tsx', import.meta.url), 'utf8');
assert.match(settings, /writeClipboardText\?\.\(value\)/);
assert.match(settings, /data-machine-id-copy="1"/);
assert.match(settings, /data-machine-message="1"/);
assert.match(settings, /data-clipboard-feedback="1"/);

const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
assert.match(main, /handle\('write-clipboard-text'/);
assert.match(main, /clipboard\.writeText\(value\)/);
assert.match(preload, /writeClipboardText: \(text\) => ipcRenderer\.invoke\('write-clipboard-text', text\)/);

const sidebar = readFileSync(new URL('../src/components/Sidebar.tsx', import.meta.url), 'utf8');
assert.match(sidebar, /الإصدار \{APP_VERSION\}/);
assert.doesNotMatch(sidebar, /BUILD_ID|data-build-id/);

const dashboard = readFileSync(new URL('../src/pages/Dashboard.tsx', import.meta.url), 'utf8');
const topBar = readFileSync(new URL('../src/components/TopBar.tsx', import.meta.url), 'utf8');
assert.doesNotMatch(dashboard, /licenseBadge|data-trial-countdown/);
assert.match(topBar, /licenseBadge\(/);

console.log('guard-1.7.46-license-product-ids: OK');
