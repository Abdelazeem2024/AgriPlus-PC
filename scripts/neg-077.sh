#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
cp electron/sync/syncQueue.cjs /tmp/sq3.cjs
python3 - <<'PY'
p='electron/sync/syncQueue.cjs'
s=open(p,encoding='utf-8').read()
old="    const balance = Math.round((Number(r.opening) + Number(r.inv) - Number(r.col) - Number(r.ret) + Number(r.refund) + Number(r.kept)) * 100) / 100;"
assert old in s, 'balance anchor missing'
s=s.replace(old, "    const balance = Math.round((Number(r.opening) + Number(r.inv) - Number(r.col) - Number(r.ret) + Number(r.refund) + Number(r.kept)) * 100) / 100 + 7;", 1)
open(p,'w',encoding='utf-8').write(s)
print('077 control applied on balance line')
PY
timeout 90 node tests/guard-agp077-phone-balance-matches-core.test.mjs > /tmp/c77c.log 2>&1
grep -E "✗|النتيجة|النواة=" /tmp/c77c.log | tail -3 | tee /downloads/pc-neg-077.log
cp /tmp/sq3.cjs electron/sync/syncQueue.cjs
echo "--- بعد الرجوع ---"
timeout 90 node tests/guard-agp077-phone-balance-matches-core.test.mjs 2>&1 | grep -E "النتيجة" | tail -1
