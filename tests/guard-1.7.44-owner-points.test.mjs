/** نقاط المالك 19 ديسمبر — PC 1.7.44 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../'+p, import.meta.url), 'utf8');
let checks=0, failed=0; const eq=(name,got,want)=>{const ok=JSON.stringify(got)===JSON.stringify(want); globalThis.__agriCheck?.(ok?1:0, ok?0:1); checks++; if(!ok)failed++; console.log(`  ${ok?'✓':'✗'} ${name}`);};
const top=read('src/components/TopBar.tsx'), dash=read('src/pages/Dashboard.tsx'),
  exp=read('src/pages/Expenses.tsx'), banner=read('src/components/DesktopUpdateBanner.tsx'),
  css=read('src/index.css'), pkg=JSON.parse(read('package.json'));
eq('الإصدار صيغة صحيحة', /^1\.7\.\d+$/.test(pkg.version), true);
eq('شارة الترخيص من مصدر واحد licenseBadge', !!(top.includes('licenseBadge(') && top.includes('badge.label')), true);
eq('رسالة الترخيص مرة واحدة في الشريط العلوي', !!(!dash.includes('licenseBadge(') && !dash.includes('data-trial-countdown')), true);
eq('بطاقتا المديونية والمستحق محذوفتان من الرئيسية', !!(!dash.includes('> المديونية<') && !dash.includes('المستحق للمندوبين على المحل')), true);
eq('الرئيسية تبدأ بلوحة التحكم', !!(dash.indexOf('لوحة التحكم') < dash.indexOf('اسأل مساعد')), true);
eq('العدد الأحمر لغير المقروء فقط', !!(top.includes('unreadCount > 0') && top.includes('countUnreadNotifications')), true);
eq('نقص المخزون داخل الإشعارات بلا عدد', !!(top.includes('تنبيهات نقص المخزون') && !top.includes('lowStockProducts.length + announcements.length')), true);
eq('فتح الإشعارات يسجّلها مقروءة', !!(top.includes('markNotificationsRead(notificationIds)')), true);
eq('الضغط على الإعلان يفتح عرضه الكامل', !!(top.includes('data-announcement-view') && top.includes('setSelectedAnnouncement(a)') && top.includes('whitespace-pre-wrap')), true);
eq('صورة الإعلان فوق النص في العرض', !!(top.indexOf('selectedAnnouncement.imageUrl') < top.indexOf('selectedAnnouncement.title')), true);
eq('زر إضافة صنف في المصروفات', !!(exp.includes('data-add-expense-item') && exp.includes('إضافة صنف جديد…') && exp.includes('data-new-expense-category')), true);
eq('التصنيفات المخصصة من المصروفات المسجلة', !!(exp.includes('allCategories') && exp.includes('data.expenses')), true);
eq('منع صنف فارغ/مكرر', !!(exp.includes('اكتب اسم الصنف الجديد') && exp.includes('allCategories.find')), true);
eq('تباين بطاقة التحديث داكن/فاتح', !!(banner.includes('dark:bg-slate-800') && css.includes('[data-update-control] button')), true);
eq('زر البحث عن تحديثات بنصوصه', !!(banner.includes('>البحث عن تحديثات</button>') && banner.includes('جاري البحث') && banner.includes('أنت على أحدث نسخة من البرنامج') && banner.includes('يوجد تحديث، هل تريد التحديث الآن؟')), true);
// منطق العدّاد من الملف نفسه بمخزن وهمي
const { countUnreadNotifications, markNotificationsRead } = await import('../src/lib/notificationBadge.ts');
const store={m:new Map(),getItem(k){return this.m.get(k)??null},setItem(k,v){this.m.set(k,v)}};
// M24: أول تشغيل يزرع الموجود مقروءاً بصمت (لا أحمر على قديم)، والجديد بعده يعدّ.
eq('أول تشغيل: الموجود بلا عدد أحمر', !!(countUnreadNotifications(['ann:0'],store)===0), true);
eq('جديدان = عدد 2', !!(countUnreadNotifications(['ann:0','ann:1','update:1.7.44'],store)===2), true);
markNotificationsRead(['ann:0','ann:1','update:1.7.44'],store);
eq('بعد الفتح يختفي العدد', !!(countUnreadNotifications(['ann:0','ann:1','update:1.7.44'],store)===0), true);
eq('إعلان جديد بعدها = 1 فقط', !!(countUnreadNotifications(['ann:0','ann:1','ann:2','update:1.7.44'],store)===1), true);
eq('جلب الإعلانات دوري وعند عودة النت', !!(top.includes('setInterval(loadAnnouncements') && top.includes("addEventListener('online', loadAnnouncements)")), true);
eq('الصنف المخصص محفوظ مستقلًا', !!(exp.includes('agri-expense-custom-categories')), true);
console.log(`\nنقاط 1.7.44: فحوص ${checks} · فاشل ${failed}`);
assert.equal(failed, 0);
