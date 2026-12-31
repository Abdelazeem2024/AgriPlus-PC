import { useWriteForm } from '../lib/useWriteForm';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useState } from 'react';
import { Plus, Search, Pencil, Trash2, AlertTriangle } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { getStockLayerDrift, getOpeningDocUnitsWithoutLayers, explainedShortfallByProduct as netExplainedShortfall } from '../lib/accounting';
import type { Product } from '../types';
import { includesArabic } from '../lib/utils';
import { appAlert } from '../lib/dialogs';
import NumberInput from '../components/NumberInput';
import { Pager, usePaged } from '../components/Pager';
import { useProfitUnlock } from '../components/ProfitGate';
import { readRate, readUnitRate, storeValue, ambiguousRateMessage, rateProblemMessage, negativeRateMessage, isAmountMissing } from '../lib/amounts';

const emptyForm = {
  name: '',
  activeIngredient: '',
  company: '',
  minStock: 0,
  // defaults kept for data model
  tradeName: '',
  concentration: '',
  unit: 'عبوة',
  purchasePrice: 0,
  salePrice: 0,
  category: 'insecticide' as const,
  notes: ''
};

export default function Products() {
  const submitWrite = useWriteForm();
  const { data, addProduct, updateProduct, deleteProduct, assignUnknownLayer } = useApp();
  const profitGate = useProfitUnlock();
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  useUnsavedWork(showForm);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState(emptyForm);
  // ٣٩: الأسعار بتوصل المتجر كنص كما كتبها المحل (الحارس في `addProduct`/`updateProduct`
  // بيقرا النص ده ويسمّي الغموض)، والحد الأدنى بيتحرس هنا.
  const [purchasePriceRaw, setPurchasePriceRaw] = useState<string | null>(null);
  const [salePriceRaw, setSalePriceRaw] = useState<string | null>(null);
  const [minStockRaw, setMinStockRaw] = useState<string | null>(null);
  const [assignChoice, setAssignChoice] = useState<Record<string, { productId: string; cost: string; zero: boolean }>>({});

  // tip25 (بند E): رصيد الصنف مقابل مجموع كميات طبقاته — الفرق يُسمّى هنا على الصنف نفسه،
  // مش رقم إجمالي في تقرير تاني ما بيقراهوش اللي بيبيع.
  // قرار المالك (١١/١٢): النقص المسجَّل على سطور الفواتير (بيع أكتر من المخزون) **يفسّر** فرق
  // الطبقات — الرصيد السالب مقصود، وما ينفعش يطلع انحرافاً.
  // M2: العجز المفسَّر = عجز الفواتير ناقص ما رجع منه بمرتجعات سارية — لا جمعهما.
  const explainedShortfallByProduct = netExplainedShortfall(data.invoices || [], data.returns || []);
  const stockDrift = getStockLayerDrift(data.products || [], data.inventoryLayers || [], {
    docUnitsByProduct: getOpeningDocUnitsWithoutLayers(data.openingInventoryDocs || [], data.inventoryLayers || [], data.products || []),
    explainedShortfallByProduct
  });
  const driftByProduct = new Map(stockDrift.rows.map(r => [r.productId, r]));

  const filtered = data.products.filter(p =>
    includesArabic(p.name, search) || includesArabic(p.activeIngredient, search) || includesArabic(p.company, search)
  );
  const paged = usePaged(filtered, search);

  const openAdd = () => {
    setEditing(null);
    setForm(emptyForm);
    setPurchasePriceRaw(null);
    setSalePriceRaw(null);
    setMinStockRaw(null);
    setShowForm(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      name: p.name,
      activeIngredient: p.activeIngredient,
      company: p.company,
      minStock: p.minStock,
      tradeName: p.tradeName,
      concentration: p.concentration,
      unit: p.unit,
      purchasePrice: p.purchasePrice,
      salePrice: p.salePrice,
      category: p.category as typeof emptyForm.category,
      notes: p.notes
    });
    // سعر مجهول (NULL من قاعدة قديمة أو استيراد) مالهوش نص يُعاد: الخانة بتفضل فاضية، والحفظ
    // بيسيبه مجهول بدل ما يكتب صفر. (قبل كده `String(null)` = «null» فالحارس كان بيرفض بحكاية
    // عن نص «null»، أو الصفر كان بيتحفظ لو الخانة اتمسّت.)
    setPurchasePriceRaw(p.purchasePrice == null ? '' : null);
    setSalePriceRaw(p.salePrice == null ? '' : null);
    setMinStockRaw(null);
    setShowForm(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    return submitWrite('handleSubmit', async (write) => {
    if (!form.name.trim()) {
      appAlert('أدخل اسم الصنف');
      return;
    }
    // النص الغامض في الحد الأدنى بيوقف قبل أي استخدام — «1.500» مش رقم مخزون.
    const minRead = readRate(minStockRaw ?? String(form.minStock));
    if (minRead.ambiguous) {
      appAlert(ambiguousRateMessage(minRead.raw, minRead.ambiguous, 'الحد الأدنى من المخزون'));
      return;
    }
    if (!minRead.ok) {
      appAlert(rateProblemMessage(minRead, 'الحد الأدنى من المخزون'));
      return;
    }
    // قرار (١١ ديسمبر): السالب في الحد الأدنى **يترفض بصوت**، مش يتقصّ بصمت.
    // قبل كده `Math.max(0, …)` كانت بتخلّي الشاشة تعرض «-5» والمخزَّن 0.0 — رقمين مختلفين
    // بلا كلمة، وده نفس عيب اليوم كله بشكل أنضف. القاعدة حقيقية (حد أدنى مخزون مابيكونش
    // سالب)، بس بتتقال مش بتتنفّذ في السكوت.
    // ٤١: الحارس بيقرا **اللي هيتحفظ** (`minStored`)، مش نصاً خاماً جنبه. قبل كده كان الرفض
    // شغال لأن `minStockRaw` موصول بالسكوت — لو التوصيل ده اتشال في تعديل جاي، الرفض يموت في
    // نفس اللحظة ويرجع يخزّن صفراً بصامت، والتيست يفضل أخضر. دلوقتي القيمة اللي بتتحفظ هي اللي
    // بتتحرس، والخانة بتعرض نفس الرقم (مفيش قصّ عند الخروج من الخانة — شوف ٤٠).
    // القارئ بيرجّع `number | null` (عقد `bec4b93b`): الفاشل ما بيبقاش صفر، فبنفصل الحالة صريح.
    if (minRead.value === null) {
      appAlert(rateProblemMessage(minRead, 'الحد الأدنى من المخزون'));
      return;
    }
    const minStored = minRead.value;
    if (minStored < 0) {
      appAlert(negativeRateMessage('الحد الأدنى من المخزون', minRead.raw));
      return;
    }
    // مراجعة صاحب المحل (١١ ديسمبر): النص الخام كان بيكسب القراية السليمة هنا، فـ«1,5» كانت
    // توصل المتجر نصاً وتتكتب ١٥ بدل ١٫٥. القاعدة بقت `storeValue`: القراية الناجحة بتروح رقم،
    // والخام بيروح بس للغامض/غير المقروء (الحارس يسمّي السبب) وللفراغ (حكمه في المتجر).
    const purchaseRead = readUnitRate(purchasePriceRaw ?? String(form.purchasePrice));
    const saleRead = readUnitRate(salePriceRaw ?? String(form.salePrice));
    const purchaseStored = storeValue(purchaseRead, purchasePriceRaw, form.purchasePrice);
    const saleStored = storeValue(saleRead, salePriceRaw, form.salePrice);
    // ٤١: سعر سالب على صنف = سعر سالب في بند فاتورة البيع الجديدة (الافتراضي) = مجموع سالب.
    // الرفض على **اللي هيتحفظ**: رقم سالب يترفض بالاسم، ونص غير مقروء سايبه لبوابة الخانات
    // (الخانة نفسها بتسجّل السبب وبتمنع الحفظ).
    for (const [label, stored, raw] of [
      ['آخر سعر شراء', purchaseStored, purchaseRead.raw],
      ['سعر البيع الافتراضي', saleStored, saleRead.raw],
    ] as const) {
      if (typeof stored === 'number' && stored < 0) {
        appAlert(negativeRateMessage(label, raw));
        return;
      }
    }
    const sanitized = {
      ...form,
      purchasePrice: purchaseStored as any,
      salePrice: saleStored as any,
      // ٥ (مراجعة صاحب المحل): النص المخزَّن بيتقرا بقارئه — `Number('5')` شغال لكن
      // `Number` على نص غير مقروء بيرجّع 0، يعني «صفر معلوم» من نص مجهول. الغامض اترفض فوق.
      minStock: minStored
    };
    // المجهول يفضل مجهول: صنف سعره غايب (NULL) واتفتح للتعديل وما حدش كتب سعراً ⇒ الحقل ما بيتلمسش.
    // من غير ده، تعديل الاسم على صنف سعره مجهول كان بيبعت صفراً (أو نص «null») ويستبدل المجهول
    // برقم — وهو نفس اللي قاعدة المالك بتمنعه: الكتابة عمرها ما تستبدل مجهولاً بصفر.
    const updatesPayload: any = { ...sanitized };
    if (editing && purchasePriceRaw === '' && isAmountMissing((editing as any).purchasePrice)) delete updatesPayload.purchasePrice;
    if (editing && salePriceRaw === '' && isAmountMissing((editing as any).salePrice)) delete updatesPayload.salePrice;
    // AG-P1-13: الرفض يُبقي النموذج مفتوحاً بما فيه
    const ok = editing ? await write(() => updateProduct(editing.id, updatesPayload)) : await write(() => addProduct(updatesPayload));
    if (!ok) return;
    setShowForm(false);
  });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">الأصناف والمخزون</h2>
          {profitGate.bar}
          <p className="text-sm text-slate-500">{data.products.length} صنف</p>
        </div>
        <button onClick={openAdd} className="flex items-center gap-2 bg-accent-bg text-white px-4 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
          <Plus className="w-4 h-4" /> إضافة صنف
        </button>
      </div>

      {(() => {
        // متوسط ٢٨ (R4) + منخفض ٤٧ (R5): نصّان حسب المصدر وطريق إصلاح
        // واحد — (أ) صنف معروف وتكلفة مجهولة من مستند، (ب) طبقة مرمّمة
        // بلا صنف قابل للاستنتاج. لا يُطلب تعديل مستند بلا سطر أصلي.
        const productIds = new Set(data.products.map(p => String(p.id)));
        const assignable = (data.inventoryLayers || []).filter(l =>
          Number(l.quantity) > 0 && ((l as any).costUnknown === true || !productIds.has(String(l.productId || ''))));
        if (assignable.length === 0) return null;
        const noProduct = assignable.filter(l => !productIds.has(String(l.productId || '')));
        const knownProduct = assignable.filter(l => productIds.has(String(l.productId || '')));
        const totalQty = assignable.reduce((s, l) => s + (Number(l.quantity) || 0), 0);
        return (
          <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-2xl p-4" data-unknown-layers="1">
            <p className="text-amber-800 dark:text-amber-200 font-bold">
              {assignable.length} طبقة مخزون بلا قيمة معروفة — {totalQty} وحدة مستبعدة من قيمة المخزون ولم تُقيَّم صفراً
            </p>
            {knownProduct.length > 0 && (
              <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
                {knownProduct.length} طبقة صنفها معروف وتكلفتها غير معروفة من مستندها — أدخل تكلفتها هنا لتُقيَّم، بلا تغيير في رصيد الصنف.
              </p>
            )}
            {noProduct.length > 0 && (
              <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
                {noProduct.length} طبقة مرمّمة بلا صنف قابل للاستنتاج بدليل وحيد — اختر صنفها وأدخل تكلفتها، فتدخل الكمية رصيد الصنف وقيمتها تقييم المخزون.
              </p>
            )}
            {!profitGate.unlocked ? (
              <p className="text-amber-700 dark:text-amber-400 text-xs mt-2">الإسناد مقفول — افتح بكلمة مرور الأرباح أولًا.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {assignable.slice(0, 50).map(l => {
                  const known = productIds.has(String(l.productId || ''));
                  const choice = assignChoice[String(l.id)] || {
                    productId: known ? String(l.productId) : '',
                    cost: Number(l.unitCost) > 0 ? String(l.unitCost) : '',
                    zero: false
                  };
                  const setChoice = (patch: Partial<typeof choice>) =>
                    setAssignChoice(prev => ({ ...prev, [String(l.id)]: { ...choice, ...patch } }));
                  return (
                    <div key={String(l.id)} className="flex flex-wrap items-center gap-2 text-sm" data-assign-layer={String(l.id)}>
                      <span className="font-medium">
                        {known ? (data.products.find(p => String(p.id) === String(l.productId))?.name || l.productId) : 'بلا صنف'}
                        {' — '}{l.quantity} وحدة{l.date ? ` — ${l.date}` : ''}{l.receiptId ? ` — مستند ${l.receiptId}` : ''}
                      </span>
                      {!known && (
                        <select value={choice.productId} onChange={e => setChoice({ productId: e.target.value })}
                          className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-transparent text-sm">
                          <option value="">اختر الصنف</option>
                          {data.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      )}
                      <input value={choice.cost} onChange={e => setChoice({ cost: e.target.value })}
                        inputMode="decimal" placeholder="تكلفة الوحدة"
                        className="w-32 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-transparent text-sm tabular-nums" />
                      <label className="flex items-center gap-1 text-xs">
                        <input type="checkbox" checked={choice.zero} onChange={e => setChoice({ zero: e.target.checked })} />
                        هدية بلا تكلفة
                      </label>
                      <button type="button"
                        onClick={() => submitWrite('assignUnknownLayer:' + String(l.id), async write =>
                          write(() => assignUnknownLayer(String(l.id), choice.productId, choice.zero ? 0 : Number(choice.cost), choice.zero)))}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-sm font-bold">
                        اربط بالصنف
                      </button>
                    </div>
                  );
                })}
                {assignable.length > 50 && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">تظهر أول 50 طبقة — أسندها لتظهر الباقية.</p>
                )}
              </div>
            )}
          </div>
        );
      })()}
      {(() => {
        const orphanLayers = stockDrift.orphanLayers || [];
        if (stockDrift.products === 0 && orphanLayers.length === 0) return null;
        // tip25: لما الطبقات اليتيمة تكون هي الحالة الوحيدة، العنوان كان بيقول «0 صنف — فرق إجمالي
        // 0.00» والجسم تحته بيسمّي 3 وحدات. العنوان لازم يقول الحقيقة اللي في الورقة، مش صفراً.
        const orphanOnly = stockDrift.products === 0;
        return (
          <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-2xl p-4" data-integrity-finding="stock-vs-layers">
            {!orphanOnly && (
              <p className="text-amber-800 dark:text-amber-200 font-bold">
                {stockDrift.products} صنف رصيده لا يطابق مجموع كميات طبقاته — فرق إجمالي {stockDrift.totalDifference.toFixed(2)}
              </p>
            )}
            {orphanLayers.length > 0 && (
              <p
                className={orphanOnly ? 'text-amber-800 dark:text-amber-200 font-bold' : 'text-amber-700 dark:text-amber-400 text-xs mt-1'}
                data-orphan-layers="1"
              >
                {orphanLayers.length} طبقة لصنف غير موجود في قائمة الأصناف، بكمية {stockDrift.orphanQuantity.toFixed(2)} — {orphanLayers.slice(0, 8).map(o => o.productId).join('، ')}
              </p>
            )}
            <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
              {orphanOnly
                ? 'النطاق: طبقات مخزون معرّف صنفها مش موجود في قائمة الأصناف — بضاعة مسجّلة في المخزون بلا صنف يقرأها، وكميتها مش داخلة رصيد أي صنف في الجدول. مفيش صنف عليه فرق رصيد في الجدول.'
                : 'النطاق: رصيد الصنف المعروض في الجدول مقابل مجموع كميات طبقات المخزون المسجّلة له. الأصناف المعلَّمة تحت هي وحدها اللي عليها فرق؛ الباقي مطابق.'}
            </p>
          </div>
        );
      })()}

      <div className="relative max-w-md">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث باسم الصنف أو المادة أو الشركة..."
          autoComplete="off"
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 outline-none focus:ring-2 focus:ring-secondary text-sm" />
      </div>

      <div className="bg-surface rounded-2xl shadow-soft border border-slate-100 dark:border-slate-700 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="text-right p-4 font-medium">اسم الصنف</th>
              <th className="text-right p-4 font-medium">المادة الفعالة</th>
              <th className="text-right p-4 font-medium">الشركة</th>
              <th className="text-right p-4 font-medium">سعر البيع</th>
              <th className="text-right p-4 font-medium">المخزون</th>
              <th className="text-right p-4 font-medium">الحد الأدنى</th>
              <th className="text-right p-4 font-medium">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center text-slate-400">لا توجد أصناف</td></tr>
            ) : paged.pageRows.map(p => (
              <tr key={p.id} className="border-t border-slate-100 dark:border-slate-700">
                <td className="p-4 font-medium">{p.name}</td>
                <td className="p-4">{p.activeIngredient || '—'}</td>
                <td className="p-4">{p.company || '—'}</td>
                <td className="p-4 text-xs text-slate-500">
                  {/* AG-P2-M4: شاشة الموظف لا تعرض تكلفة الشراء — السعر البيع وحده. */}
                  {/* ١١ ديسمبر (مراجعة المدقق): تحويل السعر المخزَّن نص («1,250») بـ`Number`
                      كان بيطلع NaN في القايمة. القارئ بيقراه، وغير المقروء بيتسمّى بنصه. */}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {(() => {
                      // الغايب مش صفر: سعر بيع NULL كان بيتعرض «0» لأن قارئ الفراغ بيرجّع صفراً
                      // بقيمة معلومة. المحل بيقرا «السعر صفر» على صنف سعره مجهول — وده رقم بيكذب.
                      if (isAmountMissing(p.salePrice)) return 'غير معروف';
                      const r = readUnitRate(p.salePrice);
                      return r.ok ? r.value : `«${r.raw}» غير مقروء`;
                    })()}
                  </span>
                </td>
                <td className="p-4">
                  <div className="flex items-center gap-1">
                    {p.currentStock <= p.minStock && <AlertTriangle className="w-4 h-4 text-amber-500" />}
                    <span className={p.currentStock <= p.minStock ? 'text-danger font-bold' : ''}>{p.currentStock}</span>
                    {/* قرار المالك (١١/١٢): البيع الزيادة مسموح والمخزون ينزل للسالب — والسالب يبان. */}
                    {p.currentStock < 0 && (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200 font-bold"
                        data-negative-stock="1"
                      >
                        رصيد سالب — محتاج جرد
                      </span>
                    )}
                    {driftByProduct.get(p.id) && (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                        data-stock-drift="1"
                        title={`كميات الطبقات ${driftByProduct.get(p.id)!.layerQuantity} — الفرق ${driftByProduct.get(p.id)!.difference}`}
                      >
                        طبقاته {driftByProduct.get(p.id)!.layerQuantity}
                      </span>
                    )}
                  </div>
                </td>
                <td className="p-4">{p.minStock}</td>
                <td className="p-4">
                  <div className="flex gap-2">
                    <button onClick={() => openEdit(p)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"><Pencil className="w-4 h-4 text-slate-500" /></button>
                    <button onClick={() => submitWrite('deleteProduct:' + p.id, async write => write(() => deleteProduct(p.id)))} className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30"><Trash2 className="w-4 h-4 text-danger" /></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Pager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />

      {showForm && (
        <div className="fixed inset-0 bg-black/40 z-40 flex items-center justify-center p-4" onClick={() => setShowForm(false)}>
          <form onClick={e => e.stopPropagation()} onSubmit={handleSubmit} className="bg-surface rounded-2xl p-6 w-full max-w-md shadow-xl space-y-4">
            <h3 className="text-lg font-bold">{editing ? 'تعديل صنف' : 'إضافة صنف جديد'}</h3>
            <input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
              placeholder="اسم الصنف" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <input value={form.activeIngredient} onChange={e => setForm({ ...form, activeIngredient: e.target.value })}
              placeholder="المادة الفعالة" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <input value={form.company} onChange={e => setForm({ ...form, company: e.target.value })}
              placeholder="اسم الشركة" className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-500 block mb-1">آخر سعر شراء</label>
                {!profitGate.unlocked ? <div className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 text-sm text-slate-500" data-purchase-locked="1">مقفول — افتح بكلمة مرور الأرباح</div> :
                <NumberInput decimals={4} min={0} value={readUnitRate(form.purchasePrice).value || 0}
                  initialText={typeof form.purchasePrice === 'string' ? form.purchasePrice : undefined}
                  onChange={v => setForm({ ...form, purchasePrice: v })}
                  onRawText={setPurchasePriceRaw}
                  fieldLabel="آخر سعر شراء" placeholder="0"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary tabular-nums" />}
              </div>
              <div>
                <label className="text-xs text-slate-500 block mb-1">سعر البيع الافتراضي</label>
                <NumberInput decimals={4} min={0} value={readUnitRate(form.salePrice).value || 0}
                  initialText={typeof form.salePrice === 'string' ? form.salePrice : undefined}
                  onChange={v => setForm({ ...form, salePrice: v })}
                  onRawText={setSalePriceRaw}
                  fieldLabel="سعر البيع الافتراضي" placeholder="0"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary tabular-nums" />
              </div>
            </div>
            <NumberInput decimals={4} min={0} value={readUnitRate(form.minStock).value || 0}
              initialText={typeof form.minStock === 'string' ? form.minStock : undefined}
              onChange={v => setForm({ ...form, minStock: v })}
              onRawText={setMinStockRaw}
              fieldLabel="الحد الأدنى من المخزون" placeholder="الحد الأدنى من المخزون"
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary tabular-nums" />
            <div className="flex gap-3 pt-2">
              <button type="submit" className="flex-1 bg-accent-bg text-white py-2.5 rounded-xl font-medium">حفظ</button>
              <button type="button" onClick={() => setShowForm(false)} className="flex-1 bg-slate-100 dark:bg-slate-700 py-2.5 rounded-xl">إلغاء</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
