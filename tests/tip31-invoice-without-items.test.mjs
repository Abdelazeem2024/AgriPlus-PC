// قرار المالك (١١/١٢): فاتورة بمبلغ مسدد وبلا أصناف ⇒ تحذير واستمرار، وبتتحفظ فعلاً.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(ROOT, 'node_modules', '.tmp', `itemsgate-${process.pid}.mjs`);
esbuild.buildSync({ stdin: { contents: `export * from ${JSON.stringify(path.join(ROOT, 'src/lib/invoiceSaveGate.ts'))};`, resolveDir: ROOT, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
const { invoiceItemsGate, invoiceSaveGate } = await import(out);
try { fs.unlinkSync(out); } catch { /* ignore */ }

// ١٥ ديسمبر: قرار ١٤ ديسمبر (PC-107) ألغى فرع «هل تريد الاستمرار؟» — المتجر بيرفض حفظ فاتورة
// بلا سطور، فالسؤال كان وعداً بمسار مسدود (الموظف يدوس «نعم» ثم يُرفض). الحارس بقى يقيس القرار
// النافذ: **تنبيه** بيقول إنها مش هتتحفظ، ومفيش «استمرار» في النص.
const withPaid = invoiceItemsGate(0, 100);
assert.equal(withPaid && withPaid.kind, 'alert', 'فاتورة بمبلغ بلا أصناف ما نبّهتش (المفروض تنبيه مش تأكيد)');
assert.match(String(withPaid && withPaid.message), /بدون أصناف/, 'نص التنبيه مش بيقول إنها بدون أصناف');
assert.match(String(withPaid && withPaid.message), /مش بتتحفظ/, 'التنبيه مش بيقول إنها مش هتتحفظ: ' + withPaid?.message);
assert.doesNotMatch(String(withPaid && withPaid.message), /الاستمرار/, 'لسه بيسأل «تريد الاستمرار؟» — مسار مسدود');

const empty = invoiceItemsGate(0, 0);
assert.equal(empty && empty.kind, 'alert', 'فاتورة فاضية تماماً مش بتنبّه');

assert.equal(invoiceItemsGate(2, 0), null, 'فاتورة كاملة طلبت تأكيد');
assert.equal(invoiceItemsGate(2, 50), null, 'فاتورة كاملة بمبلغ طلبت تأكيد');

// البوابة الواحدة (بلا أصناف + سقف ٥٠٬٠٠٠) — بالسلوك مش بنص الشاشة.
// (كان هنا regex على `NewInvoice.tsx` بيدوّر على `currency:` بنقطتين؛ الكود مكتوب `currency`
//  مختصر، فالحارس اتكسر لما الحارس اتوسّع. حارس بيقيس نص الكود بيحمي النص مش المحل.)
assert.equal(invoiceSaveGate({ itemCount: 0, paidNow: 100, total: 100, currency: 'ج.م' })?.kind, 'alert',
  'فاتورة بمبلغ بلا أصناف ما نبّهتش من البوابة الواحدة');
assert.equal(invoiceSaveGate({ itemCount: 0, paidNow: 0, total: 0, currency: 'ج.م' })?.kind, 'alert',
  'فاتورة فاضية تماماً مش بتنبّه من البوابة الواحدة');
assert.equal(invoiceSaveGate({ itemCount: 2, paidNow: 0, total: 50, currency: 'ج.م' }), null,
  'فاتورة سليمة طلبت تأكيد من البوابة الواحدة');
const big = invoiceSaveGate({ itemCount: 2, paidNow: 0, total: 60000, currency: 'ج.م' });
assert.equal(big?.kind, 'confirm', 'فاتورة فوق السقف ما طلبتش تأكيد');
assert.match(String(big?.message), /50[.,٬]?000|٥٠٬٠٠٠|خمسين/, 'رسالة السقف مش بتسمّي السقف: ' + big?.message);
// ١٥ ديسمبر: البوابة انتقلت من الشاشة للستور (قرار: مصدر واحد لكل مسار — فاتورة ٦٠٬٠٠٠ جاية من
// المزامنة كانت بتتحفظ بصفر تنبيهات). الحارس القديم كان بيدوّر على النداء في `NewInvoice.tsx`،
// فبقى بيقيس مكان الكود مش التوصيل. النافذ: الستور بينادي البوابة، والشاشة بتحفظ من خلاله.
const store = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
assert.match(store, /invoiceSaveGate\(\{/, 'الستور مش بينادي البوابة الواحدة');
assert.match(store, /saveGate\.kind === 'alert'[\s\S]{0,80}appAlert\(saveGate\.message\)[\s\S]{0,40}return false/,
  'الستور مش بيمنع الحفظ على التنبيه');
const page = fs.readFileSync(path.join(ROOT, 'src/pages/NewInvoice.tsx'), 'utf8');
assert.match(page, /\baddInvoice\(/, 'الشاشة مش بتحفظ من خلال الستور');
// الرفض في `addInvoice` اتشال. `updateInvoice` ليه رفضه الخاص (تعديل فاتورة لتفضي أصنافها)
// — ده مش بند المالك، وسايبه.
const ctx = fs.readFileSync(path.join(ROOT, 'src/store/AppContext.tsx'), 'utf8');
const refusals = (ctx.match(/أضف صنفاً واحداً على الأقل للفاتورة/g) || []).length;
assert.equal(refusals, 1, 'عدد مواضع الرفض اتغيّر: ' + refusals);

console.log('\nالنتيجة: نجح (11 فحص)');
