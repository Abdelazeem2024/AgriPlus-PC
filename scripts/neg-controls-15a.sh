#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/nc7.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

run_ctl () { # $1=name $2=guardfile $3=logfile
  BUILD
  timeout 90 node "$2" > /tmp/ctl.log 2>&1
  grep -E "✗|النتيجة" /tmp/ctl.log | tail -4 | tee "$3"
}

echo "=== 038: تاريخ المستند يتقصّ يوم (إزاحة يوم عند الحفظ) ==="
cp electron/db.cjs /tmp/c38.cjs
python3 - <<'PY'
p='electron/db.cjs'
s=open(p,encoding='utf-8').read()
old="    const insInvoice = database.prepare("
assert s.count(old)==1, 'invoice insert anchor not unique'
s=s.replace(old,"    if (typeof inv.date === 'string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(inv.date)) { const d = new Date(inv.date); d.setDate(d.getDate() - 1); inv = { ...inv, date: d.toISOString().slice(0, 10) }; }\n" + old, 1)
open(p,'w',encoding='utf-8').write(s)
print('038 control applied')
PY
run_ctl 038 tests/guard-weak-batch2.test.mjs /downloads/pc-neg-038.log
cp /tmp/c38.cjs electron/db.cjs

echo "=== 071: سطر استلام بصفر غير موسوم (يتجاهله العدّ) ==="
cp src/lib/accounting.ts /tmp/c71.ts
python3 - <<'PY'
p='src/lib/accounting.ts'
s=open(p,encoding='utf-8').read()
old="export function getStockReceiptUnknownCostLines("
assert s.count(old)==1
i=s.index(old)
seg=s[i:i+1500]
print('071 head:', seg[:220].replace(chr(10),' '))
PY
cp /tmp/c71.ts src/lib/accounting.ts

echo "=== 202/204: تعديل الفاتورة ==="
cp src/store/AppContext.tsx /tmp/c202.tsx
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
old="    if (invoiceUpdatesAreNoOp(oldInv, updates) && !(payingNowRequested > 0)) return true;"
assert s.count(old)==1, 'no-op anchor not unique'
s=s.replace(old,"    if (false && invoiceUpdatesAreNoOp(oldInv, updates) && !(payingNowRequested > 0)) return true;",1)
open(p,'w',encoding='utf-8').write(s)
print('202/204 control applied (no-op shortcut disabled)')
PY
run_ctl 202204 tests/guard-weak-batch5.test.mjs /downloads/pc-neg-202-204.log
cp /tmp/c202.tsx src/store/AppContext.tsx

BUILD
echo "=== بعد الرجوع ==="
timeout 90 node tests/guard-weak-batch2.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
timeout 90 node tests/guard-weak-batch5.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
