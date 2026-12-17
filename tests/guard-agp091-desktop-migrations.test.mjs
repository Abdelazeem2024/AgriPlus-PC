/**
 * AGP-091 جزء الديسكتوب (P-039 / U-042) — الهجرات في قاعدة الكمبيوتر.
 *
 * التقرير (صفحة ٤٢–٤٣ على r56) قال تلات عيوب بأرقام أسطر قديمة. على شجرة 1.7.40 الأرقام مختلفة
 * والكود نفسه اتنقل، فالمقيس هنا **السلوك** مش رقم السطر:
 *  (١) فشل هجرة ⇒ يبان (يرمي) ومايتكتبش «مطبَّق». `schema_version` بيتكتب جوه نفس المعاملة، فأي
 *      خطأ بيرجّع المعاملة كلها. المقاس: جدول مكانه VIEW فـ`ALTER TABLE` بتفشل.
 *  (٢) النسخة القبلية: الطابع الزمني بدقة الثانية، فترقيتين في نفس الثانية كانوا بيكتبوا نفس
 *      الاسم و`copyFileSync` بيستبدل النسخة الأولى بصامت.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadDbModule } from './helpers/db-harness.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const backup = require(path.join(ROOT, 'electron', 'backup.cjs'));

let passed = 0, failed = 0;
const test = (name, fn) => {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

test('فشل خطوة هجرة ⇒ بيرمي، و«schema_version» ما بيتقدّمش', () => {
  const fresh = loadDbModule({ tag: 'agp091-broken' });
  const real = fresh.db.initDatabase();
  // قاعدة «قديمة»: نرجّع النسخة لـ1 ونشيل عمود من جدول العملاء، فأول ALTER في الهجرة هيلاقي شغل.
  real.prepare("UPDATE meta SET value = '1' WHERE key = 'schema_version'").run();
  real.exec('PRAGMA foreign_keys = OFF');
  real.exec('CREATE TABLE customers_old AS SELECT id, name, phone, address, region, notes, status, representative_id, opening_balance, created_at, updated_at FROM customers');
  real.exec('DROP TABLE customers');
  real.exec('ALTER TABLE customers_old RENAME TO customers');
  real.exec('PRAGMA foreign_keys = ON');
  let alts = 0;
  // الحقن من تحت: كل `exec` بيمر من هنا، وأول ALTER بيرمي — زي فشل ترقية حقيقي.
  const failing = new Proxy(real, {
    get(target, prop) {
      if (prop === 'exec') {
        return (sql, ...rest) => {
          if (/ALTER\s+TABLE/i.test(String(sql))) { alts += 1; throw new Error('simulated migration failure'); }
          return target.exec(sql, ...rest);
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
  let threw = false;
  try { fresh.db.applySchemaAndMigrations(failing); } catch { threw = true; }
  assert.equal(alts > 0, true, 'الهجرة ما وصلتش لأي ALTER — الحقن مش على المسار');
  assert.equal(threw, true, 'هجرة فاشلة عدّت بصامت');
  const version = real.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;
  assert.equal(String(version), '1', 'النسخة اتقدّمت رغم فشل الهجرة: ' + version);
});

test('هجرة سليمة على نفس القاعدة ⇒ بتكمّل وتكتب النسخة (تحكّم إيجابي)', () => {
  // نفس القاعدة بعد الفشل: النسخة لسه 1. هجرة سليمة لازم تكمّل وتكتب النسخة الحالية.
  const fresh = loadDbModule({ tag: 'agp091-ok' });
  const d = fresh.db.initDatabase();
  fresh.db.applySchemaAndMigrations(d);
  const version = d.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;
  assert.equal(String(version), String(fresh.db.CURRENT_SCHEMA_VERSION), 'النسخة مش مكتوبة بعد هجرة سليمة: ' + version);
  const cols = d.prepare('PRAGMA table_info(returns)').all().map((c) => c.name);
  assert.ok(cols.includes('cancelled'), 'عمود cancelled مش موجود بعد الهجرة');
  assert.ok(cols.includes('total_cost'), 'عمود total_cost مش موجود بعد الهجرة');
});

test('نسختين قبل الترقية في نفس الثانية ⇒ اسمين مختلفين، والأول ما بيتمسحش', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp091-copy-'));
  const when = new Date('2026-12-16T01:00:00Z'); // نفس الثانية بالظبط
  const first = backup.preMigrationCopyPath(dir, 2, 3, when);
  fs.writeFileSync(first, 'FIRST-COPY');
  const second = backup.preMigrationCopyPath(dir, 2, 3, when);
  fs.writeFileSync(second, 'SECOND-COPY');
  assert.notEqual(first, second, 'النسختين اكتبوا نفس الاسم — الأولى اتمسح');
  assert.equal(fs.readFileSync(first, 'utf8'), 'FIRST-COPY', 'النسخة الأولى اتمسحت/اتغيّرت');
  assert.equal(fs.readFileSync(second, 'utf8'), 'SECOND-COPY', 'النسخة التانية غلط');
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل\n`);
process.exit(failed === 0 ? 0 : 1);
