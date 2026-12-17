#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc4.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "=== 064: مرتجع مندوب مختلط — نشيل فرع «مجهول» ==="
cp src/lib/accounting.ts /tmp/nc4-acc.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="    return { value: null, source: 'unknown', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: true };"
assert old in s, '064 anchor missing'
s=s.replace(old,"    return { value: roundMoney(linesValue), source: 'lines', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: false };",1)
open(p,'w',encoding='utf-8').write(s)
print('064 patched (unique anchor)')
PY
BUILD; timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-064.log
cp /tmp/nc4-acc.ts src/lib/accounting.ts

echo "=== 218: تكلفة الفاتورة التالفة ترجع للتكلفة ==="
cp src/lib/accounting.ts /tmp/nc4-acc2.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="    .filter(i => (i as any).dataDamaged !== true)\n    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);"
assert old in s, '218 anchor missing'
s=s.replace(old,"    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);",1)
open(p,'w',encoding='utf-8').write(s)
print('218 patched (unique anchor)')
PY
BUILD; timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-218.log
cp /tmp/nc4-acc2.ts src/lib/accounting.ts

echo "=== 223: التنظيف بيتجاهل النسخة المحمية ==="
cp electron/backupArchive.cjs /tmp/nc4-arch.cjs
python3 - <<'PY'
p='electron/backupArchive.cjs'
s=open(p,encoding='utf-8').read()
old="""  const protect = new Set((Array.isArray(options.protect) ? options.protect : [options.protect])
    .filter(Boolean).map((p) => path.resolve(String(p))));"""
assert old in s, '223 anchor missing'
s=s.replace(old,"  const protect = new Set();",1)
open(p,'w',encoding='utf-8').write(s)
print('223 patched (unique anchor)')
PY
BUILD; timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs > /tmp/nc223.log 2>&1; grep -E "✗|النتيجة" /tmp/nc223.log | tail -4 | tee /downloads/pc-neg-223.log
cp /tmp/nc4-arch.cjs electron/backupArchive.cjs

BUILD
echo "=== بعد الرجوع (لازم أخضر) ==="
timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
