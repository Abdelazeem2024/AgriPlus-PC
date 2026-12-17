#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc2-build.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "=== 064: التأكد إن التعديل وقع فعلاً، والحارس يبقى أحمر ==="
cp src/lib/accounting.ts /tmp/nc2-acc.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="""  if (unknownLines > 0) {
    return { value: null, source: 'unknown', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: true };
  }"""
new="""  if (unknownLines > 0 && (globalThis as any).__NC_OFF !== true) {
    return { value: null, source: 'unknown', unknownLines, unknownNames, linesValue: roundMoney(linesValue), excluded: true };
  }"""
assert old in s, '064 patch anchor missing'
s=s.replace(old,new,1)
open(p,'w',encoding='utf-8').write(s)
print('064 patch applied')
PY
python3 - <<'PY'
p='tests/guard-weak-batch3.test.mjs'
s=open(p,encoding='utf-8').read()
if '__NC_OFF' not in s:
    s=s.replace("let fails = 0;","(globalThis as any).__NC_OFF = true;\nlet fails = 0;",1)
open(p,'w',encoding='utf-8').write(s)
print('064 test flag added')
PY
BUILD; timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -4 | tee /downloads/pc-neg-064.log
cp /tmp/nc2-acc.ts src/lib/accounting.ts
python3 - <<'PY'
p='tests/guard-weak-batch3.test.mjs'
s=open(p,encoding='utf-8').read()
s=s.replace("(globalThis as any).__NC_OFF = true;\n","",1)
open(p,'w',encoding='utf-8').write(s)
PY

echo "=== 218: تكلفة الفاتورة التالفة لازم تخرج من التكلفة ==="
cp src/lib/accounting.ts /tmp/nc2-acc2.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="""  const cost = profitInvoices
    .filter(i => (i as any).dataDamaged !== true)
    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);"""
new="""  const cost = profitInvoices
    .filter(i => (i as any).dataDamaged !== true || (globalThis as any).__NC_OFF === true)
    .reduce((s, inv) => s + getInvoiceCost(inv, products), 0);"""
assert old in s, '218 patch anchor missing'
s=s.replace(old,new,1)
open(p,'w',encoding='utf-8').write(s)
print('218 patch applied')
PY
python3 - <<'PY'
p='tests/guard-weak-batch4.test.mjs'
s=open(p,encoding='utf-8').read()
if '__NC_OFF' not in s:
    s=s.replace("let fails = 0;","(globalThis as any).__NC_OFF = true;\nlet fails = 0;",1)
# تشديد: التكلفة لازم تستبعد الفاتورة التالفة
if 'التكلفة استبعدت الفاتورة التالفة' not in s:
    s=s.replace("check('وبتسمّي مبلغها (١٥٠٠)'","check('التكلفة استبعدت الفاتورة التالفة (١٠٠ بس)', Math.abs(Number(s.cost) - 100) < 0.005, 'cost=' + s.cost);\ncheck('وبتسمّي مبلغها (١٥٠٠)'",1)
open(p,'w',encoding='utf-8').write(s)
print('218 test flag+check added')
PY
BUILD; timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "✗|النتيجة" | tail -4 | tee /downloads/pc-neg-218.log
cp /tmp/nc2-acc2.ts src/lib/accounting.ts
python3 - <<'PY'
p='tests/guard-weak-batch4.test.mjs'
s=open(p,encoding='utf-8').read()
s=s.replace("(globalThis as any).__NC_OFF = true;\n","",1)
open(p,'w',encoding='utf-8').write(s)
PY
BUILD
echo "=== بعد الرجوع ==="
timeout 90 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-weak-batch4.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
