/** 50 Egyptian greeting/small-talk forms must be understood, never unknown. */
import { mount, seedHistory, L } from './super/common.mjs';
const m = await mount({ initialData: seedHistory(), tag: 'greet50' });
const data = m.saved();
const forms = [
  'السلام عليكم','سلام عليكم','وعليكم السلام','السلام عليكم ورحمة الله','السلام عليكم ورحمة الله وبركاته',
  'صباح الخير','صباح النور','صباح الفل','صباح الورد','صباحو','مساء الخير','مساء النور','مساء الفل','مساء الورد',
  'أهلاً','أهلاً بيك','أهلاً وسهلاً','هلا','يا هلا','مرحبا','هاي','ازيك','عامل ايه','أخبارك ايه','ايه الأخبار',
  'شكرا','متشكر','تسلم','تسلم ايدك','بارك الله فيك','جزاك الله خيرا','ألف شكر',
  'أنا تمام','تمام','الحمد لله','بخير','كل سنة وانت طيب','رمضان كريم','عيد سعيد',
  'منور','نورت','حمد الله على السلامة','مع السلامة','تصبح على خير','باي',
  'انت مين','اسمك ايه','انت بتعمل ايه','تمام كده','ممتاز','الله ينور','صباح الخيرات','مساء الخيرات'
];
const fail = [];
for (const g of forms) {
  const r = L.runAssistantQuerySync(g, data, {});
  const ok = !!(r.result.understood && r.result.intent === 'greeting'); if (globalThis.__agriCheck) globalThis.__agriCheck(ok, !ok); if (!ok) fail.push(g + ' -> ' + r.result.intent);
}
if (forms.length < 50) fail.push('count ' + forms.length);
if (fail.length) { console.error('FAIL greetings50: ' + fail.join(' · ')); process.exit(1); }
console.log('PASS greetings50');
process.exit(0);
