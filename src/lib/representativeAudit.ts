/**
 * AG-P2-ص9ب: سطر حذف المندوب — كتابته وقراءته.
 *
 * السطر هو اللحظة الوحيدة التي تُلتقط فيها هوية المندوب قبل أن يختفي: الاسم والمعرّف والهاتف والمنطقة،
 * وما كان في عهدته من بضاعة أول المدة (وحدات وقيمة). الحذف المسموح هو حذف مندوب لا عهدة له، فالسطر
 * يقول «لا شيء» صراحةً بدل أن يسكت.
 *
 * والقارئ يستخرج الهوية وحدها. ما في السطر من قيمة عهدة لا يُكتب في أي مكان عند الإعادة: عهدة المندوب
 * ترجع من سطر مستند أول المدة الذي يجد صاحبه من جديد — كتابتها هنا تُضاعفها.
 */

export interface RepresentativeDeleteLine {
  name: string;
  phone: string;
  region: string;
  company: string;
  openingBalance: number;
  openingBalanceDate: string;
  units: number;
  value: number;
}

const grab = (text: string, label: string): string => {
  const m = new RegExp(label + '\\s*:\\s*([^|]+)').exec(text);
  return m ? m[1].trim() : '';
};

export function representativeDeleteLine(
  rep: { id: string; name: string; phone?: string; region?: string; company?: string; openingBalance?: number; openingBalanceDate?: string },
  holdings: { units: number; value: number }
): string {
  const units = Number(holdings?.units) || 0;
  const value = Number(holdings?.value) || 0;
  const held = units > 0
    ? `${units} وحدة بقيمة ${value.toFixed(2)}`
    : `لا شيء (0 وحدة بقيمة 0.00)`;
  const ob = Number(rep.openingBalance) || 0;
  return `الاسم: ${rep.name} | معرّف المندوب: ${rep.id} | الهاتف: ${rep.phone || '—'} | المنطقة: ${rep.region || '—'} | الشركة: ${rep.company || '—'} | الرصيد الافتتاحي عند الحذف: ${ob.toFixed(2)}${rep.openingBalanceDate ? ' بتاريخ ' + rep.openingBalanceDate : ''} | عهدة أول المدة عند الحذف: ${held}`;
}

export function repIdFromLine(details?: string): string {
  return grab(String(details || ''), 'معرّف المندوب');
}

export function parseRepresentativeDeleteLine(details?: string): RepresentativeDeleteLine {
  const text = String(details || '');
  const held = grab(text, 'عهدة أول المدة عند الحذف');
  const m = /([0-9]+(?:\.[0-9]+)?)\s*وحدة(?:\s*بقيمة\s*([0-9]+(?:\.[0-9]+)?))?/.exec(held);
  const obText = grab(text, 'الرصيد الافتتاحي عند الحذف');
  const obMatch = /(-?[0-9]+(?:\.[0-9]+)?)(?:\s*بتاريخ\s*(\S+))?/.exec(obText);
  return {
    name: grab(text, 'الاسم'),
    phone: grab(text, 'الهاتف') === '—' ? '' : grab(text, 'الهاتف'),
    region: grab(text, 'المنطقة') === '—' ? '' : grab(text, 'المنطقة'),
    company: grab(text, 'الشركة') === '—' ? '' : grab(text, 'الشركة'),
    openingBalance: obMatch ? Number(obMatch[1]) || 0 : 0,
    openingBalanceDate: obMatch && obMatch[2] ? obMatch[2] : '',
    units: m ? Number(m[1]) : 0,
    value: m && m[2] ? Number(m[2]) : 0
  };
}
