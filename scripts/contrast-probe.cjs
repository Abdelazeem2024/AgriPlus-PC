#!/usr/bin/env node
/**
 * contrast-probe — قياس تباين حقيقي على باندل مبني، بالـDOM مش بالتوكنز.
 *
 * بيعمل إيه:
 *   بيخدم مجلد `dist` على localhost، بيفتحه في Chrome حقيقي (headless)، بيحط `.dark` على <html>
 *   زي ما التطبيق بيعمل، وبيمشي على كل عنصر فيه نصّ ويقرا `getComputedStyle(el).color`،
 *   وبيوصل لخلفيته الفعلية بمشي لفوق لحد أول أب بخلفية غير شفافة (وبيركّب الشفافية فوق اللي تحتها).
 *   بيحسب WCAG contrast ratio، وبيبلّغ عن كل عنصر تحت الحد، وعن أي عنصر لسه لونه #059669
 *   (علامة إن قاعدة `.dark .text-secondary` ما طبقتهوش عليه).
 *
 * بيانات: شاشة فاضية مش قياس. `--seed demo` بيحقن بيانات في localStorage (المفتاح
 *   `agri-plus-data`) **قبل** تحميل التطبيق: عميل + صنف + ١٠ فواتير + تحصيل، وفاتورة فيها
 *   سطر سعره نص غير مقروء (الصف المستبعد)، وبيضيف تلقائياً `/customers/c1/statement`.
 *   `--seed file.json` بياخد أي حمولة بنفس شكل AppData.
 *
 * إزاي بيشغّل Chrome:
 *   بيدوّر على `google-chrome` أو `chromium` أو `chromium-browser` أو المتغيّر CHROME_PATH،
 *   وبيشغّله بـ `--headless=new --dump-dom --virtual-time-budget=...`. صفحة القياس بتتكتب جوه
 *   `dist` نفسه (نفس الأصل، عشان تقدر تقرا iframe)، وبتتشال بعد الجولة.
 *
 * بيعالج: rgb / oklch / oklab (Tailwind v4 بيطلع التدرّجات oklch)، التدرّجات (بيقيس عند أوحش
 *   نقطة لون في `background-image`)، والشفافية (بيخلط النص على الخلفية قبل الحساب).
 *
 * **شاشة ما فتحتش = فشل، مش صفر.** أي شاشة ترجّع صفر عنصر نصّي بتتكتب «مقاسة: ٠ عناصر» وبتفشل
 *   الجولة (exit 1)، لأن «صفر تحت الحد» على صفر عنصر أخطر رقم في التقرير.
 *
 * اللي **مش** بيقيسه:
 *   - الشاشات اللي ما فتحهاش. القايمة في --screens.
 *   - الحالات الديناميكية: توستات، قوايم منسدلة، hover، focus، ومودالات مش مفتوحة.
 *   - `background-image` اللي مش تدرّج (صورة/نمط): بيتم تجاهله، والخلفية بتتحسب من اللون.
 *   - شفافية متداخلة أكتر من طبقة: بتجمّع بترتيب الأب، وده تقريب مش مطابق ١٠٠٪ لرسم المتصفح.
 *   - العناصر المخفية (`display:none` / `visibility:hidden` / `opacity:0`).
 *   - العنصر لازم يكون فيه نص مباشر (text node)؛ الأيقونات لوحدها مش بتتحسب.
 *   - الطباعة/الورق مش هنا: ده تباين الشاشة بس.
 *
 * التشغيل:
 *   node contrast-probe.cjs --dir /tmp/dark --seed demo
 *   node contrast-probe.cjs --dir /tmp/dark --screens /,/invoices,/reports --json report.json
 *   node contrast-probe.cjs --dir /tmp/dark --seed demo --all --json full.json   # كل صف مش تحت الحد بس
 *
 * ملاحظة: لازم `dist` يكون مبني من نفس المصادر (`npm run build`). القياس على `dist` قديم
 *   أو على `src` مش قياس.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
}
const DIR = path.resolve(arg('dir', process.cwd()));
const DIST = path.join(DIR, 'dist');
const MIN = Number(arg('min', '4.5'));
const SEED_ARG = arg('seed', '');
const JSON_OUT = arg('json', '');
const ALL = process.argv.includes('--all');
const PORT = Number(arg('port', String(8700 + Math.floor(Math.random() * 200))));
const BUDGET = Number(arg('budget', '60000'));

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('مفيش dist/index.html في ' + DIST + ' — ابنِ الأول: npm run build');
  process.exit(2);
}

function demoSeed() {
  const iso = '2026-12-10T09:00:00.000Z';
  const product = { id: 'p1', name: 'مبيد حشري', tradeName: '', activeIngredient: '', concentration: '', company: '', unit: 'عبوة', purchasePrice: 100, salePrice: 150, minStock: 0, currentStock: 900, category: 'insecticide', notes: '', createdAt: iso, updatedAt: iso };
  const customer = { id: 'c1', name: 'مزارع النور', phone: '01000000000', address: 'قنا', openingBalance: 0, notes: '', createdAt: iso, updatedAt: iso };
  const invoices = [];
  for (let i = 1; i <= 9; i++) {
    const qty = 1 + (i % 4);
    const total = qty * 150;
    invoices.push({
      id: 'i' + i, number: 'INV-' + String(i).padStart(3, '0'), customerId: 'c1', customerName: 'مزارع النور',
      date: '2026-12-0' + (1 + (i % 9)), items: [{ id: 'it' + i, productId: 'p1', productName: 'مبيد حشري', quantity: qty, unitPrice: 150, total, costAtSale: 100 }],
      subtotal: total, discount: i === 3 ? 20 : 0, total: i === 3 ? total - 20 : total, paidAmount: i % 3 === 0 ? total : 0,
      ...(i % 2 === 0 ? { representativeId: 'r1', representativeName: 'مندوب قنا' } : {}),
      notes: i === 5 ? 'ملاحظة على الفاتورة' : '', createdAt: iso, updatedAt: iso
    });
  }
  // الفاتورة اللي فيها الصف المستبعد: سطر سعره نص غير مقروء
  invoices.push({
    id: 'i10', number: 'INV-010', customerId: 'c1', customerName: 'مزارع النور', date: '2026-12-10',
    items: [
      { id: 'it10a', productId: 'p1', productName: 'مبيد حشري', quantity: 2, unitPrice: 150, total: 300, costAtSale: 100 },
      { id: 'it10b', productId: 'p1', productName: 'مبيد حشري', quantity: 2, unitPrice: 'غير محدد', total: 400, costAtSale: 100, priceUnreadable: true }
    ],
    subtotal: 700, discount: 0, total: 700, paidAmount: 0, notes: 'سطر سعره غير مقروء', priceUnreadable: true, createdAt: iso, updatedAt: iso
  });
  const layers = invoices.slice(0, 9).map((inv, n) => ({
    id: 'L' + (n + 1), productId: 'p1', quantity: 5, unitCost: 100, receiptId: 'r1',
    date: '2026-11-20', seq: n + 1, createdAt: iso
  }));
  return {
    settings: { hasProfitPassword: true, profitPassword: '1234' },
    customers: [customer], products: [product], invoices,
    representatives: [
      { id: 'r1', name: 'مندوب قنا', phone: '01111111111', company: 'الشركة', region: 'قنا', notes: '', createdAt: iso, updatedAt: iso },
      { id: 'r2', name: 'مندوب سوهاج', phone: '01222222222', company: 'الشركة', region: 'سوهاج', notes: '', createdAt: iso, updatedAt: iso }
    ],
    collections: [{ id: 'col1', customerId: 'c1', customerName: 'مزارع النور', amount: 300, date: '2026-12-06', notes: '', createdAt: iso }],
    returns: [{ id: 'cr1', invoiceId: 'i1', customerId: 'c1', customerName: 'مزارع النور', items: [{ id: 'ci1', productId: 'p1', productName: 'مبيد حشري', quantity: 1, unitPrice: 150, total: 150, costAtSale: 100 }], total: 150, totalCost: 100, date: '2026-12-08', notes: 'مرتجع من العميل', createdAt: iso }],
    representativeReturns: [{ id: 'rr1', representativeId: 'r1', representativeName: 'مندوب قنا', items: [{ productId: 'p1', productName: 'مبيد حشري', quantity: 1, unitPrice: 150 }], totalValue: 150, paidAmount: 0, date: '2026-12-09', notes: '', createdAt: iso }],
    stockReceipts: [{ id: 'sr1', representativeId: 'r1', representativeName: 'مندوب قنا', items: [{ productId: 'p1', productName: 'مبيد حشري', quantity: 20, unitCost: 100 }], totalValue: 2000, paidAmount: 500, date: '2026-11-20', notes: '', createdAt: iso }],
    payments: [{ id: 'rp1', representativeId: 'r1', representativeName: 'مندوب قنا', amount: 200, date: '2026-12-07', notes: '', createdAt: iso }], inventoryLayers: layers, stockMovements: [], openingInventoryDocs: []
  };
}

let SEED = null;
let SEEDED_SCREENS = [];
if (SEED_ARG === 'demo') { SEED = demoSeed(); SEEDED_SCREENS = ['/customers/c1/statement']; }
else if (SEED_ARG === 'demo-readonly') {
  // نفس البيانات + ترخيص canWrite=false، عشان بوابة SavingGate تفتح شاشتها البديلة
  SEED = demoSeed();
  SEED.license = { canWrite: false, canRead: true, state: 'expired' };
  SEEDED_SCREENS = ['/customers/c1/statement'];
}
else if (SEED_ARG) { SEED = JSON.parse(fs.readFileSync(path.resolve(SEED_ARG), 'utf8')); SEEDED_SCREENS = []; }

const DEFAULT_SCREENS = ['/', '/invoices', '/collections', '/reports', '/profits', '/customers', '/settings', '/ai-assistant'];
const SCREENS = (arg('screens', '') ? String(arg('screens')).split(',') : DEFAULT_SCREENS.concat(SEEDED_SCREENS)).map(s => s.trim()).filter(Boolean);

function findChrome() {
  const cands = [process.env.CHROME_PATH, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].filter(Boolean);
  for (const c of cands) {
    const r = spawnSync('sh', ['-c', 'command -v ' + c], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}
const CHROME = findChrome();
if (!CHROME) { console.error('مفيش Chrome/Chromium. حط CHROME_PATH أو نزّل chrome.'); process.exit(2); }

/* ---------- static server ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

/* ---------- in-page harness (runs inside Chrome) ---------- */
function harnessHtml(screens, seed) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>contrast-probe</title>
<style>body{margin:0}iframe{width:1440px;height:1000px;border:0}pre{font-size:11px}</style></head>
<body><pre id="out">PENDING</pre>
<script>
var SEED=${seed ? JSON.stringify(seed) : 'null'};
try{ if(SEED){ localStorage.setItem('agri-plus-data', JSON.stringify(SEED)); localStorage.setItem('darkMode','true'); } }catch(e){}
</script>
<iframe id="f" src="./index.html"></iframe>
<script>
var SCREENS=${JSON.stringify(screens)};
function oklchToRgb(L,C,H){var h=H*Math.PI/180,a=C*Math.cos(h),b=C*Math.sin(h);
 var l_=L+0.3963377774*a+0.2158037573*b,m_=L-0.1055613458*a-0.0638541728*b,s_=L-0.0894841775*a-1.2914855480*b;
 var l=l_**3,m=m_**3,s=s_**3;
 var r=4.0767416621*l-3.3077115913*m+0.2309699292*s;
 var g=-1.2684380046*l+2.6097574011*m-0.3413193965*s;
 var bb=-0.0041960863*l-0.7034186147*m+1.7076147010*s;
 function f(x){x=x<=0.0031308?12.92*x:1.055*Math.pow(x,1/2.4)-0.055;return Math.max(0,Math.min(255,Math.round(x*255)));}
 return [f(r),f(g),f(bb)];}
function color(s){if(!s)return null;var m=s.match(/rgba?\\(([^)]+)\\)/);
 if(m){var p=m[1].split(/[,\\s\\/]+/).filter(Boolean).map(parseFloat);return {c:[p[0],p[1],p[2]],a:p.length>3?p[3]:1};}
 m=s.match(/oklch\\(([^)]+)\\)/);
 if(m){var q=m[1].split(/[,\\s\\/]+/).filter(Boolean);return {c:oklchToRgb(parseFloat(q[0]),parseFloat(q[1]),parseFloat(q[2])),a:q.length>3?parseFloat(q[3]):1};}
 m=s.match(/oklab\\(([^)]+)\\)/);
 if(m){var o=m[1].split(/[,\\s\\/]+/).filter(Boolean);var L=parseFloat(o[0]),A=parseFloat(o[1]),B=parseFloat(o[2]);
  var C=Math.hypot(A,B),H=(Math.atan2(B,A)*180/Math.PI+360)%360;return {c:oklchToRgb(L,C,H),a:o.length>3?parseFloat(o[3]):1};}
 return null;}
function lum(c){function f(v){v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);}return 0.2126*f(c[0])+0.7152*f(c[1])+0.0722*f(c[2]);}
function blend(fg,bg,a){return [fg[0]*a+bg[0]*(1-a),fg[1]*a+bg[1]*(1-a),fg[2]*a+bg[2]*(1-a)];}
function ratio(a,b){var x=lum(a),y=lum(b),hi=Math.max(x,y),lo=Math.min(x,y);return Math.round(((hi+0.05)/(lo+0.05))*100)/100;}
function rgbStr(c){return 'rgb('+c.map(Math.round).join(', ')+')';}
function bgOf(w,el){var stack=[],node=el;
 while(node&&node.nodeType===1){var p=color(w.getComputedStyle(node).backgroundColor);if(p&&p.a>0){stack.push(p);if(p.a>=1)break;}node=node.parentElement;}
 var bg=[255,255,255];for(var i=stack.length-1;i>=0;i--){bg=stack[i].a>=1?stack[i].c:blend(stack[i].c,bg,stack[i].a);}return bg;}
function gradStops(w,el){var bi=w.getComputedStyle(el).backgroundImage||'';var out=[];var re=/rgba?\\([^)]+\\)|oklch\\([^)]+\\)|oklab\\([^)]+\\)/g;var m;
 while((m=re.exec(bi))){var p=color(m[0]);if(p)out.push(p.c);}return out;}
function scan(w,d,label){var rows=[];
 var all=d.querySelectorAll('body *');
 for(var i=0;i<all.length;i++){var el=all[i],hasText=false;
  for(var j=0;j<el.childNodes.length;j++){var n=el.childNodes[j];if(n.nodeType===3&&n.nodeValue.trim().length>0){hasText=true;break;}}
  if(!hasText)continue;
  var cs=w.getComputedStyle(el);
  if(cs.display==='none'||cs.visibility==='hidden'||parseFloat(cs.opacity)===0)continue;
  var fgp=color(cs.color);if(!fgp)continue;
  var bg=bgOf(w,el),fg=fgp.a<1?blend(fgp.c,bg,fgp.a):fgp.c;
  var worst=null,node=el;
  while(node&&node.nodeType===1){var st=gradStops(w,node);
   if(st.length){for(var k=0;k<st.length;k++){var r=ratio(fg,st[k]);if(!worst||r<worst.r)worst={r:r,stop:rgbStr(st[k])};}}
   node=node.parentElement;}
  rows.push({tag:el.tagName.toLowerCase(),cls:(el.className||'').toString(),text:(el.textContent||'').trim().slice(0,60),
   color:rgbStr(fg),colorRaw:cs.color,bg:rgbStr(bg),ratio:ratio(fg,bg),
   gradient:worst,inRoot:!!el.closest('#root')});}
 return {screen:label,count:rows.length,rows:rows};}
function wait(ms){return new Promise(function(r){setTimeout(r,ms);});}
(async function(){
 var OUT=document.getElementById('out');
 try{
  var f=document.getElementById('f'),w=null,d=null,k;
  for(k=0;k<150;k++){w=f.contentWindow;d=f.contentDocument;
   if(d&&d.readyState==='complete'&&d.getElementById('root')&&d.getElementById('root').children.length>0&&d.body.innerText.length>200)break;
   await wait(100);}
  if(!d||!d.getElementById('root')||d.getElementById('root').children.length===0){OUT.textContent='ERR:app did not render (electronAPI?)';return;}
  d.documentElement.classList.add('dark');
  await wait(600);
  var res=[];
  var probe=d.createElement('div');probe.className='text-secondary';probe.textContent='probe';
  d.body.appendChild(probe);
  var pcs=w.getComputedStyle(probe),pbg=bgOf(w,probe),pcol=color(pcs.color);
  res.push({probe:'portal',htmlClass:d.documentElement.className,color:pcs.color,bg:rgbStr(pbg),
   ratio:ratio(pcol.a<1?blend(pcol.c,pbg,pcol.a):pcol.c,pbg)});
  probe.remove();
  for(k=0;k<SCREENS.length;k++){
   try{ w.location.hash='#'+SCREENS[k]; }catch(e){}
   await wait(2600);
   if(SCREENS[k].indexOf('/profits')===0){
     var pw=d.querySelector('input[type=password]');
     if(pw){
       try{
         var setter=Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set;
         setter.call(pw,'1234');
         pw.dispatchEvent(new w.Event('input',{bubbles:true}));
         await wait(200);
         var allb=d.querySelectorAll('button'),btn=null;
         for(var bi=0;bi<allb.length;bi++){ if(/دخول/.test(allb[bi].textContent||'')){ btn=allb[bi]; break; } }
         if(btn){ btn.click(); await wait(1600); }
       }catch(e){}
     }
   }
   res.push(scan(w,d,SCREENS[k]));
  }
  OUT.textContent='RESULT'+JSON.stringify(res);
 }catch(e){OUT.textContent='ERR:'+(e&&e.message);}
})();
</script></body></html>`;
}

/* ---------- run ---------- */
const HARNESS = path.join(DIST, '__contrast-probe.html');
fs.writeFileSync(HARNESS, harnessHtml(SCREENS, SEED));

server.listen(PORT, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + PORT + '/__contrast-probe.html';
  const args = ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--window-size=1440,1000', '--virtual-time-budget=' + BUDGET, '--dump-dom', url];
  const ch = spawn(CHROME, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  ch.stdout.on('data', d => { out += d.toString(); });
  ch.on('close', () => {
    server.close();
    try { fs.unlinkSync(HARNESS); } catch (e) {}
    const i = out.indexOf('RESULT[');
    const j = out.indexOf('</pre>', i);
    if (i < 0) {
      const e = out.indexOf('ERR:');
      console.error('فشل القياس: ' + (e > 0 ? out.slice(e, e + 200) : 'مفيش نتيجة من الصفحة'));
      process.exit(1);
    }
    const raw = out.slice(i + 6, j).replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const data = JSON.parse(raw);
    const report = { dir: DIR, min: MIN, seed: SEED_ARG || null, screens: [], probe: null, totals: { elements: 0, below: 0, stillSecondary: 0, notOpened: 0 } };
    for (const d of data) {
      if (d.probe === 'portal') { report.probe = d; continue; }
      const below = d.rows.filter(r => r.ratio < MIN || (r.gradient && r.gradient.r < MIN));
      const sec = d.rows.filter(r => r.colorRaw.replace(/\s/g, '') === 'rgb(5,150,105)');
      const notOpened = d.count === 0;
      const entry = { screen: d.screen, elements: d.count, notOpened, below, stillSecondary: sec };
      if (ALL) entry.rows = d.rows;
      report.screens.push(entry);
      report.totals.elements += d.count; report.totals.below += below.length; report.totals.stillSecondary += sec.length;
      if (notOpened) report.totals.notOpened++;
    }
    console.log('\n=== contrast-probe · ' + DIR + (SEED_ARG ? ' · بيانات محقونة: ' + SEED_ARG : ' · بيانات فاضية') + ' · الحد ' + MIN + ' ===');
    console.log('مسبار الـportal: .dark على <html> = "' + (report.probe ? report.probe.htmlClass : '?') + '" · text-secondary بره #root = ' +
      (report.probe ? report.probe.color + ' على ' + report.probe.bg + ' = ' + report.probe.ratio : 'n/a'));
    for (const s of report.screens) {
      if (s.notOpened) {
        console.log('\n-- ' + s.screen + ' · ⛔ مقاسة: ٠ عناصر — الشاشة ما فتحتش (مسار غلط أو محتاجة بيانات). **مش صفر تحت الحد، ده فشل قياس.**');
        continue;
      }
      console.log('\n-- ' + s.screen + ' · ' + s.elements + ' عنصر نصّي · تحت ' + MIN + ': ' + s.below.length + ' · لسه #059669: ' + s.stillSecondary.length);
      for (const b of s.below) {
        console.log('   ✗ ' + b.ratio + (b.gradient && b.gradient.r < b.ratio ? ' (تدرّج ' + b.gradient.r + ' عند ' + b.gradient.stop + ')' : '') +
          ' · نص ' + b.color + ' على ' + b.bg + ' · <' + b.tag + '> "' + b.text.slice(0, 40) + '"');
        console.log('     class: ' + b.cls.slice(0, 160));
      }
      for (const b of s.stillSecondary) console.log('   ⚠ لسه #059669: <' + b.tag + '> "' + b.text.slice(0, 40) + '" · class: ' + b.cls.slice(0, 120));
    }
    console.log('\nالإجمالي: ' + report.totals.elements + ' عنصر · تحت ' + MIN + ': ' + report.totals.below + ' · لسه #059669: ' + report.totals.stillSecondary + ' · شاشات ما فتحتش: ' + report.totals.notOpened);
    console.log('مش مقيس: توستات/قوايم منسدلة/hover/focus/مودالات مش مفتوحة · background-image مش تدرّج · عناصر بأيقونات بلا نص مباشر.');
    if (JSON_OUT) { fs.writeFileSync(JSON_OUT, JSON.stringify(report, null, 2)); console.log('JSON: ' + JSON_OUT); }
    process.exit((report.totals.below > 0 || report.totals.notOpened > 0) ? 1 : 0);
  });
});
