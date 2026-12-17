#!/bin/bash
# تحكمات سالبة: نشيل الفحص مؤقتًا → الحارس لازم يبقى أحمر → نرجّع → أخضر.
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc-build.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "=== 064: مرتجع مندوب مختلط يرجع متوسط بدل مجهول ==="
cp src/lib/accounting.ts /tmp/nc-acc.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
s=s.replace("""  if (unknownLines > 0) {
    return { value: null, source: 'unknown', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: true };
  }""","""  if (unknownLines > 0 && false) {
    return { value: null, source: 'unknown', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: true };
  }""",1)
open(p,'w',encoding='utf-8').write(s)
PY
BUILD; timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-064.log
cp /tmp/nc-acc.ts src/lib/accounting.ts

echo "=== 219: صافي التحصيل بلا خصم الكاش اللي ما اترجعش ==="
cp src/lib/accounting.ts /tmp/nc-acc2.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
s=s.replace("  return roundMoney(gross - refunds - cashKept);","  return roundMoney(gross - refunds);",1)
open(p,'w',encoding='utf-8').write(s)
PY
BUILD; timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-219.log
cp /tmp/nc-acc2.ts src/lib/accounting.ts

echo "=== 218: تكلفة الفاتورة التالفة تتحسب صفراً (ربح وهمي) ==="
cp src/lib/accounting.ts /tmp/nc-acc3.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
s=s.replace("""  const cost = profitInvoices
    .filter(i => (i as any).dataDamaged !== true)
    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);""","""  const cost = profitInvoices
    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);""",1)
open(p,'w',encoding='utf-8').write(s)
PY
BUILD; timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-218.log
cp /tmp/nc-acc3.ts src/lib/accounting.ts

echo "=== 223: التنظيف بيتجاهل النسخة المحمية ==="
cp electron/backupArchive.cjs /tmp/nc-arch.cjs
python3 - <<'PY'
p='electron/backupArchive.cjs'
s=open(p,encoding='utf-8').read()
s=s.replace("  const protect = new Set((Array.isArray(options.protect) ? options.protect : [options.protect])","  const protect = new Set([]);\n  void (Array.isArray(options.protect) ? options.protect : [options.protect])",1)
open(p,'w',encoding='utf-8').write(s)
PY
BUILD; timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-223.log
cp /tmp/nc-arch.cjs electron/backupArchive.cjs

echo "=== 225: أرضية التسلسل ما بتزيدش ==="
cp electron/updates/manifest.cjs /tmp/nc-man.cjs
python3 - <<'PY'
p='electron/updates/manifest.cjs'
s=open(p,encoding='utf-8').read()
s=s.replace("  return (major * 1_000_000 + minor * 1000 + patch) * SEQUENCE_STEP + 1;","  return SEQUENCE_STEP;",1)
open(p,'w',encoding='utf-8').write(s)
PY
BUILD; timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-225.log
cp /tmp/nc-man.cjs electron/updates/manifest.cjs

BUILD
echo "=== رجعنا الكود — تشغيل سريع للتأكيد ==="
timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
