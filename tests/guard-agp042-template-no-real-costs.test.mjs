/**
 * AGP-042 (متبقية من السابق): «نموذج الاستيراد يسّرب أسعار شراء حقيقية رغم قفل الأرباح».
 * قبل الإصلاح: زرار «نموذج CSV/XLSX» في جرد أول المدة كان بيكتب أول ٣ أصناف بأسعار شراء المحل
 * الحقيقية في الملف — أي حد بيفتح الشاشة (حتى بأرباح مقفولة) ينزّل تكاليفه.
 *
 * الحارس بيمسك ملف الـCSV النازل فعلاً من نفس الدالة اللي الزرار بيناديها، ويقارن:
 * أرباح مقفولة ⇒ مفيش سعر شراء حقيقي في الملف · أرباح مفتوحة ⇒ الأسعار بتظهر عادي (الباب مش مقفول دايماً).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import esbuild from 'esbuild';
import { JSDOM } from 'jsdom';

const ROOT = process.cwd();
const out = path.join(os.tmpdir(), `agp042-${process.pid}.mjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/lib/openingInventory.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent', jsx: 'automatic', loader: { '.ttf': 'dataurl' }, external: ['xlsx'] });
const mod = await import(out);
assert.equal(typeof mod.downloadOpeningTemplateCsv, 'function', 'downloadOpeningTemplateCsv مش موجودة');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.Blob = dom.window.Blob;
const captured = [];
globalThis.URL.createObjectURL = (blob) => { captured.push(blob); return 'blob:test-' + captured.length; };
globalThis.URL.revokeObjectURL = () => {};

const products = [
  { id: 'p1', name: 'مانكوزيب ٨٠٪', unit: 'كيلو', purchasePrice: 777, salePrice: 900, currentStock: 0, minStock: 0, company: 'شركة النيل' },
  { id: 'p2', name: 'أميدا كلوبرايد', unit: 'عبوة', purchasePrice: 654, salePrice: 800, currentStock: 0, minStock: 0, company: 'شركة أ' }
];
const textOfLastBlob = async () => (captured.length ? await captured[captured.length - 1].text() : '');

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); globalThis.__agriCheck?.(ok ? 1 : 0, ok ? 0 : 1);  ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — متوقع ${JSON.stringify(want)} · مقاس ${JSON.stringify(got)}`}`); };

// ١) أرباح مقفولة — من الزرار اللي في الشاشة (نفس الترتيب: المنتجات ثم القفل)
mod.downloadOpeningTemplateCsv(products, true);
const locked = await textOfLastBlob();
eq('١) الملف النازل بأرباح مقفولة ما فيهوش سعر 777', locked.includes('777'), false);
eq('٢) ولا سعر 654', locked.includes('654'), false);
eq('٣) والنموذج لسه بيتنزّل وفيه رؤوس الأعمدة', locked.includes('سعر التكلفة'), true);

// ٢) أرباح مفتوحة — النموذج بيرجع لأصناف المحل بأسعارها
mod.downloadOpeningTemplateCsv(products, false);
const open = await textOfLastBlob();
eq('٤) بأرباح مفتوحة سعر 777 ظاهر في النموذج', open.includes('777'), true);

// ٣) ونفس المصدر اللي الـXLSX بياخد منه صفوفه
const rowsLocked = mod.buildOpeningTemplateRows(products, true).rows.flat().map(String).join(' | ');
const rowsOpen = mod.buildOpeningTemplateRows(products, false).rows.flat().map(String).join(' | ');
eq('٥) صفوف الـXLSX بأرباح مقفولة ما فيهاش 777', /777|654/.test(rowsLocked), false);
eq('٦) وصوفه بأرباح مفتوحة فيها أسعار المحل', /777/.test(rowsOpen), true);

assert.equal(fail, 0, 'في فحوصات فاشلة');
console.log(`\nالنتيجة: ${pass} ناجح · ${fail} فاشل`);
process.exit(fail ? 1 : 0);
