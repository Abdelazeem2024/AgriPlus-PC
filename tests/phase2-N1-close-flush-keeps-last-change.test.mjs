/**
 * المرحلة 2 — N1 (الإغلاق): هل يُغلق البرنامج على تغيير لم يُحفظ؟
 *
 * الحالة: حركة واحدة (تعديل عميل) ثم إغلاق فوري قبل أي حركة أخرى. الفلاش كان يكتب النسخة المؤكَّدة
 * وحدها، والحمولة المنتظرة (الحركة + سطر تدقيقها) في pendingCache، فتضيع. القياس على الحمولات
 * المكتوبة نفسها، لا على الشاشة.
 */
import assert from 'node:assert/strict';
import { mountAppProvider } from './helpers/app-context-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const DAY = '2026-12-09';
const shop = (m) => ({
  ...m.emptyData,
  customers: [{ id: 'c1', name: 'مزارع أول', phone: '', address: '', region: '', notes: '', status: 'active', openingBalance: 0, createdAt: DAY, updatedAt: DAY }]
});

console.log('\n=== المرحلة 2 / N1: الإغلاق بعد حركة واحدة ===\n');

await test('N1-إغلاق: تعديل عميل ثم إغلاق فوري ⇒ التعديل وسطر تدقيقه في القاعدة', async () => {
  const m0 = await mountAppProvider({ initialData: null });
  const m = await mountAppProvider({ initialData: shop(m0) });
  const app = m.ctx();
  const done = app.updateCustomer('c1', { name: 'مزارع أول المعدّل' });
  // الإغلاق بعد أن تبدأ الحركة (الطابور ينفّذها في ميكروتاسك) وقبل انتهاء نافذة التأجيل (150 مللي)
  await new Promise((r) => setTimeout(r, 10));
  await m.closeFlush();
  await done;
  const writes = m.saveCalls.filter((p) => Array.isArray(p.customers));
  const last = writes[writes.length - 1] || {};
  const names = (last.customers || []).map((c) => c.name);
  assert.ok(names.includes('مزارع أول المعدّل'), 'الإغلاق كتب نسخة بلا التعديل: ' + JSON.stringify(names));
  const audit = (last.auditLogs || []).some((a) => a.entity === 'customer' && a.action === 'update');
  assert.ok(audit, 'سطر تدقيق التعديل غير موجود في ما كُتب عند الإغلاق');
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
