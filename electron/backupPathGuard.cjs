/**
 * M-14 — فحص مسار النسخ الاحتياطي في مكان واحد.
 *
 * المقيس قبل: المنتقي (`backup-config-choose-folder`) والنسخ التلقائي بيفحصوا إن المسار مش جوه
 * مجلد التثبيت، لكن `backup-config-update` كان بيقبل أي `backupPath` **بلا فحص** — يعني مسار
 * التثبيت يدخل من هناك، والنسخ تُفقد عند التحديث.
 */
'use strict';

const INSTALL_DIR_REFUSAL = 'لا يمكن اختيار مجلد تثبيت البرنامج كمكان للنسخ الاحتياطي — اختر مجلداً خارجياً آمناً (مثل Documents أو قرص آخر) حتى لا تُفقد النسخ عند التحديث.';

/**
 * @returns {string|null} رسالة الرفض، أو null لو المسار مقبول
 */
/**
 * AGP-049 (وجه المسارات، مقاس المشرف ٣:٣٧): الفحص كان **معجمي** — `junction`/`symlink` اسمه
 * بره مجلد التثبيت ومحتواه جواه بيمر. القاعدة: `realpath` للطرفين قبل المقارنة (ولو المسار مش
 * موجود بعد، بنفحص أقرب أب موجود ثم نكمّل باقي المسار).
 */
function realishPath(p) {
  const pathMod = require('path');
  const fs = require('fs');
  let current = pathMod.resolve(String(p || ''));
  const rest = [];
  for (let i = 0; i < 40; i++) {
    try {
      const real = fs.realpathSync(current);
      return rest.length ? pathMod.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = pathMod.dirname(current);
      if (parent === current) return pathMod.resolve(String(p || ''));
      rest.push(pathMod.basename(current));
      current = parent;
    }
  }
  return pathMod.resolve(String(p || ''));
}

function backupPathRefusal(candidatePath, appInstallDir, isPathInsideDir) {
  if (!candidatePath) return null;
  if (!appInstallDir) return null;
  if (typeof isPathInsideDir !== 'function') return null;
  try {
    const realCandidate = realishPath(candidatePath);
    const realInstall = realishPath(appInstallDir);
    if (isPathInsideDir(candidatePath, appInstallDir)) return INSTALL_DIR_REFUSAL;
    if (isPathInsideDir(realCandidate, realInstall)) return INSTALL_DIR_REFUSAL;
  } catch { return null; }
  return null;
}

module.exports = { backupPathRefusal, realishPath, INSTALL_DIR_REFUSAL };
