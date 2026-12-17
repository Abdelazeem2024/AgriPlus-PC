/**
 * مرساة الجهاز — تمنع سجل ترخيص منسوخ من القبول على جهاز تاني (PC-005، قرار ١٤ ديسمبر)
 * ==================================================================================
 * العيب المقيس: `oldFingerprint.acceptOnce` بيقبل كود بصمة قديمة **مرة واحدة** على أي جهاز،
 * بشرط إن السجل فيه البصمة القديمة. نسخ ملف السجل لجهاز تاني كان بيدّي قبولاً واحداً هناك.
 *
 * المرساة: ملف في مجلد الحالة **المشترك على مستوى الجهاز** (`%PROGRAMDATA%\Agri Plus`) —
 * مش جوه مجلد المستخدم، فما بيتنسخش مع الشخصية. بيسجّل بصمة الجهاز اللي شغّل البرنامج أول مرة.
 *
 * القاعدة:
 *  • مفيش مرساة (أول تشغيل على الجهاز ده) ⇒ **ما بنقبلش** بصمة قديمة. البصمة الحالية بتتكتب
 *    في المرساة، والعميل بيطلب كود جديد. إحنا مش قادرين نفرّق بين «نفس الجهاز اتغيّرت بصمته»
 *    و«سجل منسوخ على جهاز جديد» — والقاعدة المتفق عليها: المنسوخ ما يقبلش ولا مرة.
 *  • المرساة = بصمة الجهاز الحالية، والسجل بيحمل نفس البصمة ⇒ ده نفس الجهاز اللي بصمته اتغيّرت
 *    (تحديث/اسم جهاز) ⇒ القبول مرة واحدة مسموح (السلوك اللي المالك طلبه ١١ ديسمبر).
 *  • المرساة = بصمة تانية غير الحالية ⇒ الجهاز اتغيّر أو الشخصية اتنسخت ⇒ مرفوض، والمرساة ما بتتغيّرش.
 *
 * دوال نقية: الملف والمحتوى مدخلات، مش قراءة من `process`.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ANCHOR_FILE = 'device-anchor.json';

/**
 * @param {{anchor?:{machineId?:string}|null, record?:{machineId?:string}|null, currentMachineId?:string}} input
 * @returns {{allow:boolean, reason:string, writeAnchor:string|null, keepAnchor:boolean}}
 */
function anchorDecision(input) {
  const i = input || {};
  const current = String(i.currentMachineId || '').trim();
  const recordId = String((i.record && i.record.machineId) || '').trim();
  const anchorId = i.anchor && i.anchor.machineId ? String(i.anchor.machineId).trim() : '';
  if (!current) return { allow: false, reason: 'no_current_fingerprint', writeAnchor: null, keepAnchor: false };
  if (!anchorId) {
    // أول تشغيل على الجهاز: نربط المرساة بالبصمة الحالية، والقبول القديم مرفوض (مفيش دليل جهاز).
    return { allow: false, reason: 'no_anchor', writeAnchor: current, keepAnchor: false };
  }
  if (!recordId || recordId !== anchorId) {
    return { allow: false, reason: 'record_not_from_this_device', writeAnchor: null, keepAnchor: true };
  }
  if (anchorId !== current) {
    // R-137: المرساة والسجل على البصمة القديمة والحالية جديدة = بصمة تغيّرت على جهاز
    // مُرسى أصلًا — ده المسار الحقيقي الوحيد للقبول مرة واحدة، وكان ميتًا قبل كده.
    return { allow: true, reason: 'fingerprint_changed_on_anchored_device', writeAnchor: current, keepAnchor: false };
  }
  return { allow: true, reason: 'same_device', writeAnchor: null, keepAnchor: true };
}

function anchorPath(dir) {
  return dir ? path.join(String(dir), ANCHOR_FILE) : null;
}

function readAnchor(dir) {
  const file = anchorPath(dir);
  if (!file) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' ? raw : null;
  } catch { return null; }
}

function writeAnchor(dir, machineId) {
  const file = anchorPath(dir);
  if (!file || !machineId) return false;
  try {
    fs.mkdirSync(String(dir), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ machineId: String(machineId), at: new Date().toISOString() }, null, 2) + '\n', 'utf8');
    return true;
  } catch { return false; }
}

module.exports = { anchorDecision, anchorPath, readAnchor, writeAnchor, ANCHOR_FILE };
