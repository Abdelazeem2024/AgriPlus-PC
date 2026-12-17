#!/usr/bin/env node
/**
 * ١٥ ديسمبر: تنظيف ملفات التستات المؤقتة قبل كل بناء.
 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const PREFIXES = ['.sg-', '.sg-dark-', '.paper-', '.jsdom-app-', '.v-', '.open-', '.render-', '.profits-', '.tx01-', '.tmp-costlock-'];
let removed = 0;
function sweep(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (PREFIXES.some((p) => entry.name.startsWith(p))) { fs.rmSync(full, { recursive: true, force: true }); removed += 1; continue; }
    if (entry.isDirectory() && dir === ROOT) sweep(full);
  }
}
sweep(ROOT);
console.log(`[clean-tree] اتمسح ${removed} ملف/مجلد مؤقت من الشجرة.`);
