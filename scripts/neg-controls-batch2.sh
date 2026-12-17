#!/bin/bash
# تحكم سالب رخيص: نشيل الفحص مؤقتًا، نشغّل الحارس، لازم يبقى أحمر، ونرجّع.
set -u
cd /downloads/pc/agriplus-pc-tree
run() { timeout 90 node "$1" 2>&1 | grep -E "✗|النتيجة" | tail -3; }

echo "=== 037: حذف مستند أول المدة المعتمد ==="
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
s=s.replace("if (!target || target.status === 'approved') return;","if (!target) return;",1)
open(p,'w',encoding='utf-8').write(s)
PY
node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/v1.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1
run tests/guard-weak-batch2b.test.mjs | tee /downloads/pc-neg-037.log
git checkout -- src/store/AppContext.tsx

echo "=== 048: سقف مبلغ الفاتورة ==="
python3 - <<'PY'
p='src/lib/limits.ts'
s=open(p,encoding='utf-8').read()
s=s.replace("export const MAX_INVOICE_TOTAL = 50_000_000;","export const MAX_INVOICE_TOTAL = 5_000_000_000;",1)
open(p,'w',encoding='utf-8').write(s)
PY
node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/v2.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1
run tests/guard-weak-batch2b.test.mjs | tee /downloads/pc-neg-048.log
git checkout -- src/lib/limits.ts

echo "=== 034: تحصيل بلا عميل ==="
grep -n "لا يمكن تسجيل تحصيل\|تحصيل بلا عميل\|customerId" src/store/AppContext.tsx | grep -n "addCollection" | head -2
python3 - <<'PY'
p='src/store/AppContext.tsx'
s=open(p,encoding='utf-8').read()
i=s.index('const addCollection = ')
seg=s[i:i+2500]
print('--- addCollection head ---')
print(seg[:1200])
PY
