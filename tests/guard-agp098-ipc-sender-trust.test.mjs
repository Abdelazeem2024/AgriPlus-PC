/**
 * AGP-098 (PC-0xx) — «قناة `get-machine-id` بتتقرا بلا فحص مُرسِل»؟
 *
 * المقاس: الليدجر قال إن القناة دي مكشوفة. القياس هنا بيشغّل `electron/main.cjs` **الحقيقي**
 * (بهارنس الـIPC) وبيبعت لكل قناة مسجّلة حدثاً بإطار غريب، وبإطار التطبيق نفسه، وبحالات حدّية
 * (`file://evil.example/...` · `about:blank` · سلسلة فاضية · `..` بيطلع بره مجلد البرنامج).
 *
 * القاعدة المقيسة: **كل** قناة مسجّلة بترفض الإطار الغريب برسالة مسمّاة، وبتقبل إطار التطبيق.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadMainIpc } from './helpers/main-ipc-harness.mjs';

const ROOT = process.cwd();
const ipc = await loadMainIpc();
const channels = ipc.channels();
const appFrame = 'file://' + path.join(ROOT, 'dist', 'index.html').replaceAll('\\', '/');

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '—', e.message); failed++; }
};

// معالج بطيء أو مستنيه حاجة مش سبب لتعليق الحارس: كل نداء بسقف زمني.
const call = async (event, name) => Promise.race([
  ipc.callWith(event, name).catch((e) => ({ thrown: String(e && e.message) })),
  new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 2000)),
]);
// شكلان للرفض موجودان في المنتج: رسالة الغلاف المسمّاة، و`{phase:'disabled'}` بتاع قنوات
// التحديث (`desktop.cjs` بيفحص المُرسِل بنفسه وبيرجّع الحالة المعطّلة). الاتنين = الطلب اترفض.
const refused = (res) => {
  const text = JSON.stringify(res ?? null);
  return /غير موثوق/.test(text) || (res && res.phase === 'disabled');
};

await test('فيه قنوات مسجّلة فعلاً (القياس مش على قايمة فاضية)', () => {
  assert.ok(channels.length > 20, 'عدد القنوات المسجّلة قليل جداً: ' + channels.length);
});

await test('كل قناة مسجّلة بترفض إطاراً غريباً (يعني كلها بتمر من الغلاف)', async () => {
  const event = { senderFrame: { url: 'file:///C:/Program%20Files/Evil/dist/index.html' }, sender: {} };
  const leaked = [];
  for (const name of channels) {
    const res = await call(event, name);
    if (!refused(res)) leaked.push(name + ' ⇒ ' + JSON.stringify(res).slice(0, 60));
  }
  assert.equal(leaked.length, 0, 'قنوات قبلت إطاراً غريباً: ' + leaked.join(' | '));
});

await test('get-machine-id: إطار غريب ⇒ مرفوض، وإطار التطبيق ⇒ بيرد', async () => {
  assert.ok(channels.includes('get-machine-id'), 'القناة مش مسجّلة');
  const bad = await call({ senderFrame: { url: 'file://evil.example/app/dist/index.html' }, sender: {} }, 'get-machine-id');
  assert.equal(refused(bad), true, 'get-machine-id ردّ على إطار غريب: ' + JSON.stringify(bad).slice(0, 120));
  // القبول لازم يكون من نافذة البرنامج نفسها: عنوان التطبيق من مُرسِل غريب مرفوض برضه.
  const spoofed = await call({ senderFrame: { url: appFrame }, sender: {} }, 'get-machine-id');
  assert.equal(refused(spoofed), true, 'get-machine-id قبل عنوان التطبيق من مُرسِل غريب');
  const good = await call({ senderFrame: { url: appFrame }, sender: ipc.mainWebContents() }, 'get-machine-id');
  assert.equal(refused(good), false, 'get-machine-id رفض إطار التطبيق نفسه');
  assert.ok(good !== undefined && good !== null, 'القناة ما ردّتش على إطار التطبيق');
});

await test('حالات حدّية: about:blank · سلسلة فاضية · بلا عنوان · .. بيطلع بره المجلد ⇒ كلها مرفوضة', async () => {
  const cases = [
    { senderFrame: { url: 'about:blank' }, sender: {} },
    { senderFrame: { url: '' }, sender: {} },
    { senderFrame: { url: 'file://' + path.join(ROOT, '..', '..', 'Evil', 'dist', 'index.html').replaceAll('\\', '/') }, sender: {} },
    { senderFrame: null, sender: {} },
  ];
  const leaks = [];
  for (const event of cases) {
    const res = await call(event, 'get-machine-id');
    if (!refused(res)) leaks.push(JSON.stringify(event).slice(0, 60) + ' ⇒ ' + JSON.stringify(res).slice(0, 60));
  }
  assert.equal(leaks.length, 0, 'حالات حدّية عدّت: ' + leaks.join(' | '));
});

await test('قنوات الترخيص كلها مسجّلة وبترفض الإطار الغريب', async () => {
  const licenseChannels = channels.filter((c) => /license|activation|machine-id|trial/i.test(c));
  assert.ok(licenseChannels.length >= 2, 'قنوات الترخيص قليلة: ' + licenseChannels.join(','));
  const event = { senderFrame: { url: 'file:///tmp/evil/dist/index.html' }, sender: {} };
  const leaks = [];
  for (const name of licenseChannels) {
    const res = await call(event, name);
    if (!refused(res)) leaks.push(name);
  }
  assert.equal(leaks.length, 0, 'قنوات ترخيص قبلت إطاراً غريباً: ' + leaks.join(','));
});

console.log(`\nالنتيجة: ${passed} ناجح · ${failed} فاشل · ${channels.length} قناة مسجّلة`);
// `main.cjs` بيسيب مؤقتات/مستمعين — الحارس بيخرج بنفسه بدل ما يعلّق.
process.exit(failed === 0 ? 0 : 1);
