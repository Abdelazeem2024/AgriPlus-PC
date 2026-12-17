#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/ncF.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "### 157 إعادة — بلا TS syntax"
cp electron/main.cjs /tmp/t_main.cjs
python3 - <<'PY'
p='electron/main.cjs'
s=open(p,encoding='utf-8').read()
old="    const frame = event && (event.senderFrame || null);"
assert s.count(old)==1
s=s.replace(old,"    const frame = null; // control: تحقق المصدر بيتشال",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 110 node tests/guard-agp157-ipc-sender-check.test.mjs > /tmp/t157.log 2>&1
grep -E "✗|PASS|FAIL|خلاصة" /tmp/t157.log | tail -4 | tee /downloads/pc-sample-157.log
cp /tmp/t_main.cjs electron/main.cjs

echo "### 146 إعادة — موقع فحص الفواتير"
cp electron/db.cjs /tmp/t_db.cjs
python3 - <<'PY'
p='electron/db.cjs'
s=open(p,encoding='utf-8').read()
i=s.index('damagedJsonCells.push({', s.index('json_valid'))
s=s[:i]+'if (false) '+s[i:]
open(p,'w',encoding='utf-8').write(s)
print('applied (invoice scan site disabled)')
PY
BUILD
timeout 110 node tests/guard-agp146-damaged-json-cell-not-silent.test.mjs > /tmp/t146.log 2>&1
grep -E "✗|خلاصة" /tmp/t146.log | tail -4 | tee /downloads/pc-sample-146.log
cp /tmp/t_db.cjs electron/db.cjs

echo "### 026 إعادة — المسار التاني (DELETE FROM audit_logs في clearAll)"
cp electron/db.cjs /tmp/t_db2.cjs
python3 - <<'PY'
p='electron/db.cjs'
s=open(p,encoding='utf-8').read()
lines=s.split('\n')
hit=[n for n,l in enumerate(lines) if 'DELETE FROM audit_logs;' in l]
print('sites:', hit)
for n in hit:
    lines[n]='      // control: السطر ده اتشال'
open(p,'w',encoding='utf-8').write('\n'.join(lines))
print('applied')
PY
BUILD
timeout 110 node tests/guard-pc026-clear-wipes-audit.test.mjs > /tmp/t026.log 2>&1
grep -E "✗|PASS|FAIL|خلاصة" /tmp/t026.log | tail -4 | tee /downloads/pc-sample-026.log
cp /tmp/t_db2.cjs electron/db.cjs

BUILD
echo "### رجوع"
for g in guard-agp157-ipc-sender-check guard-agp146-damaged-json-cell-not-silent guard-pc026-clear-wipes-audit; do printf '%s: ' "$g"; timeout 110 node tests/$g.test.mjs 2>&1 | grep -E "PASS|FAIL|خلاصة" | tail -1; done
