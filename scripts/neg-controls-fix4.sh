#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc5.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "=== 064: التعديل على السطر 295 (جوه getRepresentativeReturnValueBreakdown) ==="
cp src/lib/accounting.ts /tmp/nc5-acc.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
lines=open(p,encoding='utf-8').read().split('\n')
target=None
for i,l in enumerate(lines):
    if "return { value: null, source: 'unknown'" in l and i+1 > 267:
        target=i; break
assert target is not None, 'line not found'
lines[target]="    return { value: roundMoney(linesValue), source: 'lines', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: false };"
open(p,'w',encoding='utf-8').write('\n'.join(lines))
print('064 patched at line', target+1)
PY
BUILD; timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-064.log
cp /tmp/nc5-acc.ts src/lib/accounting.ts

echo "=== 218: فلتر dataDamaged في حساب التكلفة ==="
cp src/lib/accounting.ts /tmp/nc5-acc2.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="    .filter(i => (i as any).dataDamaged !== true)\n    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);"
n=s.count(old)
print('218 occurrences:', n)
assert n == 1, 'anchor not unique'
s=s.replace(old,"    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);",1)
open(p,'w',encoding='utf-8').write(s)
print('218 patched')
PY
BUILD; timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -3 | tee /downloads/pc-neg-218.log
cp /tmp/nc5-acc2.ts src/lib/accounting.ts

echo "=== 223: حماية النسخة في التقليم ==="
cp electron/backupArchive.cjs /tmp/nc5-arch.cjs
python3 - <<'PY'
p='electron/backupArchive.cjs'
s=open(p,encoding='utf-8').read()
old="""  const protect = new Set((Array.isArray(options.protect) ? options.protect : [options.protect])
    .filter(Boolean).map((p) => path.resolve(String(p))));"""
n=s.count(old); print('223 occurrences:', n)
assert n==1, 'anchor not unique'
s=s.replace(old,"  const protect = new Set();",1)
open(p,'w',encoding='utf-8').write(s)
print('223 patched')
PY
BUILD; timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs > /tmp/nc223b.log 2>&1; grep -E "✗|النتيجة" /tmp/nc223b.log | tail -4 | tee /downloads/pc-neg-223.log
cp /tmp/nc5-arch.cjs electron/backupArchive.cjs

BUILD
echo "=== بعد الرجوع ==="
timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-agp223-225-backup-and-manifest.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
