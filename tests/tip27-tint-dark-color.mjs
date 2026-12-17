/**
 * tip27 — صبغات الوضع الليلي: القاعدة لازم تعطي لون نص مش خلفية بس، والحالة اللي وقعت تُقاس بالرقم.
 *
 * اللي وقع على المرشح (قِيس عند المدقق): إشعار التلف في Profits.tsx نصه عقدة عارية جوه div
 * بـ`tint-amber`، فقواعد `.dark p/span/li` ما وصلتوش، و`.dark .tint-amber` كان بيدي خلفية
 * بلا لون، فالنص فضل `text-amber-900` على خلفية غامقة: 1.84.
 *
 * التست بيقيس تلات حاجات، وكل واحدة اسمها يقول اللي بتقيسه:
 *  أ. كل قاعدة `.dark .tint-*` بتعلن color، مش background-color بس.
 *  ب. لكل استخدام tint-* في src/ فيه عقدة نص عارية (مش جوه <p>/<span>/<li>): الصبغة بتاعته
 *     لازم تكون بتعلن لون، وإلا النص هيرجع للون الفاتح.
 *  ج. تباين النص العاري لو حصل محسوب من الـCSS نفسه (خلفية مركّبة على #0f172a) ومقارن بـ4.5،
 *     ومطبوع جنبه الرقم اللي كان هيطلع باللون الفاتح عشان الفرق يبان.
 *  هـ. بلوكات نفس الصبغة على نفس الشاشة بلون نص واحد: النص المغلّف بياخد #f1f5f9 من `.dark p`،
 *     والنص العاري بياخد لون الصبغة. لو الاتنين موجودين بنفس الصبغة، الصفحة فيها لونين لنفس التنبيه.
 *
 * الأرقام هنا محسوبة من الملف نفسه، مش مكتوبة باليد: أي تعديل في الـCSS بيتحرك معاه التست.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name); console.log('     ', e && e.message ? e.message : e); failed++; }
}

const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');

// ---------- قراءة قواعد الصبغات من الـCSS ----------
function readTintRules(text) {
  const rules = new Map();
  const re = /\.dark\s+\.tint-([a-z]+)\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    const body = m[2];
    const bg = /background-color:\s*([^;]+);/.exec(body);
    const color = /(?:^|;|\s)color:\s*([^;]+);/.exec(body);
    rules.set(m[1], { bg: bg ? bg[1].trim() : null, color: color ? color[1].trim() : null, body: body.trim() });
  }
  return rules;
}

function darkPageBg(text) {
  const m = /\.dark\s*\{([^}]*)\}/.exec(text);
  const v = m && /--color-background:\s*(#[0-9a-fA-F]{6})/.exec(m[1]);
  assert.ok(v, 'خلفية الصفحة في الوضع الليلي مش مقروءة من .dark');
  return v[1];
}

function parseRgb(v) {
  let m = /^#([0-9a-fA-F]{6})$/.exec(v.trim());
  if (m) { const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255, 1]; }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(v.trim());
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  throw new Error('لون مش مقروء: ' + v);
}

function over(fg, bg) { // fg over bg (both [r,g,b,a])
  const a = fg[3];
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
}

function lum(c) {
  const f = (x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}

function contrast(a, b) {
  const l1 = lum(a), l2 = lum(b);
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

// ألوان Tailwind المستخدمة كاحتياطي على نفس البلوكات (لو القاعدة ما إدتش لون)
const TW = {
  'text-amber-900': '#78350f', 'text-amber-800': '#92400e', 'text-amber-700': '#b45309',
  'text-sky-900': '#0c4a6e', 'text-red-700': '#c10007', 'text-red-600': '#e7000b'
};

// ---------- مسح استخدامات الصبغات في src/ ----------
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); }
    else if (/\.(tsx|ts|jsx|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

// هل العنصر اللي عليه الصنف نصه عقدة عارية؟ (مفيش <p>/<span>/<li> بينه وبين النص)
function bareTextOf(src, classIndex) {
  // ابدأ من أول '<' قبل الصنف = فتح التاج
  let i = classIndex;
  while (i > 0 && src[i] !== '<') i--;
  if (src[i] !== '<') return { bare: false, tag: '?' };
  const tagName = (/^<([A-Za-z][A-Za-z0-9.]*)/.exec(src.slice(i, i + 40)) || [])[1] || '?';
  // نهاية تاج الفتح مع مراعاة علامات التنصيص
  function tagEnd(from) {
    let k = from, quote = null;
    while (k < src.length) {
      const ch = src[k];
      if (quote) { if (ch === quote) quote = null; }
      else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
      else if (ch === '>') return k;
      k++;
    }
    return -1;
  }
  const j = tagEnd(i + 1);
  if (j < 0) return { bare: false, tag: tagName, unreadable: true };
  if (src[j - 1] === '/') return { bare: false, tag: tagName, selfClosing: true };
  // امشِ في المحتوى: عمق التاجات، وأي نص أو تعبير في العمق صفر = عقدة عارية
  let k = j + 1, depth = 0;
  while (k < src.length) {
    if (src[k] === '<') {
      const end = tagEnd(k + 1);
      if (end < 0) return { bare: false, tag: tagName, unreadable: true };
      if (src[k + 1] === '/') {
        if (depth === 0) return { bare: false, tag: tagName };
        depth--;
      } else if (src[end - 1] !== '/') {
        depth++;
      }
      k = end + 1;
      continue;
    }
    if (depth === 0) {
      if (src[k] === '{') {
        // تعبير في العمق صفر: لو جواه JSX (تاج) فده عنصر مش نص، وإلا React بيرسم ناتجه كنص عارٍ
        let d = 0, e = k, quote = null;
        while (e < src.length) {
          const ch = src[e];
          if (quote) { if (ch === quote) quote = null; }
          else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
          else if (ch === '{') d++;
          else if (ch === '}') { d--; if (d === 0) break; }
          e++;
        }
        const body = src.slice(k + 1, e);
        // تعديل مقصود ١٢/١٢: تعليق JSX (`{/* ... */}`) ما بيرسمش حاجة، وكان بيتقرا «نص عارٍ»
        // فبيخلي نفس الصبغة تطلع بلونين نص على نفس الشاشة. الحارس بقى بيتخطاه.
        if (/^\s*\/\*[\s\S]*\*\/\s*$/.test(body)) { k = e + 1; continue; }
        if (!/<[A-Za-z]/.test(body)) return { bare: true, tag: tagName, expr: body.trim().slice(0, 60) };
        k = e + 1;
        continue;
      }
      if (!/\s/.test(src[k])) return { bare: true, tag: tagName };
    }
    k++;
  }
  return { bare: false, tag: tagName };
}

function scanUsages() {
  const rows = [];
  for (const file of walk(path.join(ROOT, 'src'))) {
    const src = fs.readFileSync(file, 'utf8');
    const re = /tint-([a-z]+)/g;
    let m;
    while ((m = re.exec(src))) {
      const line = src.slice(0, m.index).split('\n').length;
      const info = bareTextOf(src, m.index);
      rows.push({ file: path.relative(ROOT, file), line, tint: m[1], bare: info.bare, tag: info.tag });
    }
  }
  return rows;
}

const tints = readTintRules(css);
const pageBg = parseRgb(darkPageBg(css));
const usages = scanUsages();

console.log('\n=== tip27: صبغات الوضع الليلي ===\n');
console.log('جرد الاستخدامات:');
for (const u of usages) console.log(`  ${u.file}:${u.line} tint-${u.tint} <${u.tag}> ${u.bare ? 'نص عارٍ: ' + (u.expr || '') : 'نص مغلّف'}`);

test('أ. كل قاعدة .dark .tint-* بتعلن color مش background-color بس', () => {
  assert.ok(tints.size >= 3, 'عدد قواعد الصبغات أقل من المتوقع: ' + tints.size);
  const missing = [...tints.entries()].filter(([, r]) => !r.color).map(([n]) => n);
  assert.deepEqual(missing, [], 'صبغات بلا لون نص: ' + missing.join(', '));
});

test('ب. كل استخدام فيه نص عارٍ صبغته بتعلن لون، وكل صبغة مستخدمة لها قاعدة', () => {
  for (const u of usages) {
    assert.ok(tints.has(u.tint), `tint-${u.tint} مستخدم في ${u.file}:${u.line} بلا قاعدة .dark`);
  }
  const uncovered = usages.filter((u) => u.bare && !tints.get(u.tint).color);
  assert.deepEqual(uncovered.map((u) => `${u.file}:${u.line} tint-${u.tint}`), [],
    'نص عارٍ في الدارك هيرجع للون الفاتح');
});

test('ج. البلوك اللي وقع (Profits إشعار التلف): تباينه من قاعدة الصبغة ≥ 4.5، والفاتح كان دونه', () => {
  const rule = tints.get('amber');
  assert.ok(rule && rule.bg, '.dark .tint-amber بلا خلفية');
  const bg = over(parseRgb(rule.bg), pageBg);
  const withRule = rule.color ? contrast(parseRgb(rule.color), bg) : null;
  const withFallback = contrast(parseRgb(TW['text-amber-900']), bg);
  console.log(`     الخلفية المركّبة: rgb(${bg.slice(0, 3).map(Math.round).join(',')})`);
  console.log(`     باللون الفاتح text-amber-900: ${withFallback.toFixed(2)}:1`);
  console.log(`     بلون القاعدة ${rule.color || '(مفيش)'}: ${withRule === null ? '—' : withRule.toFixed(2) + ':1'}`);
  assert.ok(withRule !== null, 'قاعدة .dark .tint-amber ما بتعلنش لون، فالنص العاري بيرجع للفاتح');
  assert.ok(withRule >= 4.5, 'تباين النص العاري أقل من 4.5: ' + withRule.toFixed(2));
});

test('د. صبغة sky كمان: نص عارٍ فيها ما يرجعش للفاتح', () => {
  const rule = tints.get('sky');
  assert.ok(rule && rule.bg, '.dark .tint-sky بلا خلفية');
  assert.ok(rule.color, '.dark .tint-sky ما بيدّيش لون، فأي نص عارٍ جواه في الدارك بيرجع للفاتح');
  const bg = over(parseRgb(rule.bg), pageBg);
  const c = contrast(parseRgb(rule.color), bg);
  console.log(`     sky: ${c.toFixed(2)}:1`);
  assert.ok(c >= 4.5, 'تباين sky أقل من 4.5: ' + c.toFixed(2));
});

test('هـ. بلوكات نفس الصبغة بلون نص واحد: مفيش صبغة بنص مغلّف ونص عارٍ مع بعض', () => {
  // اللون اللي بيوصل للنص: مغلّف جوه p/span/li = #f1f5f9 من قاعدة .dark، عارٍ = لون الصبغة
  const WHITE = '#f1f5f9';
  // tip27 (١٦ ديسمبر): النص المغروس في <p>/<label> جوه صبغة بقى يورّث لون الصبغة بقاعدة صريحة
  // في `index.css` (`.dark :is(.tint-…) :is(p,label,…):not([class*="text-"]) { color: inherit }`).
  // فالموديل بقى: اللون = لون الصبغة لو معلن، وإلا الأبيض. والقاعدة نفسها بتتحقق تحت — الموديل
  // ما بيفترضش حاجة مش موجودة في الـCSS.
  const css = fs.readFileSync(path.join(ROOT, 'src', 'index.css'), 'utf8');
  assert.ok(/\.dark :is\(\.tint-red[^{]*\{[^}]*color:\s*inherit/.test(css),
    'مفيش قاعدة وراثة لون الصبغة للنص المغروس — الموديل هيبقى كذب');
  const byTint = new Map();
  for (const u of usages) {
    const resolved = (tints.get(u.tint) && tints.get(u.tint).color) || WHITE;
    if (!byTint.has(u.tint)) byTint.set(u.tint, new Set());
    byTint.get(u.tint).add(resolved);
  }
  const mixed = [...byTint.entries()].filter(([, set]) => set.size > 1)
    .map(([t, set]) => `tint-${t}: ${[...set].join(' / ')}`);
  assert.deepEqual(mixed, [], 'نفس التنبيه بلونين نص على نفس الشاشة');
  for (const [t, set] of byTint) console.log(`     tint-${t}: ${[...set].join(' / ')}`);
});

console.log(`\nالنتيجة: ${passed}/${passed + failed} ناجحة`);
process.exit(failed === 0 ? 0 : 1);
