/**
 * حارس سلوكي: الاستعادة وفي الشاشة شغل غير محفوظ.
 *
 * قبل: كان حارس بيقيس ٤ regex على نص المصدر وترتيبه — يعني لو السؤال اتحط جوه
 * `if (hasUnsavedWork && false)` الحارس يفضل أخضر والاستعادة بتمسح بلا سؤال.
 *
 * دلوقتي: الشاشة الحقيقية بتركّب، العلم `__AGRI_UNSAVED_WORK__` بيتحط زي ما شاشة
 * الفاتورة بتحطّه، وبنضغط «استعادة» ونشوف: **السؤال اتعرض للموظف؟** و**`backupRestoreArchive`
 * اتنادى ولا لأ؟**
 */
import assert from 'node:assert/strict';
import { mountApp } from './helpers/appcontext-harness.mjs';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const data = {
  products: [], customers: [], representatives: [], invoices: [], collections: [], returns: [],
  stockReceipts: [], inventoryLayers: [], representativeReturns: [], payments: [], stockMovements: [],
  openingInventoryDocs: [], openingInventoryAdjustments: [],
  settings: { name: 'المحل', phone: '', currency: 'ج.م', profitPassword: '', backupBeforeRestore: true },
  license: { activated: true, type: 'permanent', machineId: 'AAAA' }, auditLogs: [], trialStart: '2026-01-01'
};

const ARCHIVE = '/backups/backup-2026-12-11.agri';
let restoreCalls = 0;
let confirms = [];

const ctx = await mountApp({
  data,
  page: 'components/BackupRestoreSection',
  electronAPI: {
    backupExportArchive: async () => ({ success: true }),
    backupGetConfig: async () => ({ success: true, config: { backupBeforeRestore: true, folder: '' } }),
    backupListFiles: async () => ({ success: true, files: [] }),
    backupPickFile: async () => ({ canceled: false, filePath: ARCHIVE }),
    backupInspectArchive: async () => ({
      success: true, filePath: ARCHIVE, ownArchive: true, counts: { invoices: 3, customers: 2 },
      needsPassword: false, requiresOwnConfirm: false, takenAt: '2026-12-11T09:00:00.000Z'
    }),
    backupRestoreArchive: async () => { restoreCalls++; return { success: true }; },
    showConfirmSync: (msg) => { confirms.push(String(msg && msg.message ? msg.message : msg)); return true; }
  }
});
await ctx.flush(400);

const root = ctx.window.document.getElementById('root');
const clickText = async (label) => {
  const btns = Array.from(root.querySelectorAll('button'));
  const b = btns.find(x => (x.textContent || '').replace(/\s+/g, ' ').includes(label));
  if (!b) throw new Error('مفيش زرار «' + label + '» — الموجود: ' + btns.map(x => (x.textContent || '').trim().slice(0, 20)).join(' | '));
  b.dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true }));
  await ctx.flush(400);
};

// شغل غير محفوظ: نفس العلم اللي شاشة الفاتورة بتحطّه
ctx.window.__AGRI_UNSAVED_WORK__ = true;

/** ترتيب الأحداث: لازم السؤال يتسجّل **قبل** نداء الاستعادة، مش بعده. */
const events = [];
const origConfirm = ctx.window.electronAPI.showConfirmSync;
ctx.window.electronAPI.showConfirmSync = (m) => { events.push('confirm'); return origConfirm(m); };
const origRestore = ctx.window.electronAPI.backupRestoreArchive;
ctx.window.electronAPI.backupRestoreArchive = async (o) => { events.push('restore'); return origRestore(o); };

await test('تجهيز: شاشة النسخ الاحتياطي ظهرت', () => {
  const t = (root.textContent || '');
  assert.ok(t.length > 50, 'الشاشة فاضية');
});

/** يستنى الزرار يظهر (الواجهة بتفتح المعاينة بعد الفحص) بدل ما يفترض إنه جاهز. */
async function clickWhenReady(label, tries = 12) {
  for (let i = 0; i < tries; i++) {
    const btns = Array.from(root.querySelectorAll('button'));
    const b = btns.find(x => (x.textContent || '').replace(/\s+/g, ' ').includes(label));
    if (b) { b.dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true })); await ctx.flush(400); return true; }
    await ctx.flush(200);
  }
  throw new Error('مفيش زرار «' + label + '» — الموجود: ' + Array.from(root.querySelectorAll('button')).map(x => (x.textContent || '').trim().slice(0, 24)).join(' | '));
}

await test('١) الاستعادة وفي الشاشة شغل غير محفوظ ⇒ السؤال بيتعرض للموظف قبل الاستبدال', async () => {
  confirms = []; events.length = 0; restoreCalls = 0;
  // ١١ ديسمبر — تعديل مصرَّح على الحارس (كسر القارئ A): كان بيضغط مرة واحدة ويفترض إن المعاينة
  // جاهزة، فما بيوصلش لخطوة التأكيد أصلاً ويفشل بقوله «مفيش سؤال». بقى بيستنى الزرار يظهر،
  // وبيسجّل ترتيب الأحداث.
  await clickWhenReady('استعادة نسخة احتياطية');
  await clickWhenReady('تأكيد الاستعادة');
  const askedByDialog = confirms.some(c => /مش محفوظ|غير محفوظ|تضيّع|هيضيع/.test(c));
  const askedInUi = /شغل غير محفوظ|هيضيع/.test(root.textContent || '');
  assert.ok(askedByDialog || askedInUi, 'مفيش أي سؤال عن الشغل غير المحفوظ — لا على الشاشة ولا في الحوار. الحوارات: ' + JSON.stringify(confirms));
  // الترتيب: السؤال قبل النداء
  const ci = events.indexOf('confirm');
  const ri = events.indexOf('restore');
  assert.ok(ci >= 0, 'الحوار ما اتناداش خالص');
  assert.ok(ri >= 0, 'الاستعادة ما اتنادتش (المسار ما وصلش للتنفيذ)');
  assert.ok(ci < ri, 'الاستعادة اتنفذت قبل السؤال — الشغل غير المحفوظ اتمسح');
});

await test('٢) لو الموظف قال «لأ» ⇒ الاستعادة ما بتتنفذش', async () => {
  // الحوار يرفض من هنا — نفس مسار الإنتاج
  ctx.window.electronAPI.showConfirmSync = (msg) => { confirms.push(String(msg && msg.message ? msg.message : msg)); return false; };
  restoreCalls = 0; events.length = 0;
  await clickWhenReady('استعادة نسخة احتياطية');
  await clickWhenReady('تأكيد الاستعادة');
  assert.equal(restoreCalls, 0, 'الاستعادة اتنفذت والموظف رفض — الشغل غير المحفوظ اتمسح');
  assert.equal(events.includes('restore'), false, 'نداء الاستعادة حصل بعد الرفض');
});

await ctx.unmount();

console.log(`\n  النتيجة: ${passed} ناجحة، ${failed} فاشلة\n`);
process.exit(failed ? 1 : 0);
