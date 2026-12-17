/**
 * تاريخ الفاتورة على الشاشة بالحرف — مش صيغة لوكال ويندوز.
 *
 * المقيس (Reader B): `<input type="date">` صيغته من لوكال النظام — `en-US` بتعرض `12/11/2026`
 * (شهر/يوم) و`ar` بتعرض `11/12/2026` (يوم/شهر). على ويندوز إنجليزي المحل بيقرا ١٢ نوفمبر
 * والورق مكتوب عليه «11 ديسمبر 2026». الرقم واحد والقراءة مختلفة.
 *
 * الحارس بيركّب شاشة الفاتورة الحقيقية، بيدوس على خانة التاريخ، وبيقرا **النص المرسوم**:
 * لازم يقول التاريخ بالحرف بنفس `formatDate` بتاعة الورق — ونفس الكلام تحت `LANG` مختلف.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mountAppProvider } from './helpers/app-context-harness.mjs';
import { buildPagesBundle, collect, textOf } from './helpers/page-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DATA = {
  customers: [{ id: 'c1', name: 'أحمد', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
  representatives: [],
  products: [{ id: 'p1', name: 'صنف', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 160, minStock: 0, currentStock: 50, category: 'insecticide', notes: '', createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
  invoices: [], collections: [], returns: [], stockReceipts: [], inventoryLayers: [],
  representativeReturns: [], payments: [], stockMovements: [], openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', address: '', currency: 'ج.م', profitPassword: '' },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};

/** بيركّب الشاشة، بيحط التاريخ 2026-12-01، وبيرجّع النص المرسوم كامل. */
async function renderedText() {
  const bundlePath = await buildPagesBundle(['NewInvoice']);
  const mounted = await mountAppProvider({ bundlePath, dbSave: async () => ({ success: true }), initialData: DATA });
  const { stub, mod } = mounted;
  stub.__beginRender('page:NewInvoice');
  let tree = mod.NewInvoicePage({});
  const dateInput = collect(tree).find((n) => n.props && n.props.type === 'date');
  assert.ok(dateInput, 'خانة التاريخ مش موجودة في الشاشة');
  assert.equal(typeof dateInput.props.onChange, 'function', 'خانة التاريخ مش موصولة بـonChange');
  dateInput.props.onChange({ target: { value: '2026-12-01' } });
  stub.__beginRender('page:NewInvoice');
  tree = mod.NewInvoicePage({});
  return textOf(tree);
}

if (process.env.AGRI_DATE_CHILD === '1') {
  const text = await renderedText();
  process.stdout.write(text);
  process.exit(0);
}

console.log('\n=== تاريخ الفاتورة بالحرف على الشاشة ===\n');

let first = '';
await test('١) الشاشة المرسومة بتقول «1 ديسمبر 2026» بالحرف', async () => {
  const text = await renderedText();
  first = text;
  assert.match(text.replace(/\s+/g, ' '), /التاريخ:\s*1\s+ديسمبر\s+2026/,
    'النص المرسوم مش فيه التاريخ بالحرف: ' + text.replace(/\s+/g, ' ').slice(0, 200));
});

await test('٢) ومفيش صيغة رقمية من لوكال النظام جنب الخانة (12/11 أو 11/12)', () => {
  const compact = first.replace(/\s+/g, ' ');
  assert.equal(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(compact), false,
    'فيه تاريخ رقمي بصيغة لوكال: ' + (compact.match(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/) || [''])[0]);
});

await test('٣) نفس الكلام المقروء تحت LANG=en_US وLANG=ar_EG', () => {
  const run = (lang) => execFileSync(process.execPath, [new URL(import.meta.url).pathname], {
    env: { ...process.env, LANG: lang, LC_ALL: lang, AGRI_DATE_CHILD: '1' },
    encoding: 'utf8'
  }).replace(/\s+/g, ' ');
  const en = run('en_US.UTF-8');
  const ar = run('ar_EG.UTF-8');
  assert.match(en, /التاريخ:\s*1\s+ديسمبر\s+2026/, 'en_US: ' + en.slice(0, 200));
  assert.match(ar, /التاريخ:\s*1\s+ديسمبر\s+2026/, 'ar_EG: ' + ar.slice(0, 200));
  assert.equal(en, ar, 'النص المرسوم بيختلف حسب لوكال النظام');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
