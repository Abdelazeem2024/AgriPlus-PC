'use strict';
/**
 * AGP-049 (وجه الحوارات) — `save-file-dialog` و`open-file-dialog` كانوا بيمرّروا `options`
 * بتاعة الـrenderer **كما هي** لـ`dialog.showSaveDialog/showOpenDialog`. أي محتوى مستورد يقدر
 * يحدّد `defaultPath` على `C:\Windows\System32` أو يمرّر خصائص غير مدعومة، والمستخدم يشوف
 * حوار بيبدأ في مكان مش قصده.
 *
 * القاعدة: نمرّر **قائمة حقول معروفة** بس، و`defaultPath` لازم يكون مساراً مطلقاً **جوه** واحد
 * من مجلدات المستخدم المسموحة (بعد `realpath`)، والمرشّحات امتدادات بسيطة بلا فواصل مسار.
 */

const path = require('path');
const fs = require('fs');

const SAVE_PROPERTIES = new Set(['showOverwriteConfirmation', 'createDirectory', 'dontAddToRecent', 'showHiddenFiles']);
const OPEN_PROPERTIES = new Set(['openFile', 'openDirectory', 'multiSelections', 'showHiddenFiles', 'dontAddToRecent', 'promptToCreate', 'noResolveAliases', 'treatPackageAsDirectory']);

function withinRoots(target, roots) {
  let real = target;
  try { real = fs.realpathSync(target); } catch { /* مسار مش موجود بعد — نفحصه معجمياً */ }
  const resolved = path.resolve(real);
  for (const root of roots) {
    if (!root) continue;
    let realRoot = root;
    try { realRoot = fs.realpathSync(root); } catch { /* ignore */ }
    const base = path.resolve(realRoot);
    if (resolved === base || resolved.startsWith(base + path.sep)) return true;
  }
  return false;
}

/**
 * @param {'save'|'open'} kind
 * @param {any} options خام من الـrenderer
 * @param {string[]} roots مجلدات مسموحة لـdefaultPath
 */
function sanitizeDialogOptions(kind, options, roots) {
  const src = options && typeof options === 'object' ? options : {};
  const out = {};
  const dropped = [];
  if (typeof src.title === 'string' && src.title.trim()) out.title = src.title.trim().slice(0, 200);
  if (typeof src.buttonLabel === 'string' && src.buttonLabel.trim()) out.buttonLabel = src.buttonLabel.trim().slice(0, 60);
  if (typeof src.message === 'string' && src.message.trim()) out.message = src.message.trim().slice(0, 300);
  if (typeof src.nameFieldLabel === 'string' && src.nameFieldLabel.trim()) out.nameFieldLabel = src.nameFieldLabel.trim().slice(0, 80);

  if (src.defaultPath !== undefined) {
    const candidate = String(src.defaultPath || '');
    const absolute = path.isAbsolute(candidate);
    if (absolute && withinRoots(candidate, roots || [])) out.defaultPath = candidate;
    else dropped.push('defaultPath');
  }
  if (src.filters !== undefined) {
    const list = Array.isArray(src.filters) ? src.filters : [];
    const clean = [];
    for (const f of list.slice(0, 10)) {
      const name = typeof (f && f.name) === 'string' ? f.name.trim().slice(0, 60) : '';
      const exts = Array.isArray(f && f.extensions) ? f.extensions : [];
      const okExts = exts
        .filter((e) => typeof e === 'string')
        .map((e) => e.trim())
        .filter((e) => /^[A-Za-z0-9*]{1,16}$/.test(e))
        .slice(0, 20);
      if (name && okExts.length) clean.push({ name, extensions: okExts });
    }
    if (clean.length) out.filters = clean;
    if (clean.length !== list.length) dropped.push('filters');
  }
  if (src.properties !== undefined) {
    const allowed = kind === 'save' ? SAVE_PROPERTIES : OPEN_PROPERTIES;
    const list = Array.isArray(src.properties) ? src.properties : [];
    const clean = list.filter((p) => typeof p === 'string' && allowed.has(p)).slice(0, 8);
    if (clean.length) out.properties = clean;
    if (clean.length !== list.length) dropped.push('properties');
  }
  return { options: out, dropped };
}

module.exports = { sanitizeDialogOptions, withinRoots, SAVE_PROPERTIES, OPEN_PROPERTIES };
