/**
 * ٤٢(ج) — الاستعادة ما بترجّعش إعداد النسخ الاحتياطي، ومحدش بيقول للمحل.
 *
 * المراجع D رجّع نسخة ٢٠٢٤ على جهاز فاضي: الإعدادات رجعت، لكن إعداد النسخ التلقائي مش جزء من
 * البيانات المستعادة (مفيش له خانة في `AppData`، والاستعادة في العملية الرئيسية ما بتكتبش
 * `saveConfig` خالص). فالمحل بيشتغل شهور بلا نسخة وهو فاكر إنه محمي.
 *
 * القاعدة: إحنا بنقول ونعرض زرار يفتح الإعداد — **ما بنغيّرش الإعداد نفسه**. القرار للمالك.
 * والصفر مش «مش عارف»: مفيش نسخة مسجّلة تتقال صريحة، والجدول اللي مش معروف يتقال عنه مش معروف.
 */

import { parseDocumentDate } from './utils';

export const RESTORE_NOTICE_AUTO_OFF = 'النسخ التلقائي مقفول. الاستعادة ما بترجّعش إعداد النسخ.';

/** بعد كام يوم نقول إن آخر نسخة قديمة */
export const BACKUP_STALE_DAYS = 7;

export interface BackupHealthInput {
  /** `config.enabled` من إعداد النسخ */
  autoBackupEnabled: boolean;
  /** `config.lastBackupAt` (أو `lastBackupDate` لو الأول فاضي) */
  lastBackupAt?: string;
  now?: Date;
  staleDays?: number;
}

export interface RestoreBackupNotice {
  /** السطور اللي تتعرض، كل واحد لوحده */
  lines: string[];
  /** النص كامل جاهز للعرض */
  text: string;
  autoOff: boolean;
  stale: boolean;
  /** آخر نسخة مسجّلة أصلاً (مش «قديمة») */
  noBackupRecorded: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
// البند 43: منشئ واحد على مستوى الوحدة
const AR_INT_FMT = new Intl.NumberFormat('ar-EG');

/** «٣ نوفمبر» — يوم وشهر بالعربي.
 * ١١ ديسمبر (القارئ A): `lastBackupAt` مش دايماً لحظة زمنية — لو الإعداد القديم فيه
 * `lastBackupDate` بس، القيمة `YYYY-MM-DD`، و`new Date('2026-12-11')` = منتصف ليل UTC،
 * فأي جهاز غرب جرينتش كان بيقول «١٠ ديسمبر». نفس قاعدة تواريخ المستندات في `utils`. */
export function formatBackupDate(iso: string): string {
  const d = parseDocumentDate(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' });
}

/** «من ٣٨ يوم» — بالعربي، واليوم الواحد «من يوم» */
export function formatBackupAge(iso: string, now: Date = new Date()): string {
  const d = parseDocumentDate(iso);
  if (isNaN(d.getTime())) return '';
  const days = Math.floor((now.getTime() - d.getTime()) / DAY_MS);
  if (days <= 0) return 'النهاردة';
  if (days === 1) return 'من يوم';
  if (days === 2) return 'من يومين';
  return `من ${AR_INT_FMT.format(days)} يوم`;
}

/** `null` يعني: مفيش حاجة تستاهل إنها تتقال — النسخ شغّال وآخر نسخة قريبة. */
export function restoreBackupNotice(input: BackupHealthInput): RestoreBackupNotice | null {
  const now = input.now || new Date();
  const staleDays = typeof input.staleDays === 'number' ? input.staleDays : BACKUP_STALE_DAYS;
  const lines: string[] = [];

  const autoOff = input.autoBackupEnabled !== true;
  if (autoOff) lines.push(RESTORE_NOTICE_AUTO_OFF);

  const raw = String(input.lastBackupAt || '').trim();
  let stale = false;
  let noBackupRecorded = false;
  if (raw === '') {
    noBackupRecorded = true;
    stale = true;
    lines.push('مفيش نسخة احتياطية مسجّلة — يعني مفيش نسخة محفوظة بعد الاستعادة.');
  } else {
    const at = parseDocumentDate(raw);
    const days = isNaN(at.getTime()) ? null : Math.floor((now.getTime() - at.getTime()) / DAY_MS);
    if (days === null) {
      stale = true;
      lines.push(`آخر نسخة احتياطية مسجّلة بتاريخ غير مقروء («${raw}») — مش قادر أقول عمرها.`);
    } else if (days >= staleDays) {
      stale = true;
      lines.push(`آخر نسخة: ${formatBackupDate(raw)} — ${formatBackupAge(raw, now)}.`);
    }
  }

  if (lines.length === 0) return null;
  return { lines, text: lines.join('\n'), autoOff, stale, noBackupRecorded };
}
