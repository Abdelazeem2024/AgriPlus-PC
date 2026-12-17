#!/bin/sh
# بوابة عدّاد التنفيذ على دفعات — حالة محفوظة في /tmp/gate-state، فتشتغل على دفعات بين الجلسات.
# كل دفعة 25 ملف (المقاس: 25 ملف في 6 ثواني بتزامن 10، وأبطأ ملف ممكن ياخد 60 ثانية).
set -u
TOTAL=$(node -e "const fs=require('fs'),p=require('path');let n=0;(function w(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(e.name==='node_modules')continue;if(e.isDirectory()&&(e.name==='helpers'||e.name==='reviewer')&&p.basename(d)==='tests')continue;const f=p.join(d,e.name);if(e.isDirectory()){w(f);continue}if(!/\.(mjs|cjs)$/.test(e.name))continue;if(e.name.startsWith('_')||e.name.startsWith('.'))continue;if(f===p.join('tests','reviewer','common.cjs'))continue;n++}})( 'tests');console.log(n)")
STATE=/tmp/gate-state
touch "$STATE"
BATCH=12
while :; do
  OFF=0
  while grep -qx "$OFF" "$STATE" 2>/dev/null; do OFF=$((OFF + BATCH)); done
  if [ "$OFF" -ge "$TOTAL" ]; then echo "خلصت: $TOTAL ملف"; break; fi
  echo "== دفعة offset=$OFF من $TOTAL"
  AGRI_EXEC_CONCURRENCY=4 node scripts/exec-count-gate.mjs --offset "$OFF" --limit "$BATCH" > /tmp/gate-batch-$OFF.log 2>&1
  grep -E '^ملفات|أحمر|وقع|تأكيد فشل|حراس ما نفّذوش' /tmp/gate-batch-$OFF.log | head -6
  echo "$OFF" >> "$STATE"
  # لو الدفعة وقعت في ملف بطيء، اللي بعدها بيكمّل — الحالة محفوظة
done
