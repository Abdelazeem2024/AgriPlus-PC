#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc6.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "=== 218: شيل عدّ المبيعات المجهولة للفاتورة التالفة ==="
cp src/lib/accounting.ts /tmp/nc6-acc.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="""  for (const inv of damagedInvoices) {
    unknownCostLines += 1;
    unknownCostSales += toAmount((inv as any).total);
  }"""
n=s.count(old); print('occurrences:', n)
assert n==1
s=s.replace(old,"""  for (const inv of damagedInvoices) {
    unknownCostLines += 1;
  }""",1)
open(p,'w',encoding='utf-8').write(s)
print('218 patched')
PY
BUILD; timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-218.log
cp /tmp/nc6-acc.ts src/lib/accounting.ts

echo "=== 223: شيل حماية النسخة (الأقدم) ==="
cp electron/backupArchive.cjs /tmp/nc6-arch.cjs
python3 - <<'PY'
p='electron/backupArchive.cjs'
s=open(p,encoding='utf-8').read()
old="""  const protect = new Set((Array.isArray(options.protect) ? options.protect : [options.protect])
    .filter(Boolean).map((p) => path.resolve(String(p))));"""
assert s.count(old)==1
s=s.replace(old,"  const protect = new Set();",1)
open(p,'w',encoding='utf-8').write(s)
print('223 patched')
PY
BUILD; timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs > /tmp/nc223c.log 2>&1; grep -E "✗|النتيجة|بعد التقليم" /tmp/nc223c.log | tail -4 | tee /downloads/pc-neg-223.log
cp /tmp/nc6-arch.cjs electron/backupArchive.cjs

BUILD
echo "=== بعد الرجوع ==="
timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
