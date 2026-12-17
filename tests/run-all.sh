#!/bin/bash
# الجولة الكاملة: كل ملف في tests/ لوحده، وسطر نتيجة لكل ملف.
#
# التشغيل:   bash tests/run-all.sh [ملف-اللوج] [قائمة-ملفات اختيارية]
#           bash tests/run-all.sh /tmp/suite.log
#           bash tests/run-all.sh /tmp/suite.log "$(ls tests/*.mjs | head -70)"   # نص الجولة
#
# من فين جاي رقم «448/448»: من هذا السكربت. بيلف على كل tests/*.mjs وtests/*.cjs (448 ملفاً)،
# بيشغّل كل ملف في عملية node مستقلة، ولو خرج الملف فيه NODE_MODULE_VERSION (better-sqlite3 مبني
# لـABI تاني) بيعيده بـELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron — نفس البايندري
# اللي بيتشحن. العمود runner بيقول مين شغّل الملف. رقم 448 مش من package.json "test" (ده بيشغّل 9 ملفات).
cd "$(dirname "$0")/.." || exit 1
LOG="${1:-/tmp/agri-suite.log}"
# سطر الأصل: اللوج بيثبت بنفسه هو من أنهي تب — مكتوب من السويت مش بإيد حد.
COMMIT="$(git rev-parse HEAD)"
TREE="$(git rev-parse "HEAD^{tree}")"
DIRTY="$(git status --porcelain | wc -l | tr -d ' ')"
if [ "$DIRTY" != "0" ]; then
  echo "# REFUSED: الشجرة فيها $DIRTY ملف معدّل/غير متعقَّب — السويت بيرفض يقيس شجرة مش مطابقة للـsha" | tee -a "$LOG"
  exit 2
fi
if [ -n "$SUITE_EXPECT_COMMIT" ] && [ "$SUITE_EXPECT_COMMIT" != "$COMMIT" ]; then
  echo "# REFUSED: التب $COMMIT مش $SUITE_EXPECT_COMMIT" | tee -a "$LOG"
  exit 2
fi
if [ "${SUITE_APPEND:-0}" = "1" ] && [ -s "$LOG" ]; then
  echo "# part $(( $(grep -c '^# part ' "$LOG") + 1 )) — $COMMIT" >> "$LOG"
else
  {
    echo "# suite-log v2"
    echo "# commit: $COMMIT"
    echo "# tree: $TREE"
    echo "# started: $(date -Iseconds)"
    echo "# files: $(ls tests/*.mjs tests/*.cjs | wc -l | tr -d ' ')"
    echo "# part 1 — $COMMIT"
  } > "$LOG"
fi
pass=0; fail=0
# tip30-بوابة-الباندل: البيان بيتولّد في البناء، فلو حد لمّس electron/*.cjs من غير بناء،
# فحص السلامة بيدخّل البرنامج وضع القراءة فقط وكل تست بيكتب بيفشل بسبب مش متعلّق بيه.
if [ -f scripts/build-integrity-manifest.cjs ] && [ "${SUITE_APPEND:-0}" != "1" ]; then
  node scripts/build-integrity-manifest.cjs >/dev/null 2>&1 || true
fi
FILES="${2:-tests/*.mjs tests/*.cjs}"
for f in $FILES; do
  out=$(timeout 600 node "$f" 2>&1); rc=$?; runner=node
  if echo "$out" | grep -qE "NODE_MODULE_VERSION|bindings file|was compiled against a different Node"; then
    out=$(ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron "$f" 2>&1); rc=$?; runner=electron
  fi
  summary=$(echo "$out" | grep -oE "النتيجة:.*|Results:.*|[0-9]+ passed, [0-9]+ failed" | tail -1)
  [ -z "$summary" ] && summary="(مفيش سطر نتيجة)"
  echo "$f | rc=$rc | runner=$runner | $summary" | tee -a "$LOG"
  if [ $rc -eq 0 ]; then pass=$((pass+1)); else fail=$((fail+1)); fi
done
echo "المجموع: $pass ناجح، $fail فاشل من $((pass+fail)) ملف" | tee -a "$LOG"
ALL=$(grep -c '| rc=' "$LOG")
GREEN=$(grep '| rc=' "$LOG" | grep -c 'rc=0')
echo "# TOTAL: $GREEN ناجح، $((ALL-GREEN)) فاشل من $ALL ملف | commit $COMMIT | tree $TREE | انتهى $(date -Iseconds)" | tee -a "$LOG"
[ "$GREEN" = "$ALL" ] && [ $fail -eq 0 ]
