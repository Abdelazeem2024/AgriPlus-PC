'use strict';
/**
 * N2: مفتاح ثقة التحديث منفصل تمامًا عن مفتاح الترخيص.
 * المصدر الوحيد: متغير بناء AGRI_UPDATE_PUBKEY_HEX (64 hex = مفتاح Ed25519 العام الخام).
 * المفتاح الخاص يبقى على جهاز المالك ويوقّع البيان محليًا — لا يدخل GitHub أبدًا.
 * غياب المتغير = قناة تحديث معطّلة بأمان (trust=null)، لا رجوع لمفتاح الترخيص.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const trustFile = path.join(root, 'electron/updates/trust.cjs');
const pubFile = path.join(root, 'electron/update-pubkey.txt');

function pemFromHex(hex) {
  const clean = String(hex || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) throw new Error('AGRI_UPDATE_PUBKEY_HEX لازم يكون 64 حرف hex (مفتاح Ed25519 عام خام).');
  const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(clean, 'hex')]);
  const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('AGRI_UPDATE_PUBKEY_HEX مش مفتاح Ed25519.');
  return { hex: clean, pem: key.export({ type: 'spki', format: 'pem' }).toString().replace(/\r\n/g, '\n') };
}
function licenseHex() {
  try {
    const src = fs.readFileSync(path.join(root, 'electron/license.cjs'), 'utf8');
    const m = src.match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/);
    if (!m) return '';
    const der = crypto.createPublicKey(m[0]).export({ type: 'spki', format: 'der' });
    return der.subarray(der.length - 32).toString('hex');
  } catch { return ''; }
}
function writeTrust(pem) {
  const body = "'use strict';\n// Public Ed25519 key for Agri Plus updates; this is not a license key.\nmodule.exports = "
    + (pem ? JSON.stringify(pem) : 'null') + ';\n';
  fs.writeFileSync(trustFile, body, 'utf8');
}
function main() {
  const hex = process.env.AGRI_UPDATE_PUBKEY_HEX;
  if (!hex || !String(hex).trim()) {
    if (process.env.AGRI_REQUIRE_UPDATE_KEY === '1') {
      throw new Error('AGRI_UPDATE_PUBKEY_HEX غير مضبوط — بناء الإصدار بلا مفتاح تحديث منفصل مرفوض. اضبطه من متغيرات GitHub (vars) بالمفتاح العام فقط.');
    }
    writeTrust(null);
    fs.writeFileSync(pubFile, '', 'utf8');
    console.warn('⚠ AGRI_UPDATE_PUBKEY_HEX غير مضبوط: قناة التحديث معطّلة في هذا البناء (لا مفتاح ترخيص بديلًا).');
    return;
  }
  const { hex: clean, pem } = pemFromHex(hex);
  if (clean === licenseHex()) throw new Error('مفتاح التحديث هو مفتاح الترخيص نفسه — مرفوض. ولّد زوج مفاتيح تحديث منفصل على جهاز المالك.');
  writeTrust(pem);
  fs.writeFileSync(pubFile, pem, 'utf8');
  console.log('✔ مفتاح تحديث منفصل مضمّن من AGRI_UPDATE_PUBKEY_HEX (عام فقط).');
}
if (require.main === module) main();
module.exports = { pemFromHex, licenseHex };
