/**
 * AG-P2-س5: ورقة تكلفة المبيعات وتقييم المخزون — ورقة تُطبع أو تُصدَّر، مش رقمين على شاشة.
 *
 * كل رقم من مصدره الوحيد: تكلفة المبيعات من ملخص الربح، والتقييم من الطبقات، وبضاعة أول المدة من
 * ملخص أول المدة. الورقة بتقول نطاقها على الورق نفسه: الفترة اللي التكلفة بتغطيها، والسطور المجهولة
 * التكلفة اللي اتحسبت عددها وخرجت من القيمة — عشان المحاسب اللي بيقرأ الورقة يعرف هو شايف إيه.
 */
import { arabicCountPhrase, formatMoney, formatDate, getCurrentShopCurrency } from './utils';

const LAYER_FORMS = { one: 'طبقة واحدة', two: 'طبقتان', few: 'طبقات', many: 'طبقة' };
const LINE_FORMS = { one: 'سطر واحد', two: 'سطران', few: 'سطور', many: 'سطر' };
const SALE_LINE_FORMS = { one: 'سطر بيع واحد', two: 'سطرا بيع', few: 'أسطر بيع', many: 'سطر بيع' };

export interface CostSheetInput {
  fromDate?: string;
  toDate?: string;
  costOfSales: number;
  /** مصروفات نفس الفترة — تخصم من صافي الربح وتظهر على الورقة بنفس رقم الشاشة */
  expenses?: { total: number; count?: number };
  valuation: { value: number; unknownLayers: number; layers: number; unknownLayerNames?: string[] };
  openingStock: { value: number; units: number; lines: number; heldByRepsValue: number; unknownLines: number };
  /** سطور البيع اللي تكلفتها غير معروفة: عددها وأسماء أصنافها — أو صفر مع بيان بالكلام */
  unknownSaleLines?: { count: number; names: string[]; value?: number; unreadableCount?: number; unreadableNames?: string[] };
  /**
   * tip30-٤ (حكم المالك، 10 ديسمبر): المشتريات سطر على الورق. القيمة من استلامات البضاعة
   * المسجّلة (الاستلام المحذوف خارجها لأنه مش في القائمة أصلاً)، والاستلام المجهول القيمة
   * بيتعدّ ويتسمّى بدل ما يدخل صفراً.
   */
  purchases?: { value: number; receipts: number; unknownReceipts: number; unknownNames: string[]; openingDocsInPeriod?: { value: number; docs: number; names: string[] } };
  /**
   * tip30-١٢ (حكم المالك، 11 ديسمبر): الفرق لما البرنامج يقدر يحسب سببه يتقال بالاسم والأرقام.
   * «السبب مش معروف» للحالة اللي البرنامج فعلاً مش عارفها بس.
   */
  fifoCostOfSales?: number;
  /**
   * M7: بيع فوق المخزون الصافي في نطاق الورقة (عجز الفواتير ناقص ما رجع منه).
   * تكلفته التقديرية دخلت تكلفة المبيعات بلا وارد يقابلها، فمساهمته في فرق
   * المعادلة = −قيمته. يُسمّى سببًا فقط لو طابق الفرق؛ غير كده جزء + باقي.
   */
  stockShortfall?: { quantity: number; value: number; names?: string[] };
  /**
   * tip30-١٤ (حكم المالك، 11 ديسمبر): الاستلامات المحذوفة داخل نطاق الورق — الحذف سبب معروف،
   * وسطر «السبب مش معروف» ممنوع لما البرنامج عنده السجل اللي بيسمّيه.
   */
  deletedReceipts?: Array<{ label: string; date: string; details: string }>;
  periodLabel?: string;
  /**
   * tip30-٦ (حكم المالك، 11 ديسمبر): أساس أول المدة وآخر المخزون.
   * بلا فلتر: بضاعة أول المدة المسجّلة والتقييم الحالي (كل الفترة المسجّلة).
   * بفلتر: إعادة بناء من الطبقات المؤرخة على حدود الفترة — والورق لازم يقول كده.
   */
  /**
   * tip30-٦: المرتجعات اللي رجعت للمخزون خلال الفترة، بقيمة تكلفتها — الطرف الخامس اللي
   * المعادلة محتاجاه: أول المدة + المشتريات + مرتجعات للمخزون = آخر المخزون + تكلفة المبيعات.
   * بلا السطر ده المعادلة مستحيلة تقفل في أي فترة فيها مرتجع (الوحدات رجعت للرف بقيمة).
   */
  returnsToStock?: { value: number; count: number; unknownCount?: number };
  /**
   * PC-067 (مقاس ١٥ ديسمبر): مرتجعات المندوبين اللي رجعت للمخزون خلال الفترة — وارد مخزون بقيمته،
   * زي مرتجع العميل بالظبط. كانت خارج المعادلة، فالورقة تطلع فرقاً وتقول «السبب مش معروف» وفيه
   * مستند مسمّى على الشاشة التانية.
   */
  repReturnsToStock?: { value: number; count: number; unknownCount?: number };
  /**
   * PC-067: تسويات الجرد (زيادة دفعة/مطابقة كمية) خلال الفترة — بتغيّر قيمة المخزون بلا فاتورة
   * ولا استلام، فبتدخل المعادلة كوارد بقيمة تكلفتها وبتتسمّى في سبب الفرق.
   */
  inventoryAdjustments?: { value: number; count: number; unknownCount?: number };
  basis?: {
    rebuilt: boolean;
    addedBackSalesAtStart?: number;
    addedBackSalesAtEnd?: number;
  };
  /**
   * tip25 (بند E): مطابقة رصيد الصنف مع مجموع كميات طبقاته — مصدران لنفس الحقيقة.
   * الفرق يُطبع على الورقة كسطر، ولو كان صفراً تقول الورقة ذلك بالكلام بدل أن تسكت.
   */
  stockDrift?: {
    products: number;
    totalDifference: number;
    rows: Array<{ name: string; currentStock: number; layerQuantity: number; difference: number }>;
    /** tip25: طبقات لصنف غير موجود — تُعدّ وتُسمّى على الورقة كمان */
    orphanLayers?: Array<{ productId: string; quantity: number }>;
    orphanQuantity?: number;
  };
}

export interface CostSheet {
  title: string;
  scope: string[];
  rows: (string | number)[][];
  headers: string[];
  csvName: string;
}

// tip30-٦ (حكم المالك): كل مبلغ على الورق ياخد عملته. أرقام لاتينية بمنزلتين — الشكل ده مقبول
// في فاتورة مصرية، واللي ناقص كان العملة نفسها. الورق بيتسلّم لمحاسب أو عميل، ورقم بلا عملة مش رقم.
// الفورماتر الوحيد للفلوس — مفيش دالة فلوس محلية هنا
const roundMoneySafe = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function buildCostSheet(input: CostSheetInput): CostSheet {
  const from = String(input.fromDate || '').trim();
  const to = String(input.toDate || '').trim();
  const period = from || to
    ? `الفترة: ${from || 'البداية'} إلى ${to || 'اليوم'}`
    : 'الفترة: كل الفترة المسجّلة';
  const scope: string[] = [period];
  // الاستثناءات بتتقال في الحالتين: لما فيه استثناء بيتسمّى، ولما مفيش بتتقال بالكلام.
  // السكوت والاكتمال بيبانوا زي بعض على الورق، والمحاسب مش بيقدر يفرّق بينهم.
  const saleLines = input.unknownSaleLines || { count: 0, names: [] };
  const layersPhrase = arabicCountPhrase(input.valuation.layers, LAYER_FORMS);
  const linesPhrase = arabicCountPhrase(input.openingStock.lines, LINE_FORMS);
  const saleLinesPhrase = arabicCountPhrase(saleLines.count, SALE_LINE_FORMS);
  // tip30-٢ (حكم المالك، 10 ديسمبر): الورق ممنوع يقول «لا سطور مستبعدة» إلا لو العدد صفر فعلاً
  // محسوب في نفس الاستدعاء. المستند التالف (بنوده لا تُقرأ) بيدخل العدّ من getUnknownCostSaleLines،
  // فالسطر بيقول العدد والسبب والمبلغ — نفس وسم شاشة الأرباح.
  const saleLinesValue = Number(saleLines.value || 0);
  // ١١ ديسمبر (كسر المدقق على tip34): الفاتورة/المرتجع اللي مبلغه غير مقروء بيخرج من تكلفة
  // المبيعات بالكامل، وكان بيخرج صامتاً — الورق يقول «لا سطور مستبعدة» وهو مستبعد. السبب هنا
  // مش تكلفة مجهولة، دي ورقة ما تتقراش، فبتتسمّى بحالتها وبرقمها.
  const unreadableSaleCount = Number(saleLines.unreadableCount || 0);
  const unreadableSaleNames = saleLines.unreadableNames || [];
  const unreadableSalePhrase = unreadableSaleCount === 1 ? 'فاتورة/مرتجع واحد' : `${unreadableSaleCount} فواتير/مرتجعات`;
  const saleParts: string[] = [];
  if (saleLines.count > 0) {
    saleParts.push(`${saleLinesPhrase} بتكلفة غير معروفة خارج التكلفة${saleLinesValue > 0 ? ` (إجماليها ${formatMoney(saleLinesValue)})` : ''}${saleLines.names.length ? ` — ${saleLines.names.join('، ')}` : ''}`);
  }
  if (unreadableSaleCount > 0) {
    saleParts.push(`${unreadableSalePhrase} بمبلغ غير مقروء خارج التكلفة${unreadableSaleNames.length ? ` — ${unreadableSaleNames.join('، ')}` : ''}`);
  }
  scope.push(saleParts.length > 0
    ? `تكلفة المبيعات: ${saleParts.join('، و')}`
    : 'تكلفة المبيعات: لا سطور مستبعدة (كل سطور البيع مقيّمة)');
  // AGP-070 (١٧ ديسمبر): الطبقة المستقبلية بتتشال من تقييم النهارده (مخزون لسه مش في المحل) —
  // وكانت بتتشال **بصامت**، فالورق يقول «لا طبقات مستبعدة» والتقييم ناقص بلا سبب مكتوب.
  // **سطر واحد للحالة الواحدة:** لما فيه طبقات مستقبلية، سطرها **يحلّ محل** سطر «لا طبقات
  // مستبعدة» — مش يتضاف تحته. سطرين بنفس العنوان وبيقولوا عكس بعض بيخلّوا المحل يشك في الورقة كلها.
  const futureLayers = Number((input.valuation as any).futureDatedLayers || 0);
  const futureNames = ((input.valuation as any).futureDatedProductNames || []) as string[];
  const futureIds = ((input.valuation as any).futureDatedProductIds || []) as string[];
  const futureNamed = futureNames.length > 0 ? futureNames.join('، ') : futureIds.join('، ');
  const unknownLayerNames = (input.valuation.unknownLayerNames || []) as string[];
  const excludedParts: string[] = [];
  if (input.valuation.unknownLayers > 0) {
    const unknownPhrase = arabicCountPhrase(input.valuation.unknownLayers, LAYER_FORMS);
    excludedParts.push(`${unknownPhrase} بتكلفة غير معروفة خارج التقييم${unknownLayerNames.length ? ` — ${unknownLayerNames.join('، ')}` : ''}`);
  }
  if (futureLayers > 0) {
    const futurePhrase = arabicCountPhrase(futureLayers, LAYER_FORMS);
    // المطابقة: «طبقتان مستبعدتان» (مثنى) · «طبقات مستبعدة» (جمع) — نفس القاعدة في الجملة كلها.
    const excludedWord = futureLayers === 2 ? 'مستبعدتان' : 'مستبعدة';
    excludedParts.push(`${futurePhrase} بتاريخ مستقبلي ${excludedWord} من تقييم النهارده (قيمتها ${formatMoney(Number((input.valuation as any).futureDatedValue) || 0)}) — مش في المحل لسه${futureNamed ? ` — ${futureNamed}` : ''}`);
  }
  // «من أصل» بياخد الجر: «طبقتين» مش «طبقتان»، و«3 طبقات» مش «3 طبقة».
  const totalLayers = Number(input.valuation.layers) || 0;
  // ١٧ ديسمبر (تصحيح عربي على ورق بيتسلّم): بعد «من أصل» الجر — «3 طبقات» مش «3 طبقة»،
  // و«11 طبقة» مش «11 طبقات». ونفس القاعدة على «سطر».
  const genitive = (n: number, one: string, two: string, few: string, many: string) =>
    n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`;
  const layersGenitive = genitive(totalLayers, 'طبقة واحدة', 'طبقتين', 'طبقات', 'طبقة');
  scope.push(excludedParts.length > 0
    ? `تقييم المخزون: ${excludedParts.join('، و')} (من أصل ${layersGenitive})`
    : `تقييم المخزون: لا طبقات مستبعدة (${layersPhrase} ${totalLayers === 2 ? 'مقيّمتان' : 'مقيّمة'})`);
  // tip30-١١: على الفلتر أول المدة مش «أسطر مستند» — هي تقييم عند بداية الفترة، فالورق مايقولش
  // «0 سطر مقيّم» (نص صادق شكلاً ومضلّل معنىً) ويقول اللي اتعمل فعلاً.
  const rebuiltBasis = !!input.basis?.rebuilt;
  scope.push(rebuiltBasis
    ? `بضاعة أول المدة: محسوبة عند بداية الفترة من مستندات أول المدة والطبقات اللي قبلها${input.openingStock.unknownLines > 0 ? ` (${input.openingStock.unknownLines} طبقة بتكلفة غير معروفة خارج القيمة)` : ''}`
    : (input.openingStock.unknownLines > 0
      ? `بضاعة أول المدة: ${genitive(Number(input.openingStock.unknownLines), 'سطر واحد', 'سطرين', 'سطور', 'سطر')} بتكلفة غير معروفة خارج القيمة (من أصل ${linesPhrase})`
      : `بضاعة أول المدة: لا سطور مستبعدة (${linesPhrase} ${Number(input.openingStock.lines) === 2 ? 'مقيّمان' : 'مقيّم'})`));
  const drift = input.stockDrift;
  if (drift) {
    const names = (drift.rows || []).slice(0, 8).map(r => r.name).filter(Boolean);
    scope.push(drift.products > 0
      ? `مطابقة الرصيد مع الطبقات: ${arabicCountPhrase(drift.products, { one: 'صنف واحد', two: 'صنفان', few: 'أصناف', many: 'صنف' })} رصيده لا يطابق مجموع كميات طبقاته، بفرق إجمالي ${formatMoney(drift.totalDifference)}${names.length ? ` — ${names.join('، ')}` : ''}`
      : 'مطابقة الرصيد مع الطبقات: كل صنف رصيده يطابق مجموع كميات طبقاته');
    // طبقة صنف اتمسح: الكمية على الرف والصنف مش موجود — تُسمّى على الورق، وإلا اختفت من المطابقة كلها.
    const orphanLayers = drift.orphanLayers || [];
    if (orphanLayers.length > 0) {
      scope.push(`مطابقة الرصيد مع الطبقات: ${orphanLayers.length} طبقة لصنف غير موجود في الأصناف، بكمية ${formatMoney(drift.orphanQuantity || 0)} — ${orphanLayers.slice(0, 8).map(o => o.productId).join('، ')}`);
    }
  }
  // tip30-٤: المعادلة الرباعية على الورق نفسه — أول المدة + المشتريات = آخر المخزون + تكلفة
  // المبيعات. الفرق يُطبع باسمه بدل ما يفضل مستوراً؛ الورق اللي بيسكت عن فرق بيوهم بالتوازن.
  const purchases = input.purchases || { value: 0, receipts: 0, unknownReceipts: 0, unknownNames: [] };
  const purchasesPhrase = arabicCountPhrase(purchases.receipts, { one: 'استلام واحد', two: 'استلامان', few: 'استلامات', many: 'استلام' });
  scope.push(purchases.unknownReceipts > 0
    ? `المشتريات: ${purchasesPhrase} بقيمة ${formatMoney(purchases.value)}، منها ${purchases.unknownReceipts} استلام بقيمة غير معروفة خارج المجموع${(purchases.unknownNames || []).length ? ` — ${purchases.unknownNames.join('، ')}` : ''}`
    : `المشتريات: ${purchasesPhrase} بقيمة ${formatMoney(purchases.value)} (كل استلامات البضاعة المسجّلة مقيّمة)`);
  const rebuilt = !!input.basis?.rebuilt;
  if (rebuilt) {
    // المحاسب لازم يعرف إن الرقم محسوب مش مقروء من لقطة محفوظة.
    scope.push('أساس أول المدة وآخر المخزون: محسوبين من طبقات المخزون المؤرخة — اللي كان على الرف فعلاً في أول الفترة وآخرها — مش من لقطة تقييم محفوظة');
  }
  const returnsToStock = input.returnsToStock || { value: 0, count: 0 };
  // tip30-mب-ج: مرتجع رجع للمخزون بتكلفة غير معروفة — يخرج من قيمة المعادلة ويُسمّى، مش صفراً
  if ((returnsToStock.unknownCount || 0) > 0) {
    scope.push(`مرتجعات رجعت للمخزون: ${returnsToStock.unknownCount === 1 ? 'مرتجع واحد' : `${returnsToStock.unknownCount} مرتجعات`} بتكلفة غير معروفة خارج قيمة المعادلة (مش محسوبة صفراً)`);
  }
  const openingInPeriod = purchases.openingDocsInPeriod || { value: 0, docs: 0, names: [] };
  const purchasesInflow = roundMoneySafe(Number(purchases.value) || 0) + roundMoneySafe(Number(openingInPeriod.value) || 0);
  const repReturnsToStock = input.repReturnsToStock || { value: 0, count: 0, unknownCount: 0 };
  const inventoryAdjustments = input.inventoryAdjustments || { value: 0, count: 0, unknownCount: 0 };
  // AGP-170 (مقاس المشرف ١١:٢٦): مرتجع المندوب **بيخرج** من المخزون (`AppContext.tsx:3955`
  // بينقّص الكمية بحركة `return_out`)، فمكانه في المعادلة الرباعية **بالسالب**. كان بيتجمع
  // بالموجب، فالفرق يطلع ٢× قيمة المرتجع والورق يقول «دخل المخزون».
  const repReturnsOutflow = roundMoneySafe(Number(repReturnsToStock.value) || 0);
  const adjustmentsInflow = roundMoneySafe(Number(inventoryAdjustments.value) || 0);
  const fourWayDifference = (Number(input.openingStock.value) || 0) + purchasesInflow
    + (Number(returnsToStock.value) || 0) - repReturnsOutflow + adjustmentsInflow
    - (Number(input.valuation.value) || 0) - (Number(input.costOfSales) || 0);
  // tip30-١٣ (حكم المالك، 11 ديسمبر): الجملة اللي بتقول «يساوي» لازم تكون محسوبة في اللحظة.
  // كانت بتتطبع على أي فترة مالهاش استلامات ومبيعات، حتى لو أول المدة ≠ آخر المخزون في نفس الصفحة.
  const noMovement = purchases.receipts === 0 && Math.abs(Number(input.costOfSales) || 0) < 0.005;
  const openingEqualsClosing = Math.abs((Number(input.openingStock.value) || 0) - (Number(input.valuation.value) || 0)) < 0.005;
  // ١١ ديسمبر (مراجعة المدقق): الجملة الختامية كانت تقول «المعادلة تقفل بصفر» والعدّادات جنبها
  // بتقول «٣ سطر بتكلفة غير معروفة». الأرقام المجهولة مستبعدة من الجمع، فالمجموع بيطابق رياضياً
  // وهو ناقص — والورق بيوهم بالتوازن. لو أي عدّاد مجهول أكبر من صفر، الجملة بتقول إنها مش مقفولة
  // وبتسمّي الجزء المجهول. الحالة النضيفة بتفضل بنفس جملتها بالحرف.
  const unknownParts: string[] = [];
  if (input.openingStock.unknownLines > 0) unknownParts.push(`${input.openingStock.unknownLines} سطر أول المدة`);
  if (input.valuation.unknownLayers > 0) unknownParts.push(`${input.valuation.unknownLayers} طبقة تقييم`);
  if (purchases.unknownReceipts > 0) unknownParts.push(`${purchases.unknownReceipts} استلام مشتريات`);
  if ((returnsToStock.unknownCount || 0) > 0) unknownParts.push(`${returnsToStock.unknownCount} مرتجع للمخزون`);
  if ((repReturnsToStock.unknownCount || 0) > 0) unknownParts.push(`${repReturnsToStock.unknownCount} مرتجع مندوب`);
  if ((inventoryAdjustments.unknownCount || 0) > 0) unknownParts.push(`${inventoryAdjustments.unknownCount} بند تسوية جرد`);
  if (saleLines.count > 0) unknownParts.push(`${saleLinesPhrase} مبيعات`);
  const unknownNote = unknownParts.length > 0
    ? ` — بس المعادلة مش مقفولة: فيها ${unknownParts.join('، ')} بتكلفة غير معروفة خارج الحساب`
    : '';
  if (noMovement && openingEqualsClosing && Math.abs(fourWayDifference) < 0.005) {
    scope.push(unknownParts.length === 0
      ? 'مفيش حركة في الفترة: مفيش استلامات ومفيش مبيعات، وأول المدة = آخر المخزون فالمعادلة تقفل بصفر'
      : `مفيش حركة في الفترة: مفيش استلامات ومفيش مبيعات، وأول المدة = آخر المخزون${unknownNote}`);
  } else if (noMovement && Math.abs(fourWayDifference) < 0.005) {
    // فترة بلا استلامات ولا مبيعات بس فيها وارد تاني (بضاعة أول مدة مسجّلة داخلها)
    const gap = roundMoneySafe((Number(input.valuation.value) || 0) - (Number(input.openingStock.value) || 0));
    scope.push(`مفيش استلامات ومفيش مبيعات في الفترة؛ الفرق بين أول المدة وآخر المخزون ${formatMoney(gap)} جاي من ${openingInPeriod.docs > 0 ? 'بضاعة أول مدة مسجّلة داخل الفترة' : 'سطر وارد في الفترة'}${unknownNote}`.replace(` ${getCurrentShopCurrency()} جاي`, ' جاي'));
  } else if (Math.abs(fourWayDifference) >= 0.005) {
    // tip30-٦ (حكم المالك): السطر يسمّي سبب واحد بس لما يكون فيه سطر على الورق بيحمله.
    // قايمة احتمالات بتقرا كأنها تشخيص وهي تخمين — أسوأ من الاعتراف بالجهل.
    const deletions = input.deletedReceipts || [];
    const fifo = Number(input.fifoCostOfSales);
    const recorded = Number(input.costOfSales) || 0;
    const fifoGap = Number.isFinite(fifo) ? roundMoneySafe(fifo - recorded) : null;
    // ترتيب البيان: السبب الحسابي لو مطابق، والحذف لو موجود — الاتنين حقائق مسجّلة،
    // ومفيش «مش معروف» طالما فيه حاجة مسمّاة.
    const parts: string[] = [];
    // M7: العجز سبب مسمّى بمقداره — كامل لو طابق الفرق، وجزء + باقي لو ما طابقش.
    const shortfall = input.stockShortfall;
    let shortfallRemainder: number | null = null;
    if (shortfall && Number(shortfall.quantity) > 0 && Number(shortfall.value) > 0) {
      const contribution = -roundMoneySafe(Number(shortfall.value) || 0);
      const names = (shortfall.names || []).filter(Boolean);
      const label = `بيع فوق المخزون: ${shortfall.quantity} وحدة${names.length ? ` (${names.join('، ')})` : ''} بتكلفة تقديرية ${formatMoney(Number(shortfall.value) || 0)} دخلت تكلفة المبيعات بلا بضاعة واردة تقابلها`;
      if (Math.abs(fourWayDifference - contribution) < 0.005) {
        parts.push(`سبب الفرق ${label} — وهو مقدار الفرق بالظبط`);
      } else {
        shortfallRemainder = roundMoneySafe(fourWayDifference - contribution);
        parts.push(`من الفرق جزء مفسَّر بـ${label}`);
      }
    }
    if (fifoGap !== null && Math.abs(fourWayDifference - fifoGap) < 0.005) {
      parts.push(`الفرق = تكلفة الدفعات ${formatMoney(fifo)} مقابل التكلفة المسجّلة ${formatMoney(recorded)}`);
    }
    if (deletions.length > 0) {
      parts.push(`${deletions.length === 1 ? 'استلام محذوف' : `${deletions.length} استلامات محذوفة`}: ${deletions.slice(0, 3).map(d => `${d.label} (${formatDate(d.date)}) ${d.details}`).join(' | ')}`);
    }
    if (purchases.unknownReceipts > 0) {
      parts.push(`${purchases.unknownReceipts} استلام بقيمة غير معروفة خارج المشتريات`);
    }
    // PC-067: الاتنين دول سبب مسمّى ومعاه رقمه — «مش معروف» ممنوع وفيه سجل بيحمله.
    if (repReturnsToStock.count > 0) {
      parts.push(`${repReturnsToStock.count === 1 ? 'مرتجع مندوب خرج من المخزون' : `${repReturnsToStock.count} مرتجعات مندوبين خرجت من المخزون`} بقيمة ${formatMoney(repReturnsOutflow)}`);
    }
    if (inventoryAdjustments.count > 0) {
      parts.push(`${inventoryAdjustments.count === 1 ? 'تسوية جرد' : `${inventoryAdjustments.count} تسويات جرد`} غيّرت المخزون بقيمة ${formatMoney(adjustmentsInflow)}`);
    }
    if (saleLines.count > 0) {
      parts.push(`${saleLinesPhrase} بتكلفة غير معروفة خارج التكلفة`);
    }
    // ١١ ديسمبر (كسر القارئ C): السطر كان بيقول «السبب مش معروف» والسبب مكتوب فوقه بسطر
    // (الفاتورة اللي مبلغها غير مقروء). الورقة اللي بتروح للمحاسب ما تقولش «مش عارف» وهي عارفة.
    if (unreadableSaleCount > 0) {
      parts.push(`${unreadableSalePhrase} بمبلغ غير مقروء خارج التكلفة${unreadableSaleNames.length ? ` — ${unreadableSaleNames.join('، ')}` : ''}`);
    }
    if (shortfallRemainder !== null) {
      parts.push(`والباقي ${formatMoney(shortfallRemainder)} لا يفسّره العجز وحده${parts.length === 1 ? ' وسببه مش معروف' : ''}`);
    }
    const cause = parts.length > 0 ? parts.join('؛ ') : 'السبب مش معروف';
    scope.push(`المعادلة الرباعية: أول المدة + المشتريات${returnsToStock.value ? ' + مرتجعات رجعت للمخزون' : ''}${repReturnsOutflow ? ' − مرتجعات مندوبين' : ''}${adjustmentsInflow ? ' + تسويات جرد' : ''} − آخر المخزون − تكلفة المبيعات = ${formatMoney(fourWayDifference)} — فرق قائم. ${cause}`);
  }
  // الرقم المطبوع هو **المعروف** فقط: مع ورقة مبلغها غير مقروء جزء من المبيعات خارج الجمع،
  // فرقم مجرّد بلا علامة بيقرا كأنه التكلفة كلها. العلامة بتخليه نص في الإكسل كمان — الرقم
  // الناقص ما يتحوّلش خلية رقمية تتجمع مع غيرها.
  const costOfSalesCell = unreadableSaleCount > 0
    ? `${formatMoney(input.costOfSales)} + غير معروف`
    : formatMoney(input.costOfSales);
  const rows: (string | number)[][] = [
    ['تكلفة المبيعات', costOfSalesCell],
    ...(input.expenses ? [['مصروفات الفترة (تخصم من صافي الربح)', formatMoney(input.expenses.total)] as (string | number)[]] : []),
    [rebuilt ? 'المشتريات (قيمة استلامات الفترة)' : 'المشتريات (قيمة استلامات البضاعة)', formatMoney(purchases.value)],
    ...(openingInPeriod.docs > 0 ? [['بضاعة أول مدة مسجّلة داخل الفترة (وارد الفترة)', formatMoney(openingInPeriod.value)] as (string | number)[]] : []),
    [rebuilt ? 'آخر المخزون (تقييم المخزون في آخر الفترة)' : 'تقييم المخزون (من الطبقات)', formatMoney(input.valuation.value)],
    [rebuilt ? 'أول المدة (تقييم المخزون في بداية الفترة)' : 'بضاعة أول المدة (رأس المال في المخزون)', formatMoney(input.openingStock.value)],
    ...(rebuilt ? [] : [['منها باسم مندوبين — دَين على المحل لهم قبل المدفوعات والمرتجعات', formatMoney(input.openingStock.heldByRepsValue)] as (string | number)[]]),
    ['عدد الطبقات', String(input.valuation.layers)],
    ...(rebuilt ? [] : [['عدد أسطر أول المدة', String(input.openingStock.lines)] as (string | number)[]])
  ];
  if (Math.abs(Number(returnsToStock.value) || 0) >= 0.005) {
    rows.push(['مرتجعات رجعت للمخزون (بقيمة تكلفتها)', formatMoney(returnsToStock.value)]);
  }
  if (Math.abs(repReturnsOutflow) >= 0.005) {
    rows.push(['مرتجعات مندوبين خرجت من المخزون (بقيمة تكلفتها)', formatMoney(repReturnsOutflow)]);
  }
  if (Math.abs(adjustmentsInflow) >= 0.005) {
    rows.push(['تسويات الجرد (وارد بقيمة تكلفتها)', formatMoney(adjustmentsInflow)]);
  }
  if (Math.abs(fourWayDifference) >= 0.005) {
    rows.push([`فرق المعادلة الرباعية (أول المدة + المشتريات${returnsToStock.value ? ' + مرتجعات رجعت للمخزون' : ''}${repReturnsOutflow ? ' − مرتجعات مندوبين' : ''}${adjustmentsInflow ? ' + تسويات جرد' : ''} − آخر المخزون − تكلفة المبيعات)`, formatMoney(fourWayDifference)]);
  }
  if (drift && drift.products > 0) {
    rows.push(['فرق الرصيد عن كميات الطبقات (رصيد − طبقات)', formatMoney(drift.totalDifference)]);
    rows.push(['عدد الأصناف التي رصيدها لا يطابق طبقاتها', String(drift.products)]);
  }
  if (drift && (drift.orphanLayers || []).length > 0) {
    rows.push(['كمية طبقات لأصناف غير موجودة', formatMoney(drift.orphanQuantity || 0)]);
    rows.push(['عدد طبقات الأصناف غير الموجودة', String((drift.orphanLayers || []).length)]);
  }
  return {
    title: 'ورقة تكلفة المبيعات وتقييم المخزون',
    scope,
    rows,
    headers: ['البند', 'القيمة'],
    csvName: 'cost-of-sales-and-valuation'
  };
}
