// كشف حساب المندوب: الحساب نفسه في مكان واحد، خارج الصفحة — عشان الحارس يقيسه بمُدخل حقيقي
// بدل ما يقيس نص الشاشة. الصفر والنص غير المقروء هما اللي كانوا بيضيّعوا الحكم على الورق.
import { getStockReceiptValueBreakdown, getRepresentativeReturnValueBreakdown, getRepresentativeOpeningStock, documentTotalMismatches, documentMismatchDetail } from './accounting';
import { readMoney } from './amounts';

export type RepresentativeStatementRow = {
  date: string;
  type: string;
  ref: string;
  debit: number | null;
  credit: number | null;
  notes: string;
  balance: number;
  /** سطر فيه جزء مجهول القيمة خارج الرقم المعروف (بضاعة أول مدة مجهولة التكلفة). */
  unknown?: boolean;
};

export type RepresentativeStatement = {
  rows: RepresentativeStatementRow[];
  totalDebit: number;
  totalCredit: number;
  balance: number;
  /** رصيد ما قبل الفترة — الفلتر بيخفي الحركة مش بيلغيها. */
  openingBalance: number;
  unknownRows: number;
  documentMismatches: Array<{ kind: string; id: string; label: string; stored: number; lines: number }>;
  partial: boolean;
  unknownDebit: number;
  unknownCredit: number;
  verdictText: string;
  remainingText: string;
  /**
   * (١٤ ديسمبر) «دفعة زيادة»: المدفوع أكبر من (المستلم − المرتجع). بيان للمبلغ والتاريخ،
   * **مش داخل في الإجماليات ولا في الرصيد**.
   */
  overpaid?: { amount: number; date: string } | null;
};

export function buildRepresentativeStatement(
  rep: any,
  data: any,
  fromDate: string,
  toDate: string
): RepresentativeStatement | null {
  if (!rep) return null;

  if (!rep) return null;

  type Row = {
    date: string;
    type: string;
    ref: string;
    debit: number | null;
    credit: number | null;
    notes: string;
    unknown?: boolean;
  };

  // مرجع المستند على الورق: رقم المستند، وإلا التاريخ، وإلا معرّف قصير (مش UUID مقطوع —
  // نفس عيب ورقة الفاتورة اللي اتشال). العميل بيقرا الورق، والـUUID مش مرجع.
  const docRef = (rec: any, kind: string) => {
    const num = String(rec?.receiptNumber || rec?.docNumber || rec?.number || '').trim();
    if (num) return `#${num}`;
    const id = String(rec?.id || '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    return id && !isUuid ? `#${id}` : kind;
  };

  const rows: Row[] = [];
  const allMismatches = documentTotalMismatches({
    stockReceipts: (data.stockReceipts || []).filter((x: any) => String(x.representativeId ?? '') === String(rep.id)),
    representativeReturns: (data.representativeReturns || []).filter((x: any) => String(x.representativeId ?? '') === String(rep.id))
  });
  const mismatchNote = (doc: any, kind: string) => {
    const m = allMismatches.find((x) => x.kind === kind && x.id === String(doc.id || ''));
    return m ? ` | اختلاف إجمالي مستند: ${documentMismatchDetail(m)}` : '';
  };

  // R-049/R-126: الرصيد الافتتاحي للمندوب (النواة بتحسبه في getRepresentativeBalance) كان غايباً
  // من الكشف شاشةً وورقاً، فالكشف بيخالف النواة بمقداره. سطر مؤرَّخ بتاريخ الافتتاحي (أو قبل كل
  // شيء لو بلا تاريخ) فيدخل الافتتاحي/الفترة/الختامي و«دفعة زيادة» بنفس قواعد باقي السطور.
  {
    const openingRead = readMoney((rep as any).openingBalance ?? 0);
    const openingDate = String((rep as any).openingBalanceDate || '').slice(0, 10);
    if (!openingRead.ok) {
      rows.push({ date: openingDate, type: 'رصيد افتتاحي', ref: 'افتتاحي', debit: null, credit: 0, notes: 'رصيد افتتاحي غير مقروء — القيمة غير معروفة' });
    } else if (Number(openingRead.value) !== 0) {
      const v = Number(openingRead.value);
      rows.push({
        date: openingDate, type: 'رصيد افتتاحي', ref: 'افتتاحي',
        debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0,
        notes: v > 0 ? 'مستحق للمندوب على المحل من قبل الفترة' : 'مستحق للمحل على المندوب من قبل الفترة'
      });
    }
  }

  // M4 (قرار المالك ١٨ ديسمبر): بضاعة أول المدة باسم المندوب دَين على المحل له، فسطرها
  // مدين في الكشف نفسه (شاشة وورق) بنفس قيمة النواة — لا سطر جانبي «لا يُعاد احتسابه».
  // سطر مجهول التكلفة خارج القيمة المعروفة وموسوم، فالحكم «مش محسوم» لا رقم ناقص صامت.
  for (const doc of getRepresentativeOpeningStock(rep.id, data).docs) {
    rows.push({
      date: doc.openingDate,
      type: 'بضاعة أول المدة',
      ref: doc.docNumber ? `#${doc.docNumber}` : 'أول المدة',
      debit: doc.value,
      credit: 0,
      unknown: doc.unknownLines > 0,
      notes: doc.items.map((i: any) => `${i.productName || i.productId}×${i.quantity}`).join('، ')
        + ' | مستحق للمندوب على المحل'
        + (doc.unknownLines > 0
          ? ` | ${doc.unknownLines} سطر بتكلفة غير معروفة خارج القيمة${doc.unknownNames.length ? `: ${doc.unknownNames.join('، ')}` : ''}`
          : '')
    });
  }

  const inRange = (d: string) => {
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  for (const rec of (data.stockReceipts || []).filter((s: any) => String(s.representativeId ?? '') === String(rep.id))) {
    // tip25 (بند V): القيمة من التعريف الواحد، والسطر المستبعد يتسمّى في الكشف بدل ما يتسقّط بصمت.
    const breakdown = getStockReceiptValueBreakdown(rec, data.products);
    const val = breakdown.value;
    const excludedNote = breakdown.unknownLines > 0
      ? (breakdown.excluded
        ? ` | ${breakdown.unknownLines} سطر بتكلفة غير معروفة خارج قيمة المستند${breakdown.unknownNames.length ? `: ${breakdown.unknownNames.join('، ')}` : ''}`
        : ` | ملاحظة: ${breakdown.unknownLines} سطر بلا تكلفة — القيمة من إجمالي المستند المخزَّن${breakdown.unknownNames.length ? `: ${breakdown.unknownNames.join('، ')}` : ''}`)
      : '';
    rows.push({
      date: rec.date,
      type: 'استلام بضاعة',
      ref: docRef(rec, 'استلام'),
      debit: val,
      credit: 0,
      notes: rec.items.map((i: any) => `${i.productName}×${i.quantity}`).join('، ') + (rec.notes ? ` | ${rec.notes}` : '') + excludedNote + mismatchNote(rec, 'stockReceipt')
    });
  }

  for (const ret of (data.representativeReturns || []).filter((r: any) => String(r.representativeId ?? '') === String(rep.id))) {
    // tip25 (خطوة 1): قيمة المرتجع من التعريف الواحد، والسطر المستبعد يتسمّى في الكشف
    const retBreakdown = getRepresentativeReturnValueBreakdown(ret, data.products);
    const retExcluded = retBreakdown.unknownLines > 0
      ? (retBreakdown.excluded
        ? ` | ${retBreakdown.unknownLines} سطر بسعر غير معروف خارج قيمة المستند${retBreakdown.unknownNames.length ? `: ${retBreakdown.unknownNames.join('، ')}` : ''}`
        : ` | ملاحظة: ${retBreakdown.unknownLines} سطر بلا سعر — القيمة من إجمالي المستند المخزَّن${retBreakdown.unknownNames.length ? `: ${retBreakdown.unknownNames.join('، ')}` : ''}`)
      : '';
    rows.push({
      date: ret.date,
      type: 'مرتجع بضاعة',
      ref: docRef(ret, 'مرتجع'),
      debit: 0,
      credit: retBreakdown.value,
      notes: ret.items.map((i: any) => `${i.productName}×${i.quantity}`).join('، ') + (ret.notes ? ` | ${ret.notes}` : '') + retExcluded + mismatchNote(ret, 'representativeReturn')
    });
  }

  for (const pay of (data.payments || []).filter((p: any) => String(p.representativeId ?? '') === String(rep.id))) {
    rows.push({
      date: pay.date,
      type: 'دفعة',
      ref: docRef(pay, 'دفعة'),
      debit: 0,
      // حدّ القراية: مبلغ الدفعة غير المقروء كان بيفضل نصاً خاماً، فالعدّاد يقول صفر مجهول
      // والجمع النصّي يطلع «0غير معروف» والمتبقي NaN ⇒ الورق يطبع 0.00 والحكم «مسدد».
      // الفاشل يبقى null (مش صفر ومش نص) — ساعتها العدّاد والحكم والورق بيقروا نفس الحقيقة.
      credit: (() => { const m = readMoney(pay.amount); return m.ok ? m.value : null; })(),
      notes: pay.notes || 'دفعة نقدية'
    });
  }

  // ١١ ديسمبر (تدقيق عدائي): الرصيد كان بيتجمع من سطور **الفترة المفلترة** بس، فكشف ١٥–٣٠
  // نوفمبر لمندوب عليه استلام ١٠٠٠ في ١ نوفمبر كان بيقول «المستحق للمحل ٤٠٠» بينما الرصيد
  // الحقيقي +٦٠٠. الفلتر بيخفي الحركة، مش بيلغيها. الحل: رصيد افتتاحي = كل ما قبل الفترة،
  // والسطور المعروضة هي الفترة، والرصيد الجاري والختامي بيبدأوا من الافتتاحي.
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
  const openingRows = fromDate ? rows.filter(r => r.date < fromDate) : [];
  const periodRows = rows.filter(r => inRange(r.date));
  const openingUnknown = openingRows.filter(r => r.debit === null || r.credit === null || r.unknown).length;
  const openingBalance = openingRows.reduce((s, r) => s + (r.debit ?? 0) - (r.credit ?? 0), 0);

  let running = openingBalance;
  const withBalance = periodRows.map(r => {
    running += (r.debit ?? 0) - (r.credit ?? 0);
    return { ...r, balance: running };
  });

  // tip25/26: المستندات المجهولة مستبعدة من الإجمالي ومعدودة — والعدّاد بيتعرض على الكارت
  // (كان محسوباً ومالوش استخدام، فالكارت كان بيقول ١٤٬٠٠٠ بلا كلمة إن مستنداً خارج الرقم).
  const unknownInPeriod = periodRows.filter(r => r.debit === null || r.credit === null || r.unknown).length;
  // tip31: العدّاد الكلي مش كفاية — كل كارت لازم يقول هو نفسه كام مستند مجهول في جانبه،
  // وإلا كارت الدائن يقرا رقماً كاملاً وكارت المدين يقول «ناقص».
  const unknownDebit = periodRows.filter(r => r.debit === null || r.unknown).length;
  const unknownCredit = periodRows.filter(r => r.credit === null).length;
  const totalDebit = periodRows.reduce((s, r) => s + (r.debit ?? 0), 0);
  const totalCredit = periodRows.reduce((s, r) => s + (r.credit ?? 0), 0);
  // مجهول قبل الفترة بيخلّي الختامي مجهول كمان: مفيش رقم مقاس ناقص. `unknownRows` هو الإجمالي
  // اللي الحكم بيقيسه (ومكتوب بالاسم ده في حارس الاتجاه)، والكروت بتعرض مجهول الفترة.
  const unknownRows = unknownInPeriod + openingUnknown;

  // الحكم والنص: الرصيد مش محسوم لو فيه مستند مجهول — والورق والشاشة بيقروا من هنا،
  // فمفيش نسختين من نفس القاعدة. الصفر الصحيح يبقى «مسدد»، والمجهول يبقى «غير معروف».
  // قرار المالك (١١/١٢): الصياغة القديمة «مستحق للمندوب / عليه بضاعة» فيها شرطة مائلة بتتقرا
  // اختيارين، والقارئ مش عارف مين ليه على مين. الجملة الجديدة بتقول الاتجاه مرة واحدة.
  // فرع «مش محسوم» بيفضل الأول: بيحمي من رقم مضخّم قبل أي حكم اتجاه.
  const closing = openingBalance + totalDebit - totalCredit;
  const verdictText = unknownRows > 0
    ? `مش محسوم — فيه ${unknownRows} مستند قيمته غير معروفة، والرقم ده للمعروف بس`
    // (١٤ ديسمبر، تصحيح المالك ٨:٤٧ م): المندوب مندوب شركة المبيدات والمحل بيشتري منه.
    // الرصيد = افتتاحي + أول مدة باسمه + مستلم − مرتجع − مدفوع. موجب ⇒ المحل استلم بضاعة ودفع أقل ⇒ **المستحق للمندوب
    // على المحل**. سالب ⇒ المحل دفع أكتر مما استلم ⇒ **المستحق للمحل على المندوب**.
    // السبب مكتوب بين قوسين عشان ما يبقاش فيه لبس، والنص واحد على الشاشة والورق.
    : closing > 0 ? 'المستحق للمندوب على المحل (استلم بضاعة ودفع أقل)'
      : closing < 0 ? 'المستحق للمحل على المندوب (دفع أكتر مما استلم)'
        : 'مسدَّد بالكامل';
  const remainingText = unknownRows > 0 ? 'غير معروف' : String(Math.abs(closing));

  // (١٤ ديسمبر، طلب المالك): «دفعة زيادة» — بيان بالمبلغ والتاريخ لما المدفوع يزيد عن
  // (المستلم − المرتجع). **مش داخل في الإجماليات ولا في الرصيد** (الرصيد أصلاً مستلم−مرتجع−مدفوع
  // فبيبقى سالب)، بس الزيادة تتقال بالاسم بدل ما تختفي جوه سطر دفعة عادي.
  // أنواع السطور في الكشف: «استلام بضاعة» · «مرتجع بضاعة» · «دفعة» — المطابقة بالبادئة/الاحتواء
  // (المطابقة الحرفية كانت بترجّع صفر مستلم، فالزيادة تطلع كل المدفوع).
  // R-126: «دفعة زيادة» داخل نطاق الكشف فقط (حتى نهاية الفترة)، والمجهول بعد
  // الفترة لا يكتم حكم فترة مغلقة ولا يدخل رقمها.
  const scopedRows = rows.filter(r => !toDate || String(r.date || '') <= toDate);
  const receivedTotal = scopedRows.filter(r => String(r.type || '').startsWith('استلام')).reduce((x, r) => x + (r.debit ?? 0), 0);
  const returnedTotal = scopedRows.filter(r => String(r.type || '').includes('مرتجع')).reduce((x, r) => x + (r.credit ?? 0), 0);
  const paidTotal = scopedRows.filter(r => String(r.type || '').includes('دفعة')).reduce((x, r) => x + (r.credit ?? 0), 0);
  const openingNet = scopedRows.filter(r => String(r.type || '').includes('افتتاحي') || String(r.type || '').includes('أول المدة'))
    .reduce((x, r) => x + (r.debit ?? 0) - (r.credit ?? 0), 0);
  const overpaidAmount = Math.round((paidTotal - Math.max(0, openingNet + receivedTotal - returnedTotal)) * 100) / 100;
  // AGP-068 (مقاس المشرف ١١:٢٠): لما فيه مستند مبلغه غير مقروء، الحكم كله «مش محسوم» — ورقم
  // «دفعة زيادة» مؤرَّخ بتاريخ مستند مجهول بيبقى ادّعاء قاطع على بيانات ناقصة. الرقم بيتشال
  // والسبب بيتقال، بدل ما الشاشة تقول «مش محسوم» وتطبع رقم قاطع تحتها.
  const overpaid = unknownRows > 0 ? null : overpaidAmount > 0.005
    ? {
        amount: overpaidAmount,
        date: (() => {
          const pays = scopedRows.filter(r => String(r.type || '').includes('دفعة')).map(r => String(r.date || '')).sort();
          return pays.length ? pays[pays.length - 1] : '';
        })()
      }
    : null;
  return {
    overpaid,
    verdictText,
    remainingText,
    rows: withBalance,
    totalDebit,
    totalCredit,
    // الرصيد الختامي = افتتاحي + حركة الفترة (مش حركة الفترة لوحدها).
    balance: closing,
    openingBalance,
    unknownRows,
    documentMismatches: allMismatches,
    partial: unknownRows > 0,
    unknownDebit,
    unknownCredit
  };
}
