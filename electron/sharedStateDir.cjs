/**
 * مجلد الحالة المشتركة بين كل حسابات ويندوز على نفس الجهاز — مصدر واحد لكل مستخدميه.
 * ==================================================================================
 * ١٢ ديسمبر (شكوى المالك: «بعد تحديث طلب كود تفاعيل جديد» ونفس بصمة الجهاز):
 * الترخيص كان بيتخزن في `app.getPath('userData')` = `%APPDATA%\<اسم التطبيق>`، وده **لكل حساب
 * ويندوز**، بينما البصمة بتتحسب من العتاد — فحساب تاني بيقرا مجلداً فاضياً ويطلب كوداً.
 *
 * ١٢ ديسمبر (مراجعة): أول نسخة رجّعت `%PROGRAMDATA%` **بالحرف**، فسجل الترخيص كان بيتكتب في
 * جذر `C:\ProgramData\license-record.json` — والمستخدم العادي ما لوش صلاحية إنشاء ملفات هناك،
 * والمثبّت بيجهّز `%PROGRAMDATA%\Agri Plus`. النتيجة: الكتابة المشتركة تفشل وترجع لملف الحساب،
 * وبلاغ المالك يفضل زي ما هو. الدالة بقت ترجّع **مجلد التطبيق** نفسه: `%PROGRAMDATA%\Agri Plus` —
 * نفس المجلد اللي `installer.nsh` بيجهّزه ونفس اللي ساعة التجربة بتكتب فيه.
 *
 * دالة نقية: المنصة والبيئة والحالة مدخلات، مش قراءة من `process`.
 */
'use strict';

const path = require('path');

/** اسم مجلد التطبيق جوه المجلد المشترك — مستخدم في المثبّت (scripts/installer.nsh) كمان. */
const APP_DIR_NAME = 'Agri Plus';

/**
 * @param {{platform?:string, env?:object, packaged?:boolean}} [opts]
 * @returns {string|null} `%PROGRAMDATA%\Agri Plus` على ويندوز، أو null على أي نظام تاني
 */
function sharedStateDir(opts) {
  const o = opts || {};
  const platform = o.platform || process.platform;
  const env = o.env || process.env;
  // تجاوز صريح للاختبار والتشخيص **بس**: مقفول في النسخة المسلّمة (`app.isPackaged`) — ما ينفعش
  // حد يوجّه سجل الترخيص بمتغيّر بيئة في برنامج متثبّت.
  if (env.AGRI_SHARED_STATE_DIR && o.packaged !== true) return String(env.AGRI_SHARED_STATE_DIR);
  if (platform !== 'win32') return null;
  const common = env.PROGRAMDATA || env.ALLUSERSPROFILE || '';
  if (!common) return null;
  return path.join(common, APP_DIR_NAME);
}

module.exports = { sharedStateDir, APP_DIR_NAME };
