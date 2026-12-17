#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/ncA.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "### تصحيح المشهد: سعر شراء النهارده (150) ≠ تكلفة يوم البيع (100) — ده جوهر البند"
cp tests/guard-weak-batch5.test.mjs /tmp/orig_g5.mjs
python3 - <<'PY'
p='tests/guard-weak-batch5.test.mjs'
s=open(p,encoding='utf-8').read()
old="purchasePrice: 100, salePrice: 300"
assert s.count(old)==1, 'fixture anchor count %d' % s.count(old)
s=s.replace(old,"purchasePrice: 150, salePrice: 300",1)
open(p,'w',encoding='utf-8').write(s)
print('fixture updated')
PY
BUILD
echo "### 204 — بلا عطل (لازم أخضر)"
timeout 100 node tests/guard-weak-batch5.test.mjs > /tmp/g5base.log 2>&1
grep -E "✗|النتيجة" /tmp/g5base.log | tail -4

echo "### 204 — مع العطل: التكلفة تتعاد من سعر شراء النهارده"
cp src/store/AppContext.tsx /tmp/orig_appctx.tsx
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
old="""      const itemsRestamped = normalizeCostFlagsOnItems(oldInv.items.map((it, i) => ({ ...it, discountSharePi: restamp[i].sharePi })));"""
assert s.count(old)==1
s=s.replace(old,old+"""
      itemsRestamped.forEach((it: any) => { const pr = (cur.products || []).find((x: any) => x.id === it.productId); if (pr) it.costAtSale = Number((pr as any).purchasePrice) || it.costAtSale; }); // control""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/guard-weak-batch5.test.mjs > /tmp/g204b.log 2>&1
grep -E "✗|النتيجة" /tmp/g204b.log | tail -5 | tee /downloads/pc-neg-204.log
cp /tmp/orig_appctx.tsx src/store/AppContext.tsx

echo "### 210 — مرتجع مندوب بسعر صفر يتسجل بصمت"
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
old="""    const futureWarn = futureDateWarning(r.date, 'تاريخ مرتجع المندوب');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    if (guardUnitRates("""
assert s.count(old)==1, 'count %d' % s.count(old)
s=s.replace(old,"""    const futureWarn = futureDateWarning(r.date, 'تاريخ مرتجع المندوب');
    if (futureWarn && !appConfirm(futureWarn)) return false;
    if (false && guardUnitRates(""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/guard-weak-batch3.test.mjs > /tmp/g210b.log 2>&1
grep -E "✗|النتيجة" /tmp/g210b.log | tail -5 | tee /downloads/pc-neg-210.log
cp /tmp/orig_appctx.tsx src/store/AppContext.tsx

BUILD
echo "### رجوع — الاثنين خضر"
timeout 100 node tests/guard-weak-batch5.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 100 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
git add -A && git -c user.email=dev@local -c user.name=dev commit -q -m "Negative controls 202/204/210 + 038/071; batch5 fixture uses today's purchase price" && git log --oneline -1
