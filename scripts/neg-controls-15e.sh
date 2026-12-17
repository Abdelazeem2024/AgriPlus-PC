#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/ncB.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "### 030 — التطبيع مش ثابت: كل استيراد بيزحزح اليوم"
cp src/lib/importDates.ts /tmp/o_imp.ts
python3 - <<'PY'
p='src/lib/importDates.ts'
s=open(p,encoding='utf-8').read()
old="      kept.push({ ...row, [field]: read.value });"
assert s.count(old)==1, 'count %d' % s.count(old)
s=s.replace(old,"      kept.push({ ...row, [field]: (() => { const d = new Date(read.value); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })() }); // control",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/guard-weak-batch2b.test.mjs > /tmp/g030.log 2>&1
grep -E "✗|النتيجة" /tmp/g030.log | tail -5 | tee /downloads/pc-neg-030.log
cp /tmp/o_imp.ts src/lib/importDates.ts

echo "### 036 — قيمة الاستلام بصفر مقصود بتتعاد من سعر شراء الصنف عند الإقلاع"
cp electron/db.cjs /tmp/o_db.cjs
python3 - <<'PY'
p='electron/db.cjs'
s=open(p,encoding='utf-8').read()
old="""  for (const s of d.stockReceipts || []) {
    s.totalValue = optNum(s.totalValue);"""
assert s.count(old)==1, 'count %d' % s.count(old)
s=s.replace(old,"""  for (const s of d.stockReceipts || []) {
    s.totalValue = optNum(s.totalValue);
    if (!(Number(s.totalValue) > 0)) { // control: الصفر المقصود يتعامل «ناقص» ويتقدّر بسعر شراء النهارده
      const prods = d.products || [];
      s.totalValue = (s.items || []).reduce((sum, it) => { const p = prods.find((x) => x.id === it.productId); return sum + (Number(p && p.purchasePrice) || 0) * (Number(it.quantity) || 0); }, 0);
    }""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/guard-weak-batch2.test.mjs > /tmp/g036.log 2>&1
grep -E "✗|النتيجة" /tmp/g036.log | tail -5 | tee /downloads/pc-neg-036.log
cp /tmp/o_db.cjs electron/db.cjs

echo "### 056/057 — المساعد بيحسب المبيعات بتعريفه"
cp src/lib/ai/queryExecutor.ts /tmp/o_qe.ts
python3 - <<'PY'
p='src/lib/ai/queryExecutor.ts'
s=open(p,encoding='utf-8').read()
old="      const summary = getProfitSummary(invoices, returns, data.products);"
assert s.count(old)==1, 'count %d' % s.count(old)
s=s.replace(old,"""      const summary = { ...getProfitSummary(invoices, returns, data.products), sales: invoices.reduce((x, i) => x + Number(i.total || 0), 0), returnsTotal: returns.reduce((x, r) => x + Number(r.total || 0), 0) }; // control: تعريف تاني""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/guard-weak-batch3.test.mjs > /tmp/g056.log 2>&1
grep -E "✗|النتيجة" /tmp/g056.log | tail -5 | tee /downloads/pc-neg-056-057.log
cp /tmp/o_qe.ts src/lib/ai/queryExecutor.ts

echo "### 052 — ملف الاختبار بيعرّف نسخة محلية من دوال الفلوس"
cp tests/accounting-test.mjs /tmp/o_acct.mjs
printf '\nfunction getCustomerBalance() { return 0; } // control: نسخة محلية\n' >> tests/accounting-test.mjs
timeout 100 node tests/guard-agp052-accounting-test-claims.test.mjs > /tmp/g052.log 2>&1
grep -E "✗|النتيجة" /tmp/g052.log | tail -5 | tee /downloads/pc-neg-052.log
cp /tmp/o_acct.mjs tests/accounting-test.mjs

BUILD
echo "### رجوع — الكل أخضر"
for g in guard-weak-batch2 guard-weak-batch2b guard-weak-batch3 guard-agp052-accounting-test-claims; do printf '%s: ' "$g"; timeout 100 node tests/$g.test.mjs 2>&1 | grep -E "النتيجة" | tail -1; done
