/**
 * تدقيق مستقل — بند ١٥: الخروج من الشاشة بالتنقّل الداخلي كان بلا تحذير.
 *
 * قبل الإصلاح: `beforeunload` بيغطّي إغلاق البرنامج بس، ومافيش أي حارس تنقّل (`useBlocker`
 * مش مستخدم في المشروع). يعني فاتورة فيها سطور، والنقر على «الفواتير» في السايدبار ⇒ الشاشة
 * بتتغيّر والسطور بتضيع بلا سؤال.
 *
 * القياس هنا دوم حقيقي (jsdom): رابط داخلي مضغوط وفيه شغل مش محفوظ مسجَّل من الشاشة.
 *  - رفض السؤال ⇒ الحدث متمنوع، الصفحة ما بتتغيّرش.
 *  - موافقة ⇒ التنقّل بيمشي.
 *  - مافيش شغل مش محفوظ ⇒ ما فيش سؤال.
 *  - رابط خارجي ⇒ ما بيسألش (مش تنقّل جوّه البرنامج).
 */
process.env.AGRI_SRC = process.env.AGRI_SRC || new URL('..', import.meta.url).pathname;
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<!doctype html><html><body><nav><a id="go" href="/invoices">الفواتير</a></nav></body></html>', { url: 'http://localhost/new-invoice' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement; globalThis.Element = dom.window.Element; globalThis.Node = dom.window.Node;

const confirms = [];
let answer = false;
window.electronAPI = { showMessageSync: () => {}, showConfirmSync: (m) => { confirms.push(String(m)); return answer; } };

const out = path.join(ROOT, 'node_modules', '.tmp', `navguard-${process.pid}.mjs`);
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: `export { installUnsavedNavigationGuard, isInternalNavigationClick, UNSAVED_NAVIGATION_MESSAGE } from ${JSON.stringify(path.join(ROOT, 'src/lib/navigationGuard.ts'))}; export { registerUnsavedWork } from ${JSON.stringify(path.join(ROOT, 'src/lib/unsavedWork.ts'))};`, resolveDir: ROOT, loader: 'tsx' },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent'
});
const { installUnsavedNavigationGuard, registerUnsavedWork } = await import(out);

const uninstall = installUnsavedNavigationGuard(document);
const click = () => {
  const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  document.getElementById('go').dispatchEvent(ev);
  return ev.defaultPrevented;
};

// ١) بلا شغل مش محفوظ
confirms.length = 0;
const preventedIdle = click();
const idleConfirms = confirms.length;

// ٢) فيه شغل مش محفوظ + رفض الخروج
const done = registerUnsavedWork(true);
confirms.length = 0; answer = false;
const preventedRefuse = click();
const refuseConfirms = confirms.length;

// ٣) فيه شغل مش محفوظ + موافقة الخروج
confirms.length = 0; answer = true;
const preventedAgree = click();
const agreeConfirms = confirms.length;
done();

// ٤) رابط خارجي ما بيسألش
const done2 = registerUnsavedWork(true);
confirms.length = 0; answer = false;
const external = document.createElement('a');
external.id = 'ext'; external.href = 'https://example.com/invoices'; external.textContent = 'برّه';
document.body.appendChild(external);
const extEv = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
external.dispatchEvent(extEv);
const externalConfirms = confirms.length;
done2();
uninstall();

console.log(JSON.stringify({
  'بلا شغل مش محفوظ': { سؤال: idleConfirms, اتمنع: preventedIdle },
  'شغل مش محفوظ + رفض': { سؤال: refuseConfirms, اتمنع: preventedRefuse },
  'شغل مش محفوظ + موافقة': { سؤال: agreeConfirms, اتمنع: preventedAgree },
  'رابط خارجي': { سؤال: externalConfirms, اتمنع: extEv.defaultPrevented }
}, null, 1));

assert.equal(idleConfirms, 0, 'مافيش سؤال لو مافيش شغل');
assert.equal(preventedIdle, false, 'التنقّل بيمشي عادي');
assert.equal(refuseConfirms, 1, 'سؤال واحد عند الخروج وفيه شغل');
assert.equal(preventedRefuse, true, 'الرفض بيمنع التنقّل');
assert.equal(agreeConfirms, 1, 'سؤال واحد مع الموافقة');
assert.equal(preventedAgree, false, 'الموافقة بتخلّي التنقّل يمشي');
assert.equal(externalConfirms, 0, 'الروابط الخارجية ما بتسألش');
assert.equal(extEv.defaultPrevented, false, 'الرابط الخارجي ما اتمنعش');
console.log('\nPASS: بند ١٥ — التنقّل الداخلي بيسأل قبل ما يضيّع سطور مش محفوظة، وإغلاق البرنامج زي ما هو.');
process.exit(0);
