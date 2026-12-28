'use strict';
// CI self-heal for the hidden-file upload class: if .gitattributes was missed
// during a manual upload, materialize the canonical LF rules in the checkout
// before guards/build so CRLF divergence cannot stop the build. The repo file
// remains the source of truth and must still be uploaded at path .gitattributes.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const file = path.join(root, '.gitattributes');
const canonical = [
  '# 1.7.53 (CRLF class): source and guards are LF on every checkout — ubuntu gate',
  '# and windows build must see identical bytes, or exact-anchor guards fail en',
  '# masse and the build stamp diverges between gate-proven and shipped trees.',
  '* text=auto eol=lf',
  '*.cmd text eol=crlf',
  '*.bat text eol=crlf',
  '*.ps1 text eol=crlf',
  '*.png binary',
  '*.PNG binary',
  '*.ico binary',
  '*.ttf binary',
  '*.dll binary',
  '*.exe binary',
  '*.agpbackup binary',
  ''
].join('\n');
if (!fs.existsSync(file)) {
  fs.writeFileSync(file, canonical, 'utf8');
  console.warn('::warning title=.gitattributes missing::Materialized canonical .gitattributes in CI checkout; upload the hidden file at repo path .gitattributes');
} else if (fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== canonical) {
  throw new Error('.gitattributes differs from canonical LF rules');
}
