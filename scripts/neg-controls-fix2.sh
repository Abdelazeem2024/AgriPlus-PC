#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc3.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

cp src/lib/accounting.ts /tmp/nc3-acc.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
a="""  if (unknownLines > 0) {"""
b="""  if (unknownLines > 0 && (globalThis as any).__NC_OFF !== true) {"""
assert a in s
s=s.replace(a,b,1)
c="""    .filter(i => (i as any).dataDamaged !== true)"""
d="""    .filter(i => (i as any).dataDamaged !== true || (globalThis as any).__NC_OFF === true)"""
assert c in s
s=s.replace(c,d,1)
open(p,'w',encoding='utf-8').write(s)
print('accounting patched')
PY

cp tests/guard-weak-batch3.test.mjs /tmp/nc3-g3.mjs
cp tests/guard-weak-batch4.test.mjs /tmp/nc3-g4.mjs
python3 - <<'PY'
for p in ['tests/guard-weak-batch3.test.mjs','tests/guard-weak-batch4.test.mjs']:
    s=open(p,encoding='utf-8').read()
    s=s.replace("let fails = 0;","globalThis.__NC_OFF = true;\nlet fails = 0;",1)
    open(p,'w',encoding='utf-8').write(s)
print('guards flagged')
PY
python3 - <<'PY'
p='tests/guard-weak-batch4.test.mjs'
s=open(p,encoding='utf-8').read()
if 'التكلفة استبعدت الفاتورة التالفة' not in s:
    s=s.replace("check('وبتسمّي مبلغها (١٥٠٠)'","check('التكلفة استبعدت الفاتورة التالفة (١٠٠ بس)', Math.abs(Number(s.cost) - 100) < 0.005, 'cost=' + s.cost);\ncheck('وبتسمّي مبلغها (١٥٠٠)'",1)
    open(p,'w',encoding='utf-8').write(s)
    print('218 extra check added')
PY

BUILD
echo "=== 064 + 218 تحت التحكم السالب ==="
timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "✗|النتيجة" | tee /downloads/pc-neg-064.log | tail -4
timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "✗|النتيجة" | tee /downloads/pc-neg-218.log | tail -4

cp /tmp/nc3-acc.ts src/lib/accounting.ts
cp /tmp/nc3-g3.mjs tests/guard-weak-batch3.test.mjs
cp /tmp/nc3-g4.mjs tests/guard-weak-batch4.test.mjs
python3 - <<'PY'
p='tests/guard-weak-batch4.test.mjs'
s=open(p,encoding='utf-8').read()
if 'التكلفة استبعدت الفاتورة التالفة' not in s:
    s=s.replace("check('وبتسمّي مبلغها (١٥٠٠)'","check('التكلفة استبعدت الفاتورة التالفة (١٠٠ بس)', Math.abs(Number(s.cost) - 100) < 0.005, 'cost=' + s.cost);\ncheck('وبتسمّي مبلغها (١٥٠٠)'",1)
    open(p,'w',encoding='utf-8').write(s)
    print('218 extra check kept')
PY
BUILD
echo "=== بعد الرجوع (لازم أخضر) ==="
timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
