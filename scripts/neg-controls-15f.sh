#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/ncC.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "### 017 — رصيد الكشف من سطور الفترة بس (العطل القديم)"
cp src/lib/representativeStatement.ts /tmp/o_rs.ts
python3 - <<'PY'
p='src/lib/representativeStatement.ts'
s=open(p,encoding='utf-8').read()
old="  const closing = openingBalance + totalDebit - totalCredit;"
assert s.count(old)==1, 'count %d' % s.count(old)
s=s.replace(old,"  const closing = totalDebit - totalCredit; // control: حركة الفترة لوحدها",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/phase5-rep-statement-filtered-balance.test.mjs > /tmp/g017.log 2>&1
grep -E "✗|النتيجة" /tmp/g017.log | tail -5 | tee /downloads/pc-neg-017.log
cp /tmp/o_rs.ts src/lib/representativeStatement.ts

echo "### 021 — تحذير المستقبل بيتشال من مسار التحصيل"
cp src/store/AppContext.tsx /tmp/o_ac2.tsx
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
old="    const futureWarn = futureDateWarning(c.date, 'تاريخ التحصيل');"
assert s.count(old)==1, 'count %d' % s.count(old)
s=s.replace(old,"    const futureWarn = null as string | null; // control: مسار التحصيل بلا تحذير",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 100 node tests/audit-pc071-future-date-warning-all-paths.test.mjs > /tmp/g021.log 2>&1
grep -E "✗|النتيجة" /tmp/g021.log | tail -5 | tee /downloads/pc-neg-021.log
cp /tmp/o_ac2.tsx src/store/AppContext.tsx

echo "### 018 — سطر «كاش اتدفع ولم يُرَد» بتاريخ المرتجع مش الإلغاء"
cp src/lib/returnCancel.ts /tmp/o_rc.ts
python3 - <<'PY'
p='src/lib/returnCancel.ts'
s=open(p,encoding='utf-8').read()
old="  const at = String((ret && (ret as any).cancelledAt) || '').trim();"
assert s.count(old)==1, 'count %d' % s.count(old)
s=s.replace(old,"  const at = String((ret && ((ret as any).date || (ret as any).cancelledAt)) || '').trim(); // control: تاريخ المرتجع",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 110 node tests/guard-pc050-cash-kept-date-and-summary.test.mjs > /tmp/g018.log 2>&1
grep -E "✗|النتيجة" /tmp/g018.log | tail -5 | tee /downloads/pc-neg-018.log
cp /tmp/o_rc.ts src/lib/returnCancel.ts

BUILD
echo "### رجوع"
for g in phase5-rep-statement-filtered-balance audit-pc071-future-date-warning-all-paths guard-pc050-cash-kept-date-and-summary; do printf '%s: ' "$g"; timeout 110 node tests/$g.test.mjs 2>&1 | grep -E "النتيجة" | tail -1; done
echo "=== 027 تكلفة التسوية ==="
sed -n '649,700p' src/lib/openingInventory.ts | grep -n "unitCost\|cost\|increase\|delta" | head -10
