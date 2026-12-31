#!/bin/sh
# بناء زيب الإصدار + تحقّق إلزامي من محتواه. أي ملف ناقص = فشل باسمه.
# الاستخدام: sh scripts/build-release-zip.sh /tmp/agri-plus-X.Y.Z.zip
set -eu
OUT="${1:?استخدم: sh scripts/build-release-zip.sh <zip-path>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$(mktemp -d)"
trap 'rm -rf "$SRC"' EXIT
cd "$ROOT"
# ١٢ ديسمبر (التقاط المراجع): الزيب اللي اتسلّم كان فيه `dist` مبني من كوميت أقدم من المصدر
# (الباندل بيحمل ختم بناء قديم) — والحارس `tip30-dist-freshness-gate` **ما قفشهوش** (مقاس:
# تبديل بايت في dist/index.html ⇒ لسه 6/6). البناء بقى جزء من بناء الزيب نفسه: البيان ثم vite
# build ثم التغليف. `--no-build` للمعاينة فقط.
node -e "require('./scripts/gitattributes-gate.cjs').assertGitattributes(process.cwd())"
if [ "${2:-}" != "--no-build" ]; then
  # عالٍ ١٤: الختم يُولَّد آخر خطوة قبل الباندل، والبيان بعده — لا ختم قديم في شحنة جديدة.
  node scripts/build-stamp.cjs
  npx vite build
  node scripts/build-integrity-manifest.cjs
fi
# تعريف الشحنة الواحد (scripts/build-stamp.cjs isExcludedFromShipment):
# المستثنى على أي عمق هنا هو نفسه المستثنى من الختم وبوابة الزيب.
tar -cf - \
  --exclude=node_modules --exclude=.git --exclude=license-generator --exclude=evidence --exclude=release \
  --exclude='*.orig' --exclude='*.rej' --exclude='*.zip' --exclude='*.pem' --exclude='*.key' \
  --exclude='.env' --exclude='.env.*' --exclude='*/.env' --exclude='*/.env.*' \
  --exclude='.paper-*' --exclude='.jsdom-app-*' --exclude='.tmp-*' \
  --exclude='.ssr-shell-*' --exclude='.print-truth-*' --exclude=tests/reviewer \
  --exclude='electron/.security-src' \
  --exclude='__*' --exclude='*/__*' --exclude='zz_probe*' --exclude='*/zz_probe*' . 2>/dev/null | tar -xf - -C "$SRC"
rm -f "$OUT"
( cd "$SRC" && zip -qr "$OUT" . )
node "$ROOT/scripts/verify-zip-contents.mjs" "$OUT" --source "$ROOT"
sha256sum "$OUT"
stat -c '%s bytes' "$OUT"
