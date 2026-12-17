#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc9.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }
cp src/store/AppContext.tsx /tmp/orig_appctx.tsx

echo "### 202 — تعديل التاريخ بيغيّر رقم الفاتورة"
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
old="""        items: itemsRestamped,"""
assert s.count(old)==1, 'anchor count %d' % s.count(old)
s=s.replace(old,"""        number: String(oldInv.number) + '-R', // control: الرقم بيتغيّر مع أي تعديل
        items: itemsRestamped,""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/guard-weak-batch5.test.mjs > /tmp/g202.log 2>&1
grep -E "✗|النتيجة" /tmp/g202.log | tail -5 | tee /downloads/pc-neg-202.log
cp /tmp/orig_appctx.tsx src/store/AppContext.tsx

echo "### 204 — تعديل ملاحظة بيعيد تكلفة السطر من سعر شراء الصنف"
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
old="""      const itemsRestamped = normalizeCostFlagsOnItems(oldInv.items.map((it, i) => ({ ...it, discountSharePi: restamp[i].sharePi })));"""
assert s.count(old)==1, 'anchor count %d' % s.count(old)
s=s.replace(old,old+"""
      itemsRestamped.forEach((it: any) => { const pr = (cur.products || []).find((x: any) => x.id === it.productId); if (pr) it.costAtSale = Number((pr as any).purchasePrice) || it.costAtSale; }); // control""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/guard-weak-batch5.test.mjs > /tmp/g204.log 2>&1
grep -E "✗|النتيجة" /tmp/g204.log | tail -5 | tee /downloads/pc-neg-204.log
cp /tmp/orig_appctx.tsx src/store/AppContext.tsx

echo "### 210 — مرتجع مندوب بسعر صفر يتسجل بصمت"
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
old="""    if (guardUnitRates(
      (((r as any).items || []) as any[]).flatMap((it: any, i: number) => [{ label: `سعر بند ${it.productName || i + 1}`, raw: it.unitPrice }])
    )) return false;"""
assert s.count(old)==1, 'anchor count %d' % s.count(old)
s=s.replace(old,old.replace("    if (guardUnitRates(", "    if (false && guardUnitRates("),1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/guard-weak-batch3.test.mjs > /tmp/g210.log 2>&1
grep -E "✗|النتيجة" /tmp/g210.log | tail -5 | tee /downloads/pc-neg-210.log
cp /tmp/orig_appctx.tsx src/store/AppContext.tsx

BUILD
echo "### رجوع"
for g in guard-weak-batch3 guard-weak-batch5; do printf '%s: ' "$g"; timeout 100 node tests/$g.test.mjs 2>&1 | grep -E "النتيجة" | tail -1; done
git status --porcelain | head -5
