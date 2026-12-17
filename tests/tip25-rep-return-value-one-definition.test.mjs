/**
 * tip25 (خطوة 1) — قيمة مرتجع المندوب: تعريف واحد، والقرّاء يمشوا عليه.
 *
 * قبل: ستة أسطح كانت بتقرا `totalValue` خام، فمرتجع مخزَّنه NULL وسطوره فيها السعر (300)
 * كان بيترندر صفراً: رصيد المندوب 300 والمفروض 600، وشاشة التقارير 300 والمفروض 600.
 * بعد: التعريف بيشتق من السطور ويعلن المجهول، وكل سطح بيمشي عليه.
 *
 * الاختبار بينادي الدوال الحقيقية من الشجرة الحالية (مش حساب بإيدي).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'repret-'));
const out = path.join(TMP, 'acc.mjs');
execFileSync('npx', ['esbuild', 'src/lib/accounting.ts', '--bundle', '--format=esm', '--platform=node',
  `--outfile=${out}`, '--log-level=error'], { cwd: ROOT, stdio: 'inherit' });
const acc = await import(out);

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const products = [{ id: 'p1', name: 'مبيد', purchasePrice: 150, salePrice: 200, currentStock: 10 }];
const rep = { id: 'r1', name: 'مندوب' };

// rr1: مخزَّنه 300 وسطوره 300 | rr2: مخزَّنه NULL وسطوره 2 × 150 = 300
const rr1 = { id: 'rr1', representativeId: 'r1', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150 }], totalValue: 300, date: '2026-11-01' };
const rr2 = { id: 'rr2', representativeId: 'r1', items: [{ productId: 'p1', productName: 'مبيد', quantity: 2, unitPrice: 150 }], totalValue: null, date: '2026-11-02' };
const rr3 = { id: 'rr3', representativeId: 'r1', items: [{ productId: 'p1', productName: 'مبيد', quantity: 3, unitPrice: 100 }, { productId: 'p1', productName: 'مبيد', quantity: 1 }], totalValue: 0, date: '2026-11-03' };

await test('مرتجع مخزَّنه NULL وسطوره 2 × 150 = 300: القيمة 300 من السطور', () => {
  const b = acc.getRepresentativeReturnValueBreakdown(rr2, products);
  console.log('      rr2:', JSON.stringify(b));
  assert.equal(b.value, 300, 'قيمة المرتجع غلط');
  assert.equal(b.source, 'lines');
  assert.equal(b.unknownLines, 0);
});

await test('مرتجع مخزَّنه موجب: المخزَّن هو اللي يتقدّم', () => {
  const b = acc.getRepresentativeReturnValueBreakdown(rr1, products);
  console.log('      rr1:', JSON.stringify(b));
  assert.equal(b.value, 300);
  assert.equal(b.source, 'stored');
});

await test('سطر بلا سعر: قيمة المرتجع مجهولة كلها، والعدد والاسم موجودين — ما يبقاش صفراً ولا مجموع جزئي', () => {
  const b = acc.getRepresentativeReturnValueBreakdown(rr3, products);
  console.log('      rr3:', JSON.stringify(b));
  assert.equal(b.unknownLines, 1, 'السطر المجهول ما اتعدّش');
  assert.deepEqual(b.unknownNames, ['مبيد'], 'السطر المجهول مش مسمّى');
  // حكم المالك 17:17: مستند فيه سطر مجهول قيمته مجهولة كلها
  assert.equal(b.value, null, 'القيمة المفروض مجهولة: ' + b.value);
  assert.equal(b.source, 'unknown');
});

await test('رصيد المندوب: returnedValue = 600 بدل 300', () => {
  const data = {
    customers: [], products, invoices: [], collections: [], returns: [], payments: [],
    stockReceipts: [], representativeReturns: [rr1, rr2]
  };
  const bal = acc.getRepresentativeBalance(rep.id, data);
  console.log('      الرصيد:', JSON.stringify(bal));
  assert.equal(bal.returnedValue, 600, 'الرصيد بيحسب مرتجع واحد بدل اتنين');
  assert.equal(bal.balance, -600);
  // نفس رقم شاشة التقارير (Reports.tsx:297) — بتقرا نفس التعريف
  const reportsSum = [rr1, rr2].reduce((s, r) => s + acc.getRepresentativeReturnValue(r, products), 0);
  console.log('      مجموع التقارير:', reportsSum);
  assert.equal(reportsSum, 600, 'شاشة التقارير لسه بتقرا مرتجع واحد');
});

await test('مفيش سطح بيقرا totalValue خام لمرتجع مندوب بعد التعديل', () => {
  // القاعدة بالشكل مش بأرقام السطور: القراءة الخام مسموحة جوه التعريف الواحد نفسه، وجوه
  // الأماكن اللي بتطبع المخزَّن صراحةً أو بتتحقق من إدخال النموذج — بالاسم، مش بالموضع.
  const ALLOWED_FUNCS = new Set(['receiptValueText', 'guardAmbiguousMoney', 'storedCostOf', 'addRepresentativeReturn']);
  const raw = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const fp = path.join(dir, e.name);
      if (e.isDirectory()) { walk(fp); continue; }
      if (!/\.(ts|tsx)$/.test(e.name)) continue;
      if (/\.test\./.test(e.name)) continue;
      const rel = path.relative(ROOT, fp);
      const text = fs.readFileSync(fp, 'utf8');
      let current = '';
      text.split('\n').forEach((line, i) => {
        const fn = line.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/)
          || line.match(/^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\()/);
        if (fn) current = fn[1];
        if (/\.totalValue\b/.test(line) && !/^\s*(\/\/|\*)/.test(line)) {
          raw.push({ file: rel, fn: current, text: `${rel}:${i + 1}: ${line.trim()}` });
        }
      });
    }
  };
  walk(path.join(ROOT, 'src'));
  // حد الحارس: **مرتجع المندوب** — مش أي كيان عنده حقل `totalValue`.
  // `stockReceipts` (فاتورة شراء) عنده `totalValue` بتاعه، وقراءته الخام مش بند المالك ده.
  // (١١ ديسمبر: الحارس كان بيمسك `src/lib/ai/indexCache.ts:104` وهو بيقرا stockReceipts —
  //  الحارس كان بيثبّت اسم حقل مش سلوك سطح مرتجع المندوب.)
  const REP_RETURN_FILES = /representative|Representative|repReturn|RepReturn/;
  const offenders = raw.filter(r =>
    r.file !== 'src/lib/accounting.ts'
    && !ALLOWED_FUNCS.has(r.fn)
    && !/stockReceipts|stockReceipt/.test(r.text)
    && (REP_RETURN_FILES.test(r.file) || REP_RETURN_FILES.test(r.fn || '') || REP_RETURN_FILES.test(r.text))
  );
  console.log('      قراءات خام متبقية (مبلَّغ عنها):', raw.length);
  if (raw.length) console.log('        ' + raw.map(r => `${r.fn || '(خارج دالة)'} → ${r.text}`).join('\n        '));
  assert.deepEqual(offenders.map(r => r.text), [], 'فيه سطح جديد بيقرا totalValue خام ومش في الجرد');
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
