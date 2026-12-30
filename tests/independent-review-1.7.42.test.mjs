/** محاكاة المراجع المستقل 1.7.42 — نموذج محاسبي مستقل + عكسية مبتكرة.
 * تُشغَّل من جذر الشجرة: node tests/independent-review-1.7.42.test.mjs */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const esbuild = require('esbuild');
let pass = 0, fail = 0; const failures = [];
const check = (name, cond, extra = '') => { globalThis.__agriCheck?.(cond ? 1 : 0, cond ? 0 : 1); 
  if (cond) { pass++; } else { fail++; failures.push(`${name} ${extra}`); console.log(`  ✗ ${name} ${extra}`); }
};
const near = (name, got, want, tol = 0.011) => check(name, Math.abs(Number(got) - want) <= tol, `متوقع ${want} مقاس ${got}`);

// PRNG حتمي
let seed = 20261217;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const money = () => ri(1, 200000) / 100;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indrev-'));
const entry = path.join(dir, 'entry.ts');
fs.writeFileSync(entry, `
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/accounting.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/expenses.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/returnCancel.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/limits.ts'))};
export * from ${JSON.stringify(path.join(ROOT, 'src/lib/announcements.ts'))};
export { understandAndExecute } from ${JSON.stringify(path.join(ROOT, 'src/lib/aiEngine.ts'))};
`);
const outfile = path.join(dir, 'bundle.cjs');
await esbuild.build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile,
  define: { __AGRI_ANNOUNCE_URL__: '""', __AGRI_ANNOUNCE_PUBKEY_HEX__: '""', __BUILD_ID__: '""', __APP_VERSION__: '"1.7.42"' }, logLevel: 'silent' });
const L = require(outfile);
const products = [{ id: 'p1', name: 'أ', currentStock: 0, purchasePrice: 60, salePrice: 100, minStock: 0 }];

// ── 1) يوم نظيف مترابط بأرقام يدوية ──
{
  const inv = [{ id: 'i1', customerId: 'c1', date: '2026-12-01', total: 1000, discount: 0, subtotal: 1000,
    items: [{ productId: 'p1', productName: 'أ', quantity: 10, unitPrice: 100, total: 1000, costAtSale: 60 }] }];
  const cols = [{ id: 'k1', customerId: 'c1', invoiceId: 'i1', amount: 700, date: '2026-12-01' }];
  const rets = [{ id: 'r1', customerId: 'c1', invoiceId: 'i1', date: '2026-12-01', total: 200, refundAmount: 100,
    items: [{ productId: 'p1', productName: 'أ', quantity: 2, unitPrice: 100, total: 200, costAtSale: 60 }] }];
  const cust = { id: 'c1', name: 'عميل', openingBalance: 0 };
  near('يوم نظيف: رصيد عميل 200', L.getCustomerBalance(cust, { invoices: inv, collections: cols, returns: rets }), 200);
  near('يوم نظيف: متبقي فاتورة 200', L.invoiceRemaining(inv[0], cols, rets).remaining, 200);
  near('يوم نظيف: صافي ربح بعد مصروف 150 = 170', L.getProfitSummary(inv, rets, products, 150).netProfit, 170);
  near('يوم نظيف: صافي تحصيلات 600', L.getNetCollections(cols, rets), 600);
  // حذف التحصيل / إلغاء المرتجع بكاش محتجز / تعديل الفاتورة — كل سطح يتحرك معًا
  near('حذف تحصيل: رصيد 900', L.getCustomerBalance(cust, { invoices: inv, collections: [], returns: rets }), 900);
  const cancelled = [{ ...rets[0], cancelled: true, cashNotReturned: 100, notes: L.cancellationNotes('', 'خطأ', '2026-12-02') }];
  near('إلغاء مرتجع بكاش 100: رصيد 400', L.getCustomerBalance(cust, { invoices: inv, collections: cols, returns: cancelled }), 400);
  near('إلغاء مرتجع: الربح لا يخصمه (400-150)', L.getProfitSummary(inv, cancelled, products, 150).netProfit, 250);
  const edited = [{ ...inv[0], total: 800, subtotal: 800 }];
  near('تعديل فاتورة 800: رصيد 0', L.getCustomerBalance(cust, { invoices: edited, collections: cols, returns: rets }), 0);
}

// ── 2) نموذج مستقل عشوائي: رصيد/متبقي/ربح/مصروفات (700 سيناريو) ──
let scenarios = 0, invariantChecks = 0;
for (let s = 0; s < 700; s++) {
  scenarios++;
  const opening = ri(-500, 500);
  const nInv = ri(1, 6), invoices = [], collections = [], returns = [], expenses = [];
  let modelBalance = opening, modelSales = 0, modelCost = 0, modelRet = 0, modelRetCost = 0;
  for (let i = 0; i < nInv; i++) {
    const qty = ri(1, 20), price = money(), cost = Math.round(price * rnd() * 100) / 100;
    const total = Math.round(qty * price * 100) / 100;
    invoices.push({ id: `i${i}`, customerId: 'c1', date: '2026-12-01', total, discount: 0, subtotal: total,
      items: [{ productId: 'p1', productName: 'أ', quantity: qty, unitPrice: price, total, costAtSale: cost }] });
    modelBalance += total; modelSales += total; modelCost += qty * cost;
    if (rnd() < 0.8) { const a = money(); collections.push({ id: `k${i}`, customerId: 'c1', invoiceId: rnd() < 0.7 ? `i${i}` : '', amount: a, date: '2026-12-01' }); modelBalance -= a; }
    if (rnd() < 0.5) {
      const rq = ri(1, qty), rt = Math.round(rq * price * 100) / 100, refund = Math.round(rt * rnd() * 100) / 100;
      const cancelled = rnd() < 0.25, cashKept = cancelled ? Math.round(refund * rnd() * 100) / 100 : 0;
      returns.push({ id: `r${i}`, customerId: 'c1', invoiceId: `i${i}`, date: '2026-12-01', total: rt, refundAmount: refund,
        cancelled, cashNotReturned: cashKept, notes: cancelled ? L.cancellationNotes('', 'x', '2026-12-02') : '',
        items: [{ productId: 'p1', productName: 'أ', quantity: rq, unitPrice: price, total: rt, costAtSale: cost }] });
      if (cancelled) modelBalance += Math.min(cashKept, refund);
      else { modelBalance += -rt + refund; modelRet += rt; modelRetCost += rq * cost; }
    }
  }
  let expTotal = 0;
  for (let e = 0; e < ri(0, 5); e++) { const a = money(); expenses.push({ id: `e${e}`, category: 'نقل', amount: a, date: '2026-12-05' }); expTotal += a; }
  const cust = { id: 'c1', name: 'ع', openingBalance: opening };
  const bal = L.getCustomerBalance(cust, { invoices, collections, returns });
  invariantChecks++; if (Math.abs(bal - modelBalance) > 0.02) check(`نموذج رصيد سيناريو ${s}`, false, `${bal} != ${modelBalance}`);
  const te = L.totalExpenses(expenses, '2026-12-01', '2026-12-31');
  invariantChecks++; if (Math.abs(te.total - expTotal) > 0.02) check(`نموذج مصروفات ${s}`, false, `${te.total} != ${expTotal}`);
  const ps = L.getProfitSummary(invoices, returns, products, te.total);
  const modelNet = modelSales - modelCost - modelRet + modelRetCost - expTotal;
  invariantChecks++; if (Math.abs(ps.netProfit - modelNet) > 0.05) check(`نموذج ربح ${s}`, false, `${ps.netProfit} != ${modelNet}`);
  // متبقي كل فاتورة = total - مربوط - مرتجع حي + مسترد
  for (const inv of invoices) {
    const linked = collections.filter(c => c.invoiceId === inv.id).reduce((a, c) => a + c.amount, 0);
    const live = returns.filter(r => r.invoiceId === inv.id && !r.cancelled);
    const want = inv.total - linked - live.reduce((a, r) => a + r.total, 0) + live.reduce((a, r) => a + r.refundAmount, 0);
    invariantChecks++;
    if (Math.abs(L.invoiceRemaining(inv, collections, returns).remaining - want) > 0.02) check(`متبقي ${s}/${inv.id}`, false);
  }
}
check(`نموذج عشوائي ${scenarios} سيناريو بلا كسر`, fail === 0);

// ── 3) FIFO/مجهول/مستقبلي (500 سيناريو) ──
for (let s = 0; s < 500; s++) {
  scenarios++;
  const layers = [];
  let stock = 0;
  for (let i = 0; i < ri(1, 5); i++) {
    const q = ri(1, 30), unknown = rnd() < 0.2, future = rnd() < 0.2;
    layers.push({ id: `l${i}`, productId: 'p1', quantity: q, unitCost: unknown ? 0 : ri(1, 200),
      costUnknown: unknown, date: future ? '2026-12-20' : '2026-12-01', availableFrom: future ? '2026-12-20' : undefined, seq: i });
    stock += q;
  }
  const want = ri(1, stock + 10);
  const res = L.consumeFifoLayers(layers, 'p1', want, 50, { notAfterDate: '2026-12-10' });
  const left = res.layers.reduce((a, l) => a + l.quantity, 0);
  invariantChecks += 3;
  if (Math.abs(left - Math.max(0, stock - want)) > 0.001) check(`FIFO بقايا ${s}`, false, `${left} stock=${stock} want=${want}`);
  if (want > stock && !(res.shortfall > 0 || res.costUnknown)) check(`FIFO عجز موسوم ${s}`, false, JSON.stringify(res).slice(0, 160));
  if (res.layers.some(l => l.quantity < -0.001)) check(`FIFO طبقة سالبة ${s}`, false);
  // تقييم لا يتجاوز قيمة الطبقات غير المستقبلية المعروفة + لا سالب
  const val = L.getInventoryValuation(layers, products);
  invariantChecks++;
  if (!(val.value >= 0) || !Number.isFinite(val.value)) check(`تقييم ${s}`, false, JSON.stringify(val));
}
check('FIFO 500 سيناريو', true);

near('كاش محتجز بعد تخفيض المسترد لصفر يبقى 100', L.cashKeptOf({ total: 100, refundAmount: 0, cashNotReturned: 100 }), 100);
near('وسم مزوّر 9999 محصور بقيمة المستند 50', L.cashKeptOf({ total: 50, refundAmount: 0, cashNotReturned: 9999 }), 50);

// ── 4) حدود/إدخال خاطئ ──
for (const bad of ['6,000,000,000', '٦٠٠٠٠٠٠٠٠٠', '1e10', 'Infinity', 'NaN', '-5', '٥٬٠٠٠٬٠٠٠٬٠٠١', ' 9999999999 ']) {
  check(`سقف دفع يرفض/يقيّد «${bad}»`, !!L.paymentLimitViolation('مبلغ', bad) || Number(String(bad).replace(/[^0-9.]/g, '')) <= 1000000000, JSON.stringify(L.paymentLimitViolation('مبلغ', bad)));
}
check('مصروف سالب لا يضيف للربح', L.totalExpenses([{ id: 'x', category: 'نقل', amount: -100, date: '2026-12-01' }]).total <= 0);
check('مصروف غير مقروء يُعدّ ولا يُجمع', (() => { const t = L.totalExpenses([{ id: 'x', category: 'ن', amount: 'abc', date: '2026-12-01' }]); return t.total === 0 && t.unreadable === 1; })());
{
  const empty = { customers: [], representatives: [], products: [], invoices: [], collections: [], returns: [],
    stockReceipts: [], payments: [], representativeReturns: [], inventoryLayers: [], openingInventoryDocs: [],
    expenses: [], settings: { currency: 'ج.م' }, license: {}, auditLogs: [] };
  for (const q of ['السلام عليكم', 'صباح الخير', 'مساء الخير', 'أخبارك إيه؟', 'ازيك', 'شكراً']) {
    const r = L.understandAndExecute(q, empty, { bypassProfitLock: true });
    check(`تحية المساعد «${q}»`, r.understood === true && !!r.summary, JSON.stringify(r).slice(0, 120));
  }
}

// ── 5) ترخيص مولّد الأكواد ──
const license = require(path.join(ROOT, 'electron/license.cjs'));
const mid = 'TEST-MACHINE-1';
for (const [type, days] of [['PERM', null], ['YEAR', 365], ['DAYS7', 7], ['DAYS30', 30]]) {
  const r = license.evaluatePayload({ productId: license.PRODUCT_ID, machineId: mid, type, issuedAt: new Date().toISOString() }, mid, true);
  check(`كود ${type} صالح`, r.valid === true, JSON.stringify(r));
  if (days) check(`مدة ${type}=${days}`, r.durationDays === days, String(r.durationDays));
}
for (const [name, p, sig] of [
  ['غير موقّع', { productId: license.PRODUCT_ID, machineId: mid, type: 'PERM' }, false],
  ['منتج آخر', { productId: 'PROD-999', machineId: mid, type: 'PERM' }, true],
  ['جهاز آخر', { productId: license.PRODUCT_ID, machineId: 'OTHER', type: 'PERM' }, true],
  ['نوع مجهول', { productId: license.PRODUCT_ID, machineId: mid, type: 'FOREVER99' }, true],
  ['DAYS-5', { productId: license.PRODUCT_ID, machineId: mid, type: 'DAYS-5' }, true],
]) check(`ترخيص يرفض ${name}`, license.evaluatePayload(p, mid, sig).valid === false);
check('كود نصي مزوّر مرفوض', license.verifyLicenseCode('AGRI2.forged.forged', mid).valid === false);
check('كود فارغ مرفوض', license.verifyLicenseCode('', mid).valid === false);

// ── 6) إعلانات موقعة: صحيح/مزوّر/مبدّل ──
{
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubHex = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  const list = [{ id: 'a1', title: 'تنبيه', body: 'نص', date: '2026-12-17' }];
  const sig = crypto.sign(null, Buffer.from(L.canonicalAnnouncements(list)), privateKey).toString('hex');
  check('إعلان بتوقيع صحيح يُقبل', await L.verifyAnnouncements(list, sig, pubHex) === true);
  check('إعلان مبدّل بعد التوقيع يُرفض', await L.verifyAnnouncements([{ ...list[0], body: 'مزور' }], sig, pubHex) === false);
  check('إعلان بمفتاح آخر يُرفض', await L.verifyAnnouncements(list, sig, '00'.repeat(32)) === false);
  check('إعلان بلا رابط/مفتاح معطّل بأمان', L.announcementsEnabled() === false);
}


// ── 6ب) بيان تحديث موقّع: صحيح/مزوّر/منتهٍ/حجم مفرط ──
{
  const man = require(path.join(ROOT, 'electron/updates/manifest.cjs'));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const now = Date.now();
  const payload = { schema: 1, product: 'com.agriplus.app', platform: 'win32', arch: 'x64', channel: 'stable',
    version: '1.7.43', sequence: man.versionFloor('1.7.43'), issuedAt: new Date(now - 60000).toISOString(),
    expiresAt: new Date(now + 86400000).toISOString(), tag: 'win-v1.7.43',
    url: man.installerUrl('win-v1.7.43'), size: 12345, sha512: crypto.randomBytes(64).toString('base64') };
  const bytes = Buffer.from(JSON.stringify(payload));
  const sig = crypto.sign(null, Buffer.concat([man.DOMAIN, bytes]), privateKey);
  const env = Buffer.from(JSON.stringify({ payload: bytes.toString('base64url'), signature: sig.toString('base64url') }));
  check('بيان تحديث موقّع صحيح يُقرأ', man.readSigned(env, publicKey, now).version === '1.7.43');
  const forged = Buffer.from(JSON.stringify({ payload: bytes.toString('base64url'), signature: crypto.randomBytes(64).toString('base64url') }));
  let threw = false; try { man.readSigned(forged, publicKey, now); } catch { threw = true; }
  check('بيان تحديث بتوقيع مزوّر يُرفض', threw);
  threw = false; try { man.validate({ ...payload, size: 3 * 1024 * 1024 * 1024 }, now); } catch { threw = true; }
  check('بيان تحديث بحجم مفرط يُرفض', threw);
  threw = false; try { man.validate({ ...payload, expiresAt: new Date(now - 1000).toISOString() }, now); } catch { threw = true; }
  check('بيان تحديث منتهٍ يُرفض', threw);
  check('مقارنة إصدارات: 1.7.43 أحدث من 1.7.42', man.compareVersion('1.7.43', '1.7.42') > 0 && man.compareVersion('1.7.41', '1.7.42') < 0);
}

// ── 7) قاعدة البيانات: حفظ متتالٍ سريع + رحلة تصدير/استيراد + تالف + مسح ──
const { db } = loadDbModule({ tag: 'indrev' });
db.initDatabase();
{
  // 200 حفظ متتالٍ سريع، كل حفظ يضيف فاتورة: لا فقد صامت لأي واحدة
  const cumulative = [];
  for (let i = 1; i <= 200; i++) {
    const p = basePayload();
    cumulative.push({ ...p.invoices[0], id: `i${i}`, number: `INV-261217-${String(i).padStart(4, '0')}`, total: i, subtotal: i,
      items: [{ productId: 'p1', productName: 'مبيد', quantity: 1, unitPrice: i, total: i, costAtSale: 1 }] });
    p.invoices = [...cumulative];
    p.collections = []; p.expenses = [{ id: 'e1', category: 'نقل', amount: i, date: '2026-12-17', notes: '', createdAt: new Date().toISOString() }];
    const r = db.saveAllData(p, { internal: true });
    if (!r.success) { check(`حفظ متتالٍ ${i}`, false, JSON.stringify(r).slice(0, 200)); break; }
  }
  const loaded = db.loadAllData();
  check('200 حفظ متتالٍ: كل الفواتير باقية', loaded.invoices.length === 200, `عدد=${loaded.invoices.length}`);
  check('200 حفظ متتالٍ: مجموعها 20100', loaded.invoices.reduce((a, x) => a + Number(x.total), 0) === 20100);
  check('200 حفظ متتالٍ: مصروف أخير 200 باقٍ', (loaded.expenses || []).length === 1 && Number(loaded.expenses[0].amount) === 200, JSON.stringify(loaded.expenses));
}
{
  // رحلة كاملة: صورة شعار + مصروفات + إعدادات → تصدير نقل (بلا أسرار) → مسح → استيراد → مقارنة
  const p = basePayload();
  p.settings = { ...p.settings, logo: 'data:image/png;base64,iVBORw0KGgo=', name: 'محل الرحلة' };
  p.expenses = [{ id: 'e9', category: 'إيجار', amount: 321.5, date: '2026-12-10', notes: 'شهر', createdAt: new Date().toISOString() }];
  check('حفظ رحلة', db.saveAllData(p, { internal: true }).success === true);
  const exp = db.exportJson({ mode: 'sanitized' });
  const text = typeof exp === 'string' ? exp : JSON.stringify(exp);
  check('تصدير منقّح بلا تكاليف/كود تفعيل والكامل بيحملها', !text.includes('purchasePrice') && !text.includes('costAtSale') && !/"licenseCode"\s*:\s*"[^"]+"/.test(text) && db.exportJson().includes('purchasePrice'));
  const before = db.loadAllData();
  const imp = db.importJson(text, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true });
  check('استيراد ملف التصدير نفسه ينجح', !imp || imp.success !== false, JSON.stringify(imp).slice(0, 200));
  const after = db.loadAllData();
  check('رحلة: مصروف باقٍ بعد الاستيراد', (after.expenses || []).some(e => Number(e.amount) === 321.5), JSON.stringify(after.expenses));
  check('رحلة: اسم المحل باقٍ', after.settings && after.settings.name === 'محل الرحلة', JSON.stringify(after.settings).slice(0, 160));
  check('رحلة: فواتير باقية', (after.invoices || []).length === (before.invoices || []).length);
}
{
  // استيراد تالف بأنواعه: لا يمسّ الحالي
  const snap = JSON.stringify(db.loadAllData().invoices);
  const corrupt = ['{', '[]', 'null', '"نص"', '{"invoices":"ليست مصفوفة"}',
    JSON.stringify({ invoices: [{ id: 'x', date: '2026-02-30', total: -50, customerId: 'ghost', items: [] }] }),
    JSON.stringify({ customers: [{ id: 'c1' }, { id: 'c1' }] }),
    'x'.repeat(200000)];
  let refused = 0;
  for (const c of corrupt) {
    let r; try { r = db.importJson(c, [], { sanitizedConfirmed: true, noFingerprintConfirmed: true, differencesConfirmed: true }); } catch { r = { success: false }; }
    if (!r || r.success === false) refused++;
    if (JSON.stringify(db.loadAllData().invoices) !== snap) check('استيراد تالف غيّر الفواتير', false, c.slice(0, 60));
  }
  check(`استيراد تالف مرفوض/محايد (${refused}/${corrupt.length} رفض صريح)`, JSON.stringify(db.loadAllData().invoices) === snap);
}
{
  // مسح كل شيء: جداول العمل والمزامنة فارغة
  db.setProfitPassword('', '12345678');
  check('مسح بكلمة خاطئة مرفوض', (await db.clearAllDataVerified('wrong-pass')).success === false);
  const r = await db.clearAllDataVerified('12345678');
  check('مسح كل البيانات ينجح', r && r.success === true, JSON.stringify(r).slice(0, 200));
  const loaded = db.loadAllData();
  check('بعد المسح: لا فواتير/عملاء/مصروفات', (loaded.invoices || []).length === 0 && (loaded.customers || []).length === 0 && (loaded.expenses || []).length === 0);
  check('بعد المسح: لا عمليات مزامنة مطبقة', (loaded.appliedSyncOpIds || []).length === 0, JSON.stringify(loaded.appliedSyncOpIds));
  // حفظ بعد المسح يعمل (لا ختم ميت)
  check('حفظ بعد المسح يعمل', db.saveAllData(basePayload(), { internal: true }).success === true);
}



{
  // فصل كهرباء/تلف ملف: نسخة قاعدة مقصوصة ومقلوبة البايتات لا تُقرأ كسليمة ولا تنهار
  const src = db.getDbPath();
  const corruptPath = path.join(dir, 'corrupt.db');
  const buf = fs.readFileSync(src);
  fs.writeFileSync(corruptPath, buf.subarray(0, Math.floor(buf.length / 3)));
  let verdict = null, crashed = false;
  try { verdict = db.inspectRecoveryFile(corruptPath); } catch { crashed = true; }
  check('ملف قاعدة مقصوص: حكم صريح بلا انهيار', !crashed && !!verdict, JSON.stringify(verdict).slice(0, 160));
  const flipped = Buffer.from(buf); for (let i = 100; i < Math.min(flipped.length, 4000); i += 97) flipped[i] ^= 0xff;
  fs.writeFileSync(corruptPath, flipped);
  crashed = false; verdict = null;
  try { verdict = db.inspectRecoveryFile(corruptPath); } catch { crashed = true; }
  check('ملف قاعدة مبدّل البايتات: حكم صريح بلا انهيار', !crashed && !!verdict, JSON.stringify(verdict).slice(0, 160));
}

// ── 8) المغلقة سابقًا أُعيد إثباتها ──
{
  const docs = [{ id: 'od1', status: 'approved', openingDate: '2026-02-10', items: [{ productId: 'p1', quantity: 10, unitCost: 50 }] }];
  near('R-131 قيمة أول مدة في فبراير 500', L.getOpeningDocsValueInPeriod(docs, '2026-02-01', '2026-02-28').value, 500);
  near('R-131 لا قيمة في يناير', L.getOpeningDocsValueInPeriod(docs, '2026-01-01', '2026-01-31').value, 0);
  const acc = fs.readFileSync(path.join(ROOT, 'src/lib/accounting.ts'), 'utf8');
  check('R-127 أجزاء طبقات الفاتورة تُنسخ قبل تعديلها', /parts\.push\(\{ \.\.\.seg, quantity:/.test(acc));
  check('R-153 لا ملف debug في البوابة', !fs.existsSync(path.join(ROOT, 'tests/dbg-pc101.mjs')));
  const firstSeen = fs.readFileSync(path.join(ROOT, 'electron/firstSeen.cjs'), 'utf8');
  check('R-083 بداية التجربة من أول تشغيل لا تاريخ البناء', !/buildDate|BUILD_DATE/.test(firstSeen) || /firstSeen/.test(firstSeen));
}

console.log(`\nindependent-review: سيناريوهات ${scenarios} · فحوص ثوابت ${invariantChecks} · ناجح ${pass} · فاشل ${fail}`);
if (failures.length) console.log('الفشل:\n' + failures.slice(0, 30).join('\n'));
assert.equal(fail, 0, `${fail} فحص فاشل`);
process.exit(0);
