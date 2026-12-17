/**
 * المرحلة 1 — كشف الاستعادة (أ)(ب)(ج)(د):
 * (أ) تحذير بالتاريخ لا بمقارنة عددين، (ب) كلمات عمّا سيُحذف، (ج) بعد الاستعادة يُقال ما حُذف فعلاً،
 * (د) نسخة الأمان هي طريق الرجوع الوحيد (وإن لم تُنشأ فلا طريق).
 *
 * الجزء الثاني يعمل على أرشيف حقيقي: يُنشأ أرشيف، تُضاف فاتورة بعده، ثم يُفحص — فيجب أن يقول
 * الفحص «فاتورة واحدة ستُحذف» ويعطي تاريخ النسخة وتاريخ آخر حركة.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadArchiveModule, basePayload } from './helpers/db-harness.mjs';
import { buildAppContextBundle } from './helpers/app-context-harness.mjs';
import esbuild from 'esbuild';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const ROOT = process.cwd();
async function loadDisclosure() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-disclose-'));
  const outfile = path.join(dir, 'restoreDisclosure.mjs');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'lib', 'restoreDisclosure.ts')],
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent'
  });
  return import('file://' + outfile);
}

console.log('\n=== كشف الاستعادة: التاريخ، ما سيُحذف، ما حُذف، طريق الرجوع ===\n');
const D = await loadDisclosure();

await test('R1 التحذير يقول تاريخ النسخة وتاريخ آخر حركة، لا عددين', () => {
  // الصيغة نفسها المستخدمة في بقية البرنامج (formatDate: ar-EG بشهر مختصر)، لا صيغة ثانية
  const fmt = (iso) => new Intl.DateTimeFormat('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(iso));
  const s = D.restoreDateWarning('2026-11-02T09:15:00.000Z', '2026-12-09T20:10:00.000Z');
  assert.ok(s.includes(fmt('2026-11-02T09:15:00.000Z')), 'لا يذكر تاريخ النسخة بصيغة البرنامج: ' + s);
  assert.ok(s.includes(fmt('2026-12-09T20:10:00.000Z')), 'لا يذكر آخر حركة بصيغة البرنامج: ' + s);
  assert.doesNotMatch(s, /\d{2}\/\d{2}\/\d{4}/, 'فيه صيغة تاريخ ثانية: ' + s);
  assert.match(s, /تحذفه/, 'لا يقول إن ما بعد التاريخ يُحذف: ' + s);
  assert.doesNotMatch(s, /سجل فقط|بينما/, 'ما زال يقارن عددين: ' + s);
});

await test('R2 كلمات ما سيُحذف بالأعداد الصحيحة (1، 2، 3، 11، ومختلط)', () => {
  assert.match(D.restoreDeletionWords({ invoices: 1 }), /ستُحذف[\s\S]*فاتورة واحدة/);
  assert.match(D.restoreDeletionWords({ invoices: 2 }), /فاتورتان/);
  assert.match(D.restoreDeletionWords({ invoices: 3 }), /3 فواتير/);
  assert.match(D.restoreDeletionWords({ invoices: 11 }), /11 فاتورة/);
  const mixed = D.restoreDeletionWords({ invoices: 12, customers: 3, collections: 2 });
  assert.match(mixed, /12 فاتورة/, 'العدد الكبير: ' + mixed);
  assert.match(mixed, /3 عملاء/, 'العملاء: ' + mixed);
  assert.match(mixed, /تحصيلان/, 'المثنى: ' + mixed);
  assert.match(D.restoreDeletionWords({}), /لا تحذف من عملك شيئاً/);
});

await test('R3 بعد الاستعادة يُقال ما حُذف، ولا يُقال شيء إن لم يُحذف', () => {
  assert.equal(D.postRestoreRemovedNotice({}), null, 'يقول «حُذف» بلا حذف');
  const s = D.postRestoreRemovedNotice({ invoices: 2, customers: 1 });
  assert.match(s, /حُذف/, 'لا يقول إن شيئاً حُذف: ' + s);
  assert.match(s, /فاتورتان/, 'لا يسمّي الفواتير: ' + s);
  assert.match(s, /عميل واحد/, 'لا يسمّي العميل: ' + s);
});

await test('R4 نسخة الأمان هي طريق الرجوع الوحيد، وبدونها لا طريق', () => {
  assert.match(D.safetyCopyOnlyWayBack(), /الطريق الوحيد/, 'لا يقول إنها الطريق الوحيد');
  assert.match(D.noSafetyCopyWarning(), /لا يوجد أي طريق/, 'لا يحذر عند إلغاء نسخة الأمان');
});

console.log('\n--- على أرشيف حقيقي ---\n');

await test('R5 الفحص يقول ما سيُحذف بالأعداد ويذكر تاريخ النسخة', async () => {
  const { db, backupArchive, userData, work } = loadArchiveModule({ tag: 'disclose' });
  db.saveAllData(basePayload(), { replaceAll: true });
  const ctx = { dbMod: db, licenseMod: { getMachineId: () => 'machine-1' }, userDataDir: userData };
  const archivePath = path.join(work, 'before.agpbackup');
  const made = await backupArchive.createBackupArchive(ctx, { destFilePath: archivePath, reason: 'manual' });
  assert.equal(made.success, true, 'تعذّر إنشاء الأرشيف: ' + JSON.stringify(made));

  // بعد أخذ النسخة: فاتورة جديدة على الجهاز
  const payload = JSON.parse(JSON.stringify(db.loadAllData()));
  delete payload.damagedJsonCells; delete payload.damagedInvoiceIds; delete payload.duplicateNumberIds;
  payload.invoices.push({
    ...payload.invoices[0], id: 'i-after', number: 'INV-261209-0009',
    createdAt: '2026-12-09T20:10:00.000Z', updatedAt: '2026-12-09T20:10:00.000Z', date: '2026-12-09'
  });
  const saved = db.saveAllData(payload);
  assert.equal(saved.success, true, 'تعذّر حفظ الفاتورة الجديدة: ' + JSON.stringify(saved.refusals || saved.error));

  const inspected = await backupArchive.inspectBackupArchive(ctx, archivePath, '');
  assert.equal(inspected.success, true, 'الفحص فشل: ' + JSON.stringify(inspected.error || inspected));
  assert.ok(inspected.restoreImpact, 'الفحص لا يعطي restoreImpact');
  assert.ok(inspected.restoreImpact.backupDate, 'لا تاريخ للنسخة');
  assert.ok(inspected.restoreImpact.liveLatestActivityAt, 'لا تاريخ لآخر حركة على الجهاز');
  assert.equal(inspected.restoreImpact.removedByTable.invoices, 1, 'لم يقل إن فاتورة واحدة ستُحذف: ' + JSON.stringify(inspected.restoreImpact.removedByTable));
  assert.match(D.restoreDeletionWords(inspected.restoreImpact.removedByTable), /فاتورة واحدة/);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة\n`);
process.exit(failed > 0 ? 1 : 0);
