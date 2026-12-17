/**
 * حارس: ورق الفاتورة ما يقولش «مدفوع» لتحصيل غير مربوط.
 * يُشغّل من جذر الشجرة: node tests/invoice-unlinked-display.test.mjs
 * أحمر قبل الباتش (المدفوع = 500 على كل فاتورة)، أخضر بعده.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import { loadArchiveModule } from './helpers/db-harness.mjs';

const ROOT = process.cwd();
const bundle = async (entry, tag) => {
  const out = path.join(os.tmpdir(), `${tag}-${process.pid}.mjs`);
  esbuild.buildSync({ entryPoints: [path.join(ROOT, entry)], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', loader: { '.ttf': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' } });
  return import(out);
};
const { buildInvoiceSheet } = await bundle('src/lib/invoicePrint.ts', 'guard-invprint');
const { getCustomerBalance } = await bundle('src/lib/accounting.ts', 'guard-acct');

// ١٢ ديسمبر (المراجع العدائي): كان بيقرا مساراً مطلقاً على جهاز واحد (`/downloads/...`)، فالحارس
// ما كانش بيشتغل على أي جهاز تاني. الـfixture بقى جوه الشجرة (6 كيلوبايت) والمسار نسبي ليها.
const BACKUP = process.env.BACKUP || path.join(ROOT, 'tests', 'fixtures', 'legacy-2024-nodup-0a43fdb9.agpbackup');
const tgt = loadArchiveModule({ tag: 'guard-unlinked' });
const ctx = { dbMod: tgt.db, licenseMod: { getMachineId: () => 'M' }, userDataDir: tgt.userData, appVersion: '1.7.6' };
const r = await tgt.backupArchive.restoreBackupArchive(ctx, { filePath: BACKUP, password: '', backupBeforeRestore: false });
if (!r.success) { console.error('تعذّر استعادة الباكاب المرجعي'); process.exit(2); }
const d = tgt.db.loadAllData();
let pass = 0, fail = 0;
const check = (name, fn) => { try { fn(); console.log('  ✓', name); pass++; } catch (e) { console.log('  ✗', name, '—', e.message); fail++; } };
// تأكيد صريح (١١ ديسمبر): حارس-الحراس بيدوّر على علامة تأكيد في الملف، وكان بيعدّ الملف ده
// «حارس بلا أي تأكيد» لأنه بيعدّ بـ`fail++` مش `failed++`. التأكيد ده حقيقي مش علامة: الدالتين
// اللي الحارس بيقيس بيهم لازم يكونوا موجودين، وإلا كل الفحوص تحته بلا معنى.
assert.equal(typeof buildInvoiceSheet, 'function', 'buildInvoiceSheet مش موجودة — الحارس بيقيس دالة غلط');
assert.equal(typeof getCustomerBalance, 'function', 'getCustomerBalance مش موجودة — مقارنة الرصيد بلا مرجع');

const noteOf = (notes, prefix) => (notes || []).find(n => String(n).startsWith(prefix)) || '';
const num = (s) => { const m = /([\d,]+\.\d{2})/.exec(String(s)); return m ? Number(m[1].replace(/,/g, '')) : null; };

const withUnlinked = d.customers.find(c => d.collections.some(x => !x.invoiceId && x.customerId === c.id));
const invs = d.invoices.filter(i => i.customerId === withUnlinked.id);
console.log(`\nالعميل: ${withUnlinked.name} · ${invs.length} فاتورة · تحصيلات غير مرتبطة: ${d.collections.filter(c => !c.invoiceId && c.customerId === withUnlinked.id).length}`);

check('المدفوع على الفاتورة = 0.00 (مفيش تحصيل مربوط)', () => {
  for (const inv of invs) {
    const paid = num(noteOf(buildInvoiceSheet(inv, d).options.notes, 'المدفوع على الفاتورة'));
    if (paid !== 0) throw new Error(`${inv.number}: المدفوع طلع ${paid}`);
  }
});
// قرار ١٤ ديسمبر (PC-011): المتبقي = إجمالي الفاتورة − مرتجعاتها السارية (مفيش تحصيل مربوط هنا).
check('المتبقي على الفاتورة = الإجمالي − مرتجعاتها (في نفس سطر المدفوع)', () => {
  const live = (inv) => (d.returns || []).filter(r => String(r.invoiceId || '') === String(inv.id) && !String(r.notes || '').includes('[ملغي'));
  for (const inv of invs) {
    const line = noteOf(buildInvoiceSheet(inv, d).options.notes, 'المدفوع على الفاتورة');
    const m = /المتبقي عليها ([\d,]+\.\d{2})/.exec(String(line));
    const rem = m ? Number(m[1].replace(/,/g, '')) : null;
    const expected = Math.round((Number(inv.total) - live(inv).reduce((s, r) => s + (Number(r.total) || 0), 0)) * 100) / 100;
    if (rem !== expected) throw new Error(`${inv.number}: المتبقي ${rem} ≠ ${expected} (الإجمالي ${inv.total} − مرتجعات ${Number(inv.total) - expected})`);
  }
});
check('البلوك ٤ سطور على A4 (رقم · تاريخ · مدفوع/متبقي · حساب العميل)', () => {
  const n = (buildInvoiceSheet(invs[0], d).options.notes || []).length;
  if (n !== 4) throw new Error(`البلوك طلع ${n} سطور`);
});
check('بلوك حساب العميل موجود و«المتبقي» = رصيد getCustomerBalance', () => {
  const truth = getCustomerBalance(withUnlinked, d);
  for (const inv of invs) {
    const line = noteOf(buildInvoiceSheet(inv, d).options.notes, 'حساب العميل');
    if (!line) throw new Error(`${inv.number}: مفيش بلوك حساب`);
    const rem = num(String(line).slice(String(line).lastIndexOf('المتبقي')));
    if (rem !== truth) throw new Error(`${inv.number}: الورق ${rem} ≠ الرصيد ${truth}`);
  }
});
check('الرول سطرين بالظبط (قرار المالك)', () => {
  const dd = { ...d, settings: { ...(d.settings || {}), invoicePaperSize: '80mm' } };
  for (const inv of invs) {
    const n = (buildInvoiceSheet(inv, dd).options.notes || []).length;
    if (n !== 2) throw new Error(`${inv.number}: الرول طلع ${n} سطور`);
  }
});
check('الرول بيقول المتبقي على الحساب', () => {
  const dd = { ...d, settings: { ...(d.settings || {}), invoicePaperSize: '80mm' } };
  const line = (buildInvoiceSheet(invs[0], dd).options.notes || [])[1] || '';
  if (!/على الحساب/.test(line)) throw new Error('الرول مش بيقول المتبقي على الحساب');
});
console.log(`\nالنتيجة: ${pass} ناجح، ${fail} فاشل`);
process.exit(fail === 0 ? 0 : 1);
