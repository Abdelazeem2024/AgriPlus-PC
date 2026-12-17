#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc8.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "### 038 — إزاحة تاريخ الفاتورة يوم عند الحفظ (مسار الإدخال الحقيقي سطر ٣٣٢٧)"
cp electron/db.cjs /tmp/c38.cjs
python3 - <<'PY'
p='electron/db.cjs'
s=open(p,encoding='utf-8').read()
old="        total: derivedTotal, notes: inv.notes || '', date: inv.date || saveDate,"
assert s.count(old)==1, 'anchor not unique'
s=s.replace(old,"        total: derivedTotal, notes: inv.notes || '', date: (() => { const d = inv.date ? new Date(inv.date) : null; if (!d || isNaN(d.getTime())) return inv.date || saveDate; d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })(),",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 90 node tests/guard-weak-batch2.test.mjs > /tmp/g38.log 2>&1
grep -E "✗|النتيجة" /tmp/g38.log | tail -5 | tee /downloads/pc-neg-038.log
cp /tmp/c38.cjs electron/db.cjs

echo "### 071 — سطور الاستلام المجهولة ما تتسمّاش (تتجاهل)"
cp src/lib/accounting.ts /tmp/c71.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="""      if (!receiptItemCostIsUnknown(item)) continue;
      count += 1;"""
assert s.count(old)==1, 'receipt unknown anchor not unique: %d' % s.count(old)
s=s.replace(old,"""      if (!receiptItemCostIsUnknown(item)) continue;
      continue; // control: البند المجهول يتعدّى بلا تسمية
      count += 1;""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 90 node tests/guard-weak-batch4.test.mjs > /tmp/g71.log 2>&1
grep -E "✗|النتيجة" /tmp/g71.log | tail -5 | tee /downloads/pc-neg-071.log
cp /tmp/c71.ts src/lib/accounting.ts

echo "### 210 — تكلفة البند المجهول تتقدّر بسعر شراء الصنف (العطل القديم)"
cp src/lib/accounting.ts /tmp/c210.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="""  return (inv.items || []).reduce((sum, item) => {
    if (isLineCostUnknown(item)) return sum;
    return sum + toAmount(item.costAtSale) * toAmount(item.quantity);
  }, 0);"""
assert s.count(old)==1, 'getInvoiceCost anchor not unique: %d' % s.count(old)
s=s.replace(old,"""  return (inv.items || []).reduce((sum, item) => {
    if (isLineCostUnknown(item)) {
      const p = (products || []).find(x => x && x.id === (item as any).productId);
      return sum + toAmount((p as any)?.purchasePrice) * toAmount(item.quantity); // control: سقوط لسعر الشراء
    }
    return sum + toAmount(item.costAtSale) * toAmount(item.quantity);
  }, 0);""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 90 node tests/guard-weak-batch3.test.mjs > /tmp/g210.log 2>&1
grep -E "✗|النتيجة" /tmp/g210.log | tail -5 | tee /downloads/pc-neg-210.log
cp /tmp/c210.ts src/lib/accounting.ts

BUILD
echo "### رجوع — الحُرّاس خضر تاني"
for g in guard-weak-batch2 guard-weak-batch3 guard-weak-batch4; do printf '%s: ' "$g"; timeout 90 node tests/$g.test.mjs 2>&1 | grep -E "النتيجة" | tail -1; done
echo "### 202/204 فحوص الحارس"
grep -n "AGP-202\|AGP-204" tests/guard-weak-batch5.test.mjs | head -6
