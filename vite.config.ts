import { readFileSync } from 'node:fs';
const pkgVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import fs from 'node:fs';

// tip30-ختم-البناء: الباندل بيحمل معرّف البناء اللي الحزمة بتقوله. الفحص `grep` واحد،
// ومحاولة شحن باندل مبني من مصدر قديم بتفشل — لأن الختم جزء من البايتات نفسها.
function buildId(): string {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(__dirname, 'electron', 'build-id.json'), 'utf8')).buildId || '');
  } catch {
    return '';
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    // Band B: الخط يُبنى من src/assets مرة واحدة؛ نسخة public/fonts تبقى في
    // المستودع للتحقق ولا تُشحن مكررة داخل dist.
    name: 'drop-duplicated-public-font',
    closeBundle() {
      try { fs.rmSync(path.join(__dirname, 'dist', 'fonts'), { recursive: true, force: true }); } catch { /* */ }
    }
  }],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  server: {
    port: 5173,
    strictPort: true
  },
  define: {
    __BUILD_ID__: JSON.stringify(buildId()),
    // رقم الإصدار من `package.json` — مصدر واحد، وبيبان في الشريط الجانبي وفي الختم.
    __APP_VERSION__: JSON.stringify(String(pkgVersion)),
    __AGRI_ANNOUNCE_URL__: JSON.stringify(String(process.env.AGRI_ANNOUNCE_URL || '')),
    __AGRI_ANNOUNCE_PUBKEY_HEX__: JSON.stringify(String(process.env.AGRI_ANNOUNCE_PUBKEY_HEX || ''))
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
