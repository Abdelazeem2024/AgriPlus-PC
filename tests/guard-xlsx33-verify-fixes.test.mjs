/**
 * تحقق 1.7.63 (شيت المراجعة) — إصلاحات مؤكدة قابلة للإغلاق بالكود:
 * ٩ CSV هروب/رجوع، ٧+جديد١٢ مفاتيح أقفال الاسترداد، جديد٩ سقوف EC،
 * ١ صياغة تحذير الاسترداد، ٢٣ رمز تقني في رسالة عربية، ٢٧ seq أدنى،
 * ٢٩ دقة المعدَّل والإجمالي بالقرش.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';
import { buildAll } from './super/build.mjs';

await buildAll();
const { L } = await import('./super/common.mjs');
let checks = 0;
const eq = (a, b, m) => { checks++; assert.equal(a, b, `${m} — متوقع ${JSON.stringify(b)} مقاس ${JSON.stringify(a)}`); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const src = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

// ── ٩) CSV: تصدير ثم استيراد يطابق الأسماء الخطرة والحرفية ──
{
  const names = ['=مبيد', '+مبيد', '-مبيد', '@مبيد', "'=مبيد حرفي", 'مبيد عادي', '-5'];
  const products = names.map((name, i) => ({
    id: 'p' + i, name, unit: 'عبوة', company: '=شركة', purchasePrice: 10, salePrice: 20,
    currentStock: 0, createdAt: '2026-01-01T10:00:00.000Z'
  }));
  const reps = [{ id: 'r1', name: '@مندوب', company: '=شركة', phone: '0100', createdAt: '2026-01-01T10:00:00.000Z' }];
  const headers = ['اسم الصنف', 'الوحدة', 'الكمية', 'سعر التكلفة', 'الشركة', 'المندوب'];
  const rows = names.map((name) => [name, 'عبوة', 2, 10, '=شركة', '@مندوب']);
  const csv = [headers, ...rows].map((r) => r.map(L.csvSafeCell).join(',')).join('\r\n');
  ok(csv.includes("'\u200B=مبيد"), '٩ علامة الهروب في التصدير: ' + csv);
  const report = L.parseCsvOrTsvText(csv, products, reps);
  eq(report.items.length, names.length, '٩ كل الأسماء طابقت بعد الرجوع: ' + JSON.stringify(report.unmatchedRows));
  eq(report.unmatchedRows.length, 0, '٩ لا صفوف غير مطابقة');
  eq(report.items.map((i) => i.productId).join(','), names.map((_, i) => 'p' + i).join(','), '٩ كل اسم رجع لصنفه');
  ok(report.items.every((i) => i.supplierCompany === '=شركة'), '٩ الشركة رجعت حرفيًا');
  ok(report.items.every((i) => i.representativeName === '@مندوب'), '٩ المندوب رجع حرفيًا');
  // نفس الملف عبر قارئ الجداول (SheetJS) لا اللصق وحده
  const sheetReport = await L.importOpeningSpreadsheet(
    new Uint8Array(Buffer.from('\uFEFF' + csv, 'utf8')).buffer, products, reps);
  eq(sheetReport.items.length, names.length,
    '٩ CSV عبر SheetJS يطابق الكل: ' + JSON.stringify(sheetReport.unmatchedRows));
  eq(L.csvSafeCell(-5), '-5', '٩ السالب الرقمي يفضل رقمًا');
  eq(L.decodeCsvFormulaEscape(L.csvSafeCell('=x').slice(1, -1)), '=x', '٩ فك العلامة حرفي');
  eq(L.decodeCsvFormulaEscape("'=x"), "'=x", '٩ فاصلة علوية وحدها لا تُفك بلا مطابقة');

  // ملف قديم (1.7.63) بفاصلة علوية وحدها: تُفك بالمطابقة فقط
  const legacyCsv = [headers.join(','), "'=مبيد,عبوة,1,10,شركة,مندوب"].join('\n');
  const legacy = L.parseCsvOrTsvText(legacyCsv, products.filter((p) => p.name !== "'=مبيد حرفي"), []);
  eq(legacy.items.length, 1, '٩ ملف قديم: المفكوك المعروف يطابق');
  eq(legacy.items[0].productId, 'p0', '٩ ملف قديم رجع لصنف =مبيد');
  // الاثنان معروفان: الحرفي يكسب ولا تخمين
  const both = L.parseCsvOrTsvText(
    [headers.join(','), "'=مبيد حرفي,عبوة,1,10,شركة,مندوب"].join('\n'), products, []);
  eq(both.items[0].productId, 'p4', '٩ عند الالتباس الحرفي يكسب');
  // غير معروف: يفضل حرفيًا ظاهرًا للمستخدم، لا إعادة تسمية صامتة
  const unknown = L.parseCsvOrTsvText(
    [headers.join(','), "'=صنف جديد,عبوة,1,10,شركة,مندوب"].join('\n'), products, []);
  eq(unknown.unmatchedRows[0].rawName, "'=صنف جديد", '٩ غير المعروف يفضل حرفيًا');
}

// ── جديد٩) سقوف الاستيراد: قيم EC تعدّي والعبثي يترفض ──
const { db, work } = loadDbModule({ tag: 'xlsx33verify' });
{
  const ec = JSON.parse(JSON.stringify(basePayload()));
  ec.products[0].purchasePrice = 5000000;
  ec.products[0].salePrice = 9999999.99;
  ec.invoices[0].items[0].unitPrice = 9999999.99;
  ec.invoices[0].items[0].costAtSale = 5000000;
  ec.invoices[0].items[0].total = 9999999.99;
  ec.invoices[0].subtotal = 9999999.99;
  ec.invoices[0].total = 9999999.99;
  ec.stockReceipts = [{ id: 'rc-ec', representativeId: 'rep1', representativeName: 'شركة', date: '2026-01-05',
    items: [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 150000, unitCost: 10, total: 1500000 }],
    totalValue: 1500000, paidAmount: 0, notes: '', createdAt: '2026-01-05T09:00:00.000Z' }];
  const v = db.validateAndSanitizeImportPayload(ec);
  eq(v.ok, true, 'جديد٩ قيم EC تعدّي بوابة الاستيراد: ' + JSON.stringify(v.error || v.warnings || ''));
  for (const [label, mutate] of [
    ['سعر 1e308', (d) => { d.invoices[0].items[0].unitPrice = 1e308; }],
    ['كمية 1e308', (d) => { d.stockReceipts[0].items[0].quantity = 1e308; }],
    ['سعر Infinity نصي', (d) => { d.products[0].salePrice = 'Infinity'; }],
    ['مبلغ فوق المليار', (d) => { d.collections[0].amount = 1000000001; }],
    ['سعر وحدة فوق ١٠٠ مليون', (d) => { d.invoices[0].items[0].unitPrice = 100000001; }],
    ['كمية فوق ١٠ ملايين', (d) => { d.stockReceipts[0].items[0].quantity = 10000001; }]
  ]) {
    const d = JSON.parse(JSON.stringify(ec)); mutate(d);
    eq(db.validateAndSanitizeImportPayload(d).ok, false, 'جديد٩ يترفض: ' + label);
  }
  // حدود الحفظ نفس سقوف الاستيراد (سلوكها في guard-agp-limits وweak-batch2b)
  const limits = src('src/lib/limits.ts');
  ok(limits.includes('MAX_UNIT_PRICE = 100_000_000'), 'جديد٩ سقف سعر الوحدة في الحفظ');
  ok(limits.includes('MAX_LINE_QUANTITY = 10_000_000'), 'جديد٩ سقف الكمية في الحفظ');
  ok(limits.includes('MAX_INVOICE_TOTAL = 1_000_000_000'), 'جديد٩ سقف الإجمالي في الحفظ');
  ok(limits.includes('MAX_PAYMENT_AMOUNT = 1_000_000_000'), 'جديد٩ سقف المبلغ في الحفظ');
}

// ── ٧+جديد١٢) أقفال الاسترداد لا تتصفّر بالاستيراد الكامل ──
{
  const dbSrc = src('electron/db.cjs');
  for (const key of ['profit_pw_fail_count', 'profit_pw_locked_until', 'profit_recovery_fail_count',
    'profit_recovery_locked_until', 'profit_dev_code_used_dates', 'profit_dev_token_used_nonces',
    'trial_high_water', 'schema_version', 'schema_fingerprint_v1', 'sync_enabled', 'sync_port',
    'trial_start', 'first_seen_at', 'seal_anchor', 'db_seal']) {
    ok(dbSrc.includes(`'${key}'`), '٧ مفتاح جهاز محمي: ' + key);
  }
  ok(!dbSrc.includes("key LIKE 'profit_recovery_%'"), '٧ حذف LIKE الذي كان يمسح العدّادات اتشال');

  const seed = db.saveAllData(JSON.parse(JSON.stringify(basePayload())), { internal: true, replaceAll: true, fullRestore: true });
  ok(seed && seed.success, '٧ زرع: ' + JSON.stringify(seed));
  db.setProfitPassword('', 'secret123');
  const live = db.liveDatabase();
  // ملف سليم من جهاز عدّاداته صفر وأقفاله مفتوحة (تصدير حقيقي ببصمته)
  for (const [k, val] of Object.entries({
    profit_recovery_fail_count: '0', profit_recovery_locked_until: '0',
    profit_pw_fail_count: '0', profit_pw_locked_until: '0',
    profit_dev_code_used_dates: '[]', trial_high_water: '1',
    sync_enabled: '1', sync_port: '1'
  })) live.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(k, val);
  db.resignDbSeal(live, { force: true });
  const fullText = db.exportJson({ mode: 'full' });
  const fileHash = JSON.parse(fullText).databaseTables.meta.find((r) => r.key === 'profit_recovery_hash')?.value;
  ok(fileHash, '٧ التصدير الكامل فيه هاش الاسترداد');
  // الهدف الآن مقفول بعد محاولات فاشلة — الاستيراد لا يصفّرها
  const lockUntil = String(Date.now() + 3600000);
  const target = {
    profit_recovery_fail_count: '4', profit_recovery_locked_until: lockUntil,
    profit_pw_fail_count: '3', profit_pw_locked_until: lockUntil,
    profit_dev_code_used_dates: '["2026-12-30"]', trial_high_water: String(Date.now() + 86400000),
    sync_enabled: '0', sync_port: '45678', profit_recovery_hash: 'TARGET_OLD_HASH'
  };
  const schemaBefore = live.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value;
  for (const [k, val] of Object.entries(target)) {
    live.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(k, val);
  }
  db.resignDbSeal(live, { force: true });
  const fp = path.join(work, 'full-zero-counters.json');
  fs.writeFileSync(fp, fullText);
  const res = db.importJsonFromFile(fp, { destructiveConfirmed: true });
  ok(res && res.success, '٧ استيراد كامل: ' + JSON.stringify(res && (res.error || res.message)));
  const meta = (k) => db.liveDatabase().prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value;
  for (const [k, val] of Object.entries(target)) {
    if (k === 'profit_recovery_hash') continue;
    eq(String(meta(k)), val, '٧ حالة الجهاز فضلت: ' + k);
  }
  eq(String(meta('schema_version')), String(schemaBefore), '٧ نسخة المخطط فضلت بتاعة الجهاز');
  eq(meta('profit_recovery_hash'), fileHash, '٧ هاش الاسترداد سافر مع الملف (بيانات محل)');
}

// ── ٢٧) seq: الصالح يفضل والمكرر/الغائب وحده يُرقَّم ──
{
  eq(JSON.stringify(db.resolveLayerSeqs([10, 20, 20, 40])), JSON.stringify([10, 20, 21, 40]),
    '٢٧ مكرر واحد لا يعيد ترقيم الكل');
  eq(JSON.stringify(db.resolveLayerSeqs([10, null, 20])), JSON.stringify([10, 11, 20]),
    '٢٧ غائب بين جارين يأخذ عددًا حرًا بينهما');
  // متوسط ٢٤ (D3) نسخ الكسر: عمود INTEGER لا كسور — فجوة مستحيلة
  // تعيد ترقيم الصنف وحده 1..n بترتيب FIFO.
  eq(JSON.stringify(db.resolveLayerSeqs([10, 10, 11])), JSON.stringify([1, 2, 3]),
    '٢٧/متوسط٢٤ فجوة ضيقة: إعادة ترقيم الصنف بلا كسر');
  eq(JSON.stringify(db.resolveLayerSeqs([null, 0, -3])), JSON.stringify([1, 2, 3]),
    '٢٧ الكل غائب: ترتيب المصفوفة');
  eq(JSON.stringify(db.resolveLayerSeqs([30, 10, 10])), JSON.stringify([30, 10, 31]),
    '٢٧ مكرر في الآخر بعد أكبر قيمة');
  eq(JSON.stringify(db.resolveLayerSeqs([5, 5, 5])), JSON.stringify([5, 6, 7]),
    '٢٧ مكررات متتالية بلا جار أيمن');
  eq(JSON.stringify(db.resolveLayerSeqs([7, 9, 12])), JSON.stringify([7, 9, 12]),
    '٢٧ الصالح كله يفضل حرفيًا');
  // حفظ فعلي: الطبقات ترجع بنفس القيم
  const payload = JSON.parse(JSON.stringify(basePayload()));
  payload.inventoryLayers = [10, 20, 20, 40].map((seq, i) => ({
    id: 'lx' + i, productId: 'p1', quantity: 1, unitCost: 100 + i, receiptId: 'r1',
    date: '2026-11-01', seq, createdAt: payload.invoices[0].createdAt
  }));
  const res = db.saveAllData(payload, { internal: true, replaceAll: true, fullRestore: true });
  ok(res && res.success, '٢٧ حفظ: ' + JSON.stringify(res));
  const seqs = db.liveDatabase().prepare('SELECT seq FROM inventory_layers ORDER BY seq').all().map((r) => r.seq);
  eq(JSON.stringify(seqs), JSON.stringify([10, 20, 21, 40]), '٢٧ المخزَّن فعلاً');
}

// ── ٢٩) دقة المعدَّل: الإجمالي يحكم بالقرش ──
{
  const payload = JSON.parse(JSON.stringify(basePayload()));
  payload.invoices[0].items = [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 30000,
    unitPrice: 1000000 / 30000, total: 1000000, costAtSale: 500000 / 30000 }];
  payload.invoices[0].subtotal = 1000000;
  payload.invoices[0].total = 1000000;
  const res = db.saveAllData(payload, { internal: true, replaceAll: true, fullRestore: true });
  ok(res && res.success, '٢٩ حفظ: ' + JSON.stringify(res));
  const item = db.loadAllData().invoices[0].items[0];
  eq(Math.round(item.quantity * item.unitPrice * 100) / 100, 1000000,
    '٢٩ كمية×سعر مخزَّن = الإجمالي بالقرش (كان 999999)');
  eq(Math.round(item.quantity * item.costAtSale * 100) / 100, 500000,
    '٢٩ كمية×تكلفة مخزَّنة = إجمالي التكلفة بالقرش');
  eq(item.total, 1000000, '٢٩ الإجمالي الموثوق فضل');
  // معدَّل عادي بأربع خانات يفضل أربع خانات (قرار المالك)
  const p2 = JSON.parse(JSON.stringify(basePayload()));
  p2.invoices[0].items = [{ productId: 'p1', productName: 'مبيد تجريبي', quantity: 3,
    unitPrice: 33.3333, total: 100, costAtSale: 10.0055 }];
  p2.invoices[0].subtotal = 100; p2.invoices[0].total = 100;
  db.saveAllData(p2, { internal: true, replaceAll: true, fullRestore: true });
  const item2 = db.loadAllData().invoices[0].items[0];
  eq(item2.unitPrice, 33.3333, '٢٩ المعدَّل العادي أربع خانات كما هو');
  eq(Math.round(3 * item2.unitPrice * 100) / 100, 100, '٢٩ ٣×33.3333 يقرّب للإجمالي 100');
  // متوسط مشتق من طبقتين: ١@٦٠ + ١@٦٦٫٢٩ = ١٢٦٫٢٩ — المتوسط ٦٣٫١٤٥ لا ٦٣٫١٤/٦٣٫١٥
  const realloc = L.reallocateProductFifo({
    productId: 'p1',
    invoices: [{ id: 'iv1', date: '2026-01-10', items: [{ productId: 'p1', quantity: 2, unitPrice: 100, total: 200 }] }],
    receipts: [{ id: 'rc1', date: '2026-01-01', items: [
      { productId: 'p1', quantity: 1, unitCost: 60 }, { productId: 'p1', quantity: 1, unitCost: 66.29 }] }],
    openingDocs: [], returns: [], adjustments: [], repReturns: [], layers: []
  });
  const avg = realloc.lineCosts.get('iv1#0').costAtSale;
  eq(Math.round(avg * 2 * 100) / 100, 126.29, '٢٩ متوسط التكلفة المشتق يحفظ الإجمالي بالقرش: ' + avg);
}

// ── ١) صياغة تحذير الاسترداد تسمّي الحر المشترك ──
{
  const app = src('src/store/AppContext.tsx');
  ok(app.includes('التحصيلات الحرة غير المربوطة بفاتورة'), '١ التحذير يسمّي التحصيلات الحرة');
  ok(app.includes('مشتركة بين فواتير العميل كلها'), '١ التحذير يوضح إن الحر مشترك');
  ok(!app.includes('أكبر من المحصَّل المتبقي على الفاتورة'), '١ الصياغة المضللة اتشالت');
}

// ── ٢٣) رسالة عربية برمز تقني تُنقّى ──
{
  const main = src('electron/main.cjs');
  const start = main.indexOf('function safeErrorMessage');
  const end = main.indexOf('\n}\n', start) + 3;
  const fnText = main.slice(start, end);
  const safeErrorMessage = new Function('console', fnText + '\nreturn safeErrorMessage;')({ error() {} });
  const cleaned = safeErrorMessage(new Error('تعذّر فك تشفير النسخة الاحتياطية (ERR_OSSL_BAD_DECRYPT) — جرّب كلمة سر تانية'));
  ok(!cleaned.includes('ERR_'), '٢٣ الرمز التقني اتشال: ' + cleaned);
  ok(cleaned.includes('تعذّر فك تشفير'), '٢٣ الرسالة العربية فضلت');
  const enoent = safeErrorMessage(new Error('الملف مش موجود ENOENT في C:\\Users\\shop\\backup.json'));
  ok(!enoent.includes('ENOENT') && !enoent.includes('C:\\'), '٢٣ errno ومسار اتشالوا: ' + enoent);
  eq(safeErrorMessage(new Error('ERR_OSSL_BAD_DECRYPT')).includes('ERR_'), false, '٢٣ رمز وحده = رسالة عامة');
  eq(safeErrorMessage(new Error('كلمة المرور غير صحيحة')), 'كلمة المرور غير صحيحة', '٢٣ عربي نضيف يفضل حرفيًا');
}

// ── ١٩ تصحيح: الأقواس — المخزَّن سالب، الإشارة جواها مرفوضة، الخانة ترفض ──
{
  eq(L.parseAmount('(150)').value, -150, '١٩ مخزَّن (150) = -150');
  eq(L.parseAmount('(-150)').value, null, '١٩ (-150) غير مقروءة مش +150');
  eq(L.parseAmount('(+150)').value, null, '١٩ (+150) غير مقروءة مش -150');
  eq(L.parseAmount('()').value, null, '١٩ () غير مقروءة');
  eq(L.readMoney('(1500)').ok, false, '١٩ خانة المبلغ ترفض (1500)');
  eq(L.readRate('(1500)').ok, false, '١٩ خانة المعدَّل ترفض (1500)');
  eq(L.readMoney('-1500').value, -1500, '١٩ السالب الصريح في الخانة يفضل شغال');
  const fifo = await import('../electron/fifo.cjs').catch(() => null);
  const fifoMod = fifo && (fifo.default || fifo);
  if (fifoMod && fifoMod.toAmount) {
    eq(fifoMod.toAmount('(150)'), -150, '١٩ fifo (150) = -150');
    eq(fifoMod.toAmount('(-150)'), 0, '١٩ fifo (-150) غير مقروءة (صفر الحارس) مش +150');
    eq(fifoMod.toAmount('(+150)'), 0, '١٩ fifo (+150) غير مقروءة مش -150');
  }
}

console.log(`guard-xlsx33-verify-fixes: ${checks} فحص ناجح`);
process.exit(0);
