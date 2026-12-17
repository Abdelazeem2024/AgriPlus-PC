#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/ncD.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "### 027 — تكلفة النقص في تسوية أول المدة تترجع صفر (العطل القديم)"
cp src/lib/openingInventory.ts /tmp/o_oi.ts
python3 - <<'PY'
p='src/lib/openingInventory.ts'
s=open(p,encoding='utf-8').read()
old="""      } else {
        item.unitCost = roundRate(Number(consumed.averageCost) || 0);
      }"""
assert s.count(old)==1, 'count %d' % s.count(old)
s=s.replace(old,"""      } else {
        item.unitCost = 0; // control: سطر النقص يتسجّل بتكلفة صفر
      }""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 110 node tests/audit-opening-adjustment-cost.test.mjs > /tmp/g027.log 2>&1
grep -E "✗|النتيجة" /tmp/g027.log | tail -6 | tee /downloads/pc-neg-027.log
cp /tmp/o_oi.ts src/lib/openingInventory.ts

echo "### 029 — سطح المساعد بيحسب المبيعات بتعريفه (صف مقارنة لازم يفرق)"
cp src/lib/ai/queryExecutor.ts /tmp/o_qe4.ts
python3 - <<'PY'
p='src/lib/ai/queryExecutor.ts'
s=open(p,encoding='utf-8').read()
old="      const netTotal = sumAmounts(invoices, (i: any) => i.total);"
assert s.count(old)==1
s=s.replace(old,"      const netTotal = sumAmounts(invoices, (i: any) => i.total) - (data.returns || []).filter((r: any) => r.cancelled).reduce((x, r: any) => x + Number(r.total || 0), 0); // control",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 110 node tests/simulate-workday.test.mjs > /tmp/g029.log 2>&1
grep -E "صفوف مقارنة|فروق|✗" /tmp/g029.log | tail -5 | tee /downloads/pc-neg-029.log
cp /tmp/o_qe4.ts src/lib/ai/queryExecutor.ts

BUILD
echo "### رجوع"
printf '027: '; timeout 110 node tests/audit-opening-adjustment-cost.test.mjs 2>&1 | grep -E "النتيجة|خلاصة" | tail -1
printf '029: '; timeout 110 node tests/simulate-workday.test.mjs 2>&1 | grep -E "صفوف مقارنة" | tail -1
