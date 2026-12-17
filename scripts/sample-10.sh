#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
BUILD() { node scripts/build-stamp.cjs >/dev/null 2>&1; node_modules/.bin/vite build >/tmp/ncE.log 2>&1; node scripts/build-integrity-manifest.cjs >/dev/null 2>&1; }

echo "### عيّنة ١/١٠ — AGP-146: خلية JSON تالفة تتمرّر بصمت"
cp electron/db.cjs /tmp/s_db.cjs
python3 - <<'PY'
p='electron/db.cjs'
s=open(p,encoding='utf-8').read()
old="""    damagedJsonCells.push({"""
assert s.count(old)>=1
s=s.replace(old,"""    if (false) damagedJsonCells.push({""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied (first detection site disabled)')
PY
BUILD
timeout 110 node tests/guard-agp146-damaged-json-cell-not-silent.test.mjs > /tmp/s146.log 2>&1
grep -E "✗|النتيجة|خلاصة" /tmp/s146.log | tail -4 | tee /downloads/pc-sample-146.log
cp /tmp/s_db.cjs electron/db.cjs

echo "### عيّنة ٢/١٠ — AGP-157: تحقق مصدر النداء يتشال"
cp electron/main.cjs /tmp/s_main.cjs
python3 - <<'PY'
p='electron/main.cjs'
s=open(p,encoding='utf-8').read()
old="""    const frame = event && (event.senderFrame || null);"""
assert s.count(old)==1
s=s.replace(old,"""    const frame = null as any; // control: تحقق المصدر بيتشال""",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 110 node tests/guard-agp157-ipc-sender-check.test.mjs > /tmp/s157.log 2>&1
grep -E "✗|النتيجة|خلاصة" /tmp/s157.log | tail -4 | tee /downloads/pc-sample-157.log
cp /tmp/s_main.cjs electron/main.cjs

echo "### عيّنة ٣/١٠ — PC-026: «مسح كل البيانات» ما يمسحش سجل التدقيق"
cp electron/db.cjs /tmp/s_db2.cjs
python3 - <<'PY'
p='electron/db.cjs'
s=open(p,encoding='utf-8').read()
old="    if (replaceTables.includes('auditLogs') && hasTable('auditLogs')) database.exec('DELETE FROM audit_logs;');"
assert s.count(old)==1
s=s.replace(old,"    // control: سجل التدقيق بيفضل بعد المسح",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 110 node tests/guard-pc026-clear-wipes-audit.test.mjs > /tmp/s026.log 2>&1
grep -E "✗|النتيجة|خلاصة" /tmp/s026.log | tail -4 | tee /downloads/pc-sample-026.log
cp /tmp/s_db2.cjs electron/db.cjs

echo "### عيّنة ٤/١٠ — PC-079: الإقرار بيتقدّم فوق عملية مرفوضة"
cp electron/sync/syncQueue.cjs /tmp/s_sq.cjs
python3 - <<'PY'
p='electron/sync/syncQueue.cjs'
s=open(p,encoding='utf-8').read()
old="    appliedSeq = Math.min(appliedSeq, Math.max(0, minRejected - 1));"
assert s.count(old)==1
s=s.replace(old,"    // control: الإقرار بيتقدّم فوق المرفوض",1)
open(p,'w',encoding='utf-8').write(s)
print('applied')
PY
BUILD
timeout 110 node tests/guard-pc079-ack-rejected-seq.test.mjs > /tmp/s079.log 2>&1
grep -E "✗|النتيجة|خلاصة" /tmp/s079.log | tail -4 | tee /downloads/pc-sample-079.log
cp /tmp/s_sq.cjs electron/sync/syncQueue.cjs

BUILD
echo "### رجوع — الأربعة خضر"
for g in guard-agp146-damaged-json-cell-not-silent guard-agp157-ipc-sender-check guard-pc026-clear-wipes-audit guard-pc079-ack-rejected-seq; do printf '%s: ' "$g"; timeout 110 node tests/$g.test.mjs 2>&1 | grep -E "النتيجة|خلاصة" | tail -1; done
