'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { publicKey } = require('../electron/updates/manifest.cjs');
const root = path.resolve(__dirname, '..');
const privateHeader = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
const privateEd25519DerPrefix = Buffer.from('302e020100300506032b657004220420', 'hex');
const privateExtension = /\.(?:key|pfx|p12|jks|keystore|ppk)$/i;
function scan(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.name === '.git' || item.name === 'node_modules') continue;
    const file = path.join(dir, item.name);
    if (item.isSymbolicLink()) throw new Error(`Unexpected symlink: ${path.relative(root, file)}`);
    if (item.isDirectory()) { scan(file); continue; }
    const bytes = fs.readFileSync(file), body = bytes.toString('latin1');
    const pem = privateHeader.test(body) || privateHeader.test(body.replaceAll('\0', ''));
    if (privateExtension.test(item.name) || pem || bytes.includes(privateEd25519DerPrefix) || body.includes(privateEd25519DerPrefix.toString('base64').slice(0, -2))) {
      throw new Error(`Prohibited key material: ${path.relative(root, file)}`);
    }
  }
}
scan(root);
// Parse static canonical source as data; never execute a modified trust module in CI.
const source = fs.readFileSync(path.join(root, 'electron/updates/trust.cjs'), 'utf8').replaceAll('\r\n', '\n');
const exact = /^'use strict';\n\/\/ Public Ed25519 key for Agri Plus updates; this is not a license key\.\nmodule\.exports = ("[^"\n]*"|null);\n$/;
const m = source.match(exact);
if (!m || m[0] !== source) throw new Error('Public update key is missing or the trust file is not in its exact generated form. Run scripts/inject-update-pubkey.cjs.');
const embedded = JSON.parse(m[1]);
if (embedded === null) {
  if (process.env.AGRI_REQUIRE_UPDATE_KEY === '1' || process.argv.includes('--require')) throw new Error('Public update key is missing: AGRI_UPDATE_PUBKEY_HEX is not set for this release build.');
  console.warn('Update channel disabled (no AGRI_UPDATE_PUBKEY_HEX); no private-key material found.');
} else {
  const key = publicKey(embedded);
  const { licenseHex } = require('./inject-update-pubkey.cjs');
  const der = key.export({ type: 'spki', format: 'der' });
  if (der.subarray(der.length - 32).toString('hex') === licenseHex()) throw new Error('Update trust key must not be the license key.');
  console.log('Canonical separate public update key verified; no supported private-key file or PEM block found.');
}
