#!/bin/bash
# نسخة ويندوز محمولة (portable win-x64) من لينكس — أمر واحد مجرّب ١٧ ديسمبر ٢٠٢٦.
# سبب الـ`--config.win.signAndEditExecutable=false`: بدونها `electron-builder` بينادي
# `signtool.exe` على `resources/whisper-bin/whisper-cli.exe` ⇒ `⨯ wine is required` ويفشل البناء.
# المخرج في `release/win-unpacked` (الكونفيج بيحدد directories.output = release).
set -eu
cd "$(dirname "$0")/.."
VERSION="$(node -e "console.log(require('./package.json').version)")"
OUT="${1:-/downloads/AgriPlus-PC-${VERSION}-portable-win-x64.zip}"
node scripts/update-key-gate.cjs --require
npm run build:app
rm -rf release/win-unpacked
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --win --dir --publish never \
  --config.win.signAndEditExecutable=false
test -f "release/win-unpacked/Agri Plus.exe" || { echo "مفيش Agri Plus.exe — البناء فشل"; exit 1; }
STAMP="$(node -e "console.log(require('./electron/build-id.json').buildId)")"
if [ -n "$STAMP" ]; then
  grep -q "$STAMP" release/win-unpacked/resources/app.asar \
    || { echo "ختم البناء $STAMP مش جوه app.asar — البناء قديم"; exit 1; }
  echo "ختم البناء جوه الـasar: $STAMP"
fi
rm -f "$OUT"
(cd release/win-unpacked && zip -qr "$OUT" .)
echo "الملف: $OUT"
ls -la "$OUT"
sha256sum "$OUT"
