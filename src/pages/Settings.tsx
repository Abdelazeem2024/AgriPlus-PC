import { useWriteForm } from '../lib/useWriteForm';
import { useUnsavedWork } from '../lib/useUnsavedWork';
import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { describeActivationFailure, describeActivationSuccess, type ActivationFeedback } from '../lib/activationFeedback';
import { useApp } from '../store/AppContext';
import { getStorageMode } from '../db/storage';
import { formatRemainingDaysAr } from '../lib/utils';
import { Upload, Save, Key, Image as ImageIcon, X } from 'lucide-react';
import { logoStatus, LOGO_UNREADABLE_HINT } from '../lib/logoImage';
import { appAlert } from '../lib/dialogs';
import { INVOICE_SELECTABLE_SIZES } from '../lib/invoicePrint';
import AIVoiceSettings from '../components/AIVoiceSettings';
import BackupRestoreSection from '../components/BackupRestoreSection';
import { getDesktopUpdates } from '../lib/desktopUpdates';
import { deviceIdMessage } from '../lib/licenseUi';

/**
 * وصلة قياس للتطوير والاختبار بس (نفس نمط `CustomerReturns`): تفتح شاشة التفعيل بخانة الكود
 * مليانة، عشان مسار «تفعيل» (بوابة فلوس) يتقاس بالسحب على الشاشة مش بقراءة الكود.
 * مقفولة على وضع الإنتاج — `vite build` بيحوّل الشرط لـfalse فالحقل بيتشال من نسخة البيع.
 */
export interface SettingsTestSeam {
  licenseCode?: string;
}

export default function Settings(props: { testSeam?: SettingsTestSeam } = {}) {
  const testSeam = process.env.NODE_ENV === 'production' ? undefined : props.testSeam;
  const submitWrite = useWriteForm();
  const { data, updateSettings, clearAllData, activateLicenseSecure, trialDaysLeft, licenseValid } = useApp();
  const [form, setForm] = useState(data.settings);
  const [machineId, setMachineId] = useState('');
  const [licenseCode, setLicenseCode] = useState(testSeam?.licenseCode || '');
  const [wipePassword, setWipePassword] = useState('');
  const [msg, setMsg] = useState('');
  // ١٢ ديسمبر (مراجعة 1.7.33): حكم التفعيل المسمّى + تأكيد نسخ معرّف الجهاز
  const [activationFeedback, setActivationFeedback] = useState<ActivationFeedback | null>(null);
  const [machineIdCopied, setMachineIdCopied] = useState(false);
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [autoUpdateAvailable, setAutoUpdateAvailable] = useState(false);
  useEffect(() => {
    const api = getDesktopUpdates();
    if (!api) return;
    let active = true;
    void api.state().then((v) => {
      if (!active) return;
      setAutoUpdate(v.autoUpdate !== false);
      setAutoUpdateAvailable(v.phase !== 'disabled');
    }).catch(() => {});
    const off = api.onState((v) => {
      if (!active) return;
      if (typeof v.autoUpdate === 'boolean') setAutoUpdate(v.autoUpdate);
      setAutoUpdateAvailable(v.phase !== 'disabled');
    });
    return () => { active = false; off(); };
  }, []);
  const [machineMessageCopied, setMachineMessageCopied] = useState(false);
  const [clipboardFeedback, setClipboardFeedback] = useState('');

  const copyLicenseText = async (text: string, kind: 'id' | 'message') => {
    const value = String(text || '').trim();
    if (!value) {
      setClipboardFeedback('معرّف الجهاز لسه بيتحمّل — استنى لحظة وحاول تاني.');
      return;
    }
    let copied = false;
    try {
      const res = await window.electronAPI?.writeClipboardText?.(value);
      copied = res?.ok === true;
    } catch { copied = false; }
    if (!copied) {
      try {
        await navigator.clipboard.writeText(value);
        copied = true;
      } catch { copied = false; }
    }
    if (!copied) {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', 'true');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      area.remove();
    }
    if (kind === 'id') setMachineIdCopied(copied);
    else setMachineMessageCopied(copied);
    setClipboardFeedback(copied
      ? (kind === 'id' ? '✔ اتنسخ معرّف الجهاز.' : '✔ الرسالة جاهزة واتنسخت — الصقها وابعتها للبائع.')
      : 'تعذّر النسخ التلقائي — حدّد معرّف الجهاز وانسخه يدويًا.');
    window.setTimeout(() => {
      setMachineIdCopied(false);
      setMachineMessageCopied(false);
      setClipboardFeedback('');
    }, 3000);
  };
  // ١٢ ديسمبر (مراجعة 1.7.33): «الترخيص» بقى بند في القائمة الجانبية — التمرير للمرساة هنا.
  const location = useLocation();
  useUnsavedWork(Boolean(JSON.stringify(form) !== JSON.stringify(data.settings) || licenseCode || wipePassword));
  useEffect(() => {
    if (location.hash === '#license') {
      const el = document.getElementById('license-card');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [location.hash]);

  // حكم المالك (18:16): «لا يستطيع أن يأخذ أي شيء، ولكن تظل صفحة الإعدادات تعمل حتى يستطيع
  // التفعيل». نفس شرط شاشة القفل في App.tsx بالحرف: expired، أو needs_reactivation بعد المهلة،
  // أو تجربة خلصت. `tampered` مش قفل (حكم 21:00: محل مدفوع ما يخسرش فواتيره).
  const licenseState = data.license?.state;
  const licenseLocked = licenseState === 'expired'
    || (licenseState === 'needs_reactivation' && data.license?.canWrite === false)
    || (!licenseValid && trialDaysLeft <= 0);

  useEffect(() => {
    setForm(data.settings);
  }, [data.settings]);

  useEffect(() => {
    if (window.electronAPI) {
      window.electronAPI.getMachineId().then(setMachineId);
    } else {
      setMachineId('WEB-DEMO-' + Math.random().toString(36).slice(2, 10).toUpperCase());
    }
  }, []);

  const handleSave = () => submitWrite('handleSave', async (write) => {
    await write(() => updateSettings({ name: form.name, phone: form.phone, address: form.address, currency: form.currency, logo: form.logo, invoicePaperSize: form.invoicePaperSize || 'A4' }));
    setMsg('تم حفظ الإعدادات');
    setTimeout(() => setMsg(''), 2000);
  });

  const MAX_LOGO_DIMENSION = 300; // px — يكفي للطباعة بجودة عالية دون تضخيم حجم الملف

  const handleLogoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      appAlert('اختر ملف صورة صالح (PNG أو JPG)');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      appAlert('حجم الصورة كبير جداً. اختر شعاراً أصغر من 3 ميجابايت');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new window.Image();
      img.onload = () => {
        // تصغير الشعار إلى مقاس مناسب للطباعة مع الحفاظ على النسبة
        const scale = Math.min(1, MAX_LOGO_DIMENSION / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/png', 0.92);
        setForm(f => ({ ...f, logo: dataUrl }));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  };

  const removeLogo = () => setForm(f => ({ ...f, logo: '' }));

  const logoStatusValue = logoStatus(form.logo);
  const logoOk = logoStatusValue === 'ok';
  const logoUnreadable = logoStatusValue === 'unreadable';

  const handleActivate = () => submitWrite('handleActivate', async (write) => {
    if (!licenseCode.trim()) {
      setActivationFeedback(describeActivationFailure({ message: '' }));
      return;
    }
    const result = await write(() => activateLicenseSecure(licenseCode, machineId));
    if (result.ok) {
      // ١٢ ديسمبر (مراجعة 1.7.33): النجاح كان ساكت والرسالة بتضيع. بقى في تأكيد صريح جوه الشاشة.
      setActivationFeedback(describeActivationSuccess({ message: result.message }));
      setMsg('✔ تم التفعيل — الكود مثبَّت على الجهاز ده');
      setLicenseCode('');
    } else {
      // سبب مسمّى بدل «صيغة غير صحيحة» لكل حاجة، ومفيش بوب-أب: الرسالة جوه الشاشة جنب الخانة.
      setActivationFeedback(describeActivationFailure({ message: result.message, state: result.state }));
    }
  });

  return (
    <div className="space-y-8 max-w-2xl">
      <div>
        <h2 className="text-2xl font-bold">الإعدادات</h2>
        <p className="text-sm text-slate-500">بيانات الشركة والنسخ الاحتياطي والترخيص</p>
        <p className="text-xs mt-1 text-slate-400">
          محرك التخزين: {getStorageMode() === 'sqlite' ? 'SQLite (قاعدة بيانات احترافية)' : 'localStorage (وضع المتصفح)'}
        </p>
      </div>

      {msg && <div className="bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300 px-4 py-2 rounded-xl text-sm">{msg}</div>}

      {/* البرنامج مقفول: الصفحة بتفضل تفتح وتشتغل — للتفعيل بس. كل قسم بيطلّع بيانات أو بيغيّرها
          بيتخفى تمامًا (مش بس يتعطّل): بيانات الشركة، النسخ الاحتياطي والاستعادة، المساعد الصوتي،
          حذف البيانات. اللي بيفضل هو كارت الترخيص: كود التفعيل + الحالة + معرّف الجهاز. */}
      {licenseLocked && (
        <>
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-700 rounded-2xl p-6 space-y-2">
          <h3 className="font-bold text-amber-800 dark:text-amber-300">الاستخدام مقفول — التفعيل من الصفحة دي</h3>
          <p className="text-sm text-amber-800 dark:text-amber-200">
            التصدير والنسخة الاحتياطية شغالين. انسخ «معرّف الجهاز» من كارت الترخيص وابعته للبائع.
          </p>
        </div>
        {/* A2/A11: بيانات العميل مش مقفولة — تصدير النسخة الكاملة وJSON شغالان وقت القفل،
            والاستعادة/الاستيراد (كتابة) مخفيان لحد التفعيل. */}
        <div id="backup-settings">
          <BackupRestoreSection exportOnly />
        </div>
        </>
      )}

      {!licenseLocked && (<>
      {/* Company */}
      <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 space-y-4">
        <h3 className="font-bold">بيانات الشركة</h3>
        <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="اسم الشركة (يظهر في التقارير)"
          className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
        <input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="رقم الهاتف (يظهر في التقارير)"
          className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />
        <input value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} placeholder="العنوان"
          className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary" />

        {/* مقاس ورقة الفاتورة (بند 14): اللي المالك بيختاره هنا هو اللي بيتطبع بيه.
            الافتراضي A4، والمقاسات اللي لسه ما اتقاستش على ورق حقيقي مش معروضة. */}
        <div>
          <label className="text-xs text-slate-500 block mb-2">مقاس ورقة طباعة الفاتورة</label>
          <select
            value={form.invoicePaperSize || 'A4'}
            onChange={e => setForm({ ...form, invoicePaperSize: e.target.value as typeof form.invoicePaperSize })}
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary"
          >
            {INVOICE_SELECTABLE_SIZES.map(s => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
          <p className="text-xs text-slate-400 mt-1">
            الفاتورة بتطلع بالمقاس ده، وطابعة ويندوز هي اللي بتختار الطابعة وقت الطباعة.
          </p>
        </div>

        <div>
          <label className="text-xs text-slate-500 block mb-2">شعار الشركة (يظهر في رأس كل تقرير وكشف حساب مُصدَّر)</label>
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-xl bg-slate-50 dark:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center overflow-hidden shrink-0">
              {logoOk
                ? <img src={form.logo} alt="شعار الشركة" className="w-full h-full object-contain" />
                : <ImageIcon className="w-6 h-6 text-slate-300" />}
            </div>
            <label className="flex items-center gap-2 bg-slate-100 dark:bg-slate-700 px-4 py-2.5 rounded-xl text-sm cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-600">
              <Upload className="w-4 h-4" /> {form.logo ? 'تغيير الشعار' : 'رفع شعار'}
              <input type="file" accept="image/*" onChange={handleLogoSelect} className="hidden" />
            </label>
            {(form.logo || logoUnreadable) && (
              <button type="button" onClick={removeLogo} className="flex items-center gap-1 text-red-500 text-sm hover:text-red-600">
                <X className="w-4 h-4" /> إزالة
              </button>
            )}
          </div>
          {/* tip30-شعار-ب: خانة الشعار بتعرض صورة أو مفيش. قيمة مش صورة (نص أو base64 بايظ
              جاي من استيراد نسخة احتياطية) ما تتعرضش كصورة مكسورة، وبنقول للمالك يعمل إيه. */}
          {logoUnreadable && (
            <p className="text-xs text-red-600 dark:text-red-400 mt-2">{LOGO_UNREADABLE_HINT}</p>
          )}
        </div>

        <button onClick={handleSave} className="flex items-center gap-2 bg-accent-bg text-white px-5 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
          <Save className="w-4 h-4" /> حفظ الإعدادات
        </button>
      </div>

      {/* النسخ الاحتياطي الكامل + الاستعادة الذرية + الجدولة التلقائية */}
      {/* ٤٢(ج): معرّف للقسم — لافتة ما بعد الاستعادة بتنزل عليه بالزرار */}
      <div className="bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 flex items-center justify-between">
        <span className="font-bold">التحديث التلقائي</span>
        <button type="button" role="switch" aria-checked={autoUpdate} aria-label="التحديث التلقائي"
          disabled={!autoUpdateAvailable}
          onClick={() => { const next = !autoUpdate; setAutoUpdate(next); void getDesktopUpdates()?.setAutoUpdate(next).then((v) => { if (v && typeof v.autoUpdate === 'boolean') setAutoUpdate(v.autoUpdate); }).catch(() => setAutoUpdate(!next)); }}
          className={`w-12 h-7 rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${autoUpdate ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
          <span className={`block w-5 h-5 bg-white rounded-full transition-transform ${autoUpdate ? '-translate-x-6' : '-translate-x-1'}`} />
        </button>
      </div>

      <div id="backup-settings">
        <BackupRestoreSection />
      </div>

      {/* الإدخال الصوتي للمساعد الذكي */}
      <AIVoiceSettings />

      </>)}

      {/* كارت الترخيص بيفضل ظاهر في الحالتين — هو المخرج الوحيد من القفل */}
      {/* License */}
      {(() => {
        const isPaidActive = !!(data.license?.activated && licenseValid);
        const isTemporaryActive = !!(isPaidActive && data.license?.type === 'temporary');
        const isFullLicenseActive = !!(isPaidActive && data.license?.type !== 'temporary');
        const isTimedExpired = !!(data.license?.activated && !licenseValid);
        return (
          <div id="license-card" data-license-card="1" className="scroll-mt-6 bg-surface rounded-2xl p-6 shadow-soft border border-slate-100 dark:border-slate-700 space-y-4">
            <h3 className="font-bold flex items-center gap-2"><Key className="w-5 h-5" /> الترخيص</h3>
            {isTemporaryActive ? (
              <p className="text-emerald-600 dark:text-emerald-400 font-medium">
                تفعيل مؤقت نشط ✓ — متبقي {formatRemainingDaysAr(trialDaysLeft)}
                {data.license?.expiresAt ? ` (صالح حتى ${data.license.expiresAt.slice(0, 10)})` : ''}
              </p>
            ) : isFullLicenseActive ? (
              <p className="text-green-600 font-medium">
                البرنامج مفعّل ✓ {data.license?.type === 'yearly' && data.license?.expiresAt ? `(ترخيص سنوي — صالح حتى ${data.license.expiresAt.slice(0, 10)})` : '(ترخيص دائم)'}
              </p>
            ) : isTimedExpired ? (
              <p className="text-red-600 font-medium">
                {/* ١٢ ديسمبر (قارئ K): صاحب الترخيص **الدائم** كان بيقرا «انتهت صلاحية الترخيص
                    السنوي» — نص مش بتاعه. النص بقى على نوع الترخيص الفعلي. */}
                {data.license?.type === 'temporary'
                  ? 'انتهت صلاحية التفعيل المؤقت — أدخل كود تفعيل جديد'
                  : data.license?.type === 'yearly'
                    ? 'انتهت صلاحية الترخيص السنوي — أدخل كود تجديد'
                    : data.license?.state === 'needs_reactivation'
                      ? 'الجهاز محتاج تأكيد الترخيص — أدخل الكود نفسه لتثبيته على الجهاز ده'
                      : 'الترخيص مش متحقق على الجهاز ده — أدخل الكود أو راجع البصمة'}
              </p>
            ) : (
              <p className="text-amber-600 font-medium">
                {trialDaysLeft > 0
                  ? `الفترة التجريبية المجانية (30 يوماً): متبقي ${formatRemainingDaysAr(trialDaysLeft)}`
                  : 'انتهت الفترة التجريبية — أدخل كود التفعيل للمتابعة'}
              </p>
            )}
            <div>
              <label className="text-xs text-slate-500 block mb-1">معرف الجهاز (Machine ID)</label>
              <div className="flex gap-2">
                <input readOnly value={machineId} onFocus={e => e.currentTarget.select()} onClick={e => e.currentTarget.select()} className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-sm font-mono" />
                <button
                  type="button"
                  data-machine-id-copy="1"
                  onClick={() => void copyLicenseText(machineId, 'id')}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm"
                >{machineIdCopied ? '✔ اتنسخ' : 'نسخ'}</button>
                <button
                  type="button"
                  data-machine-message="1"
                  onClick={() => void copyLicenseText(deviceIdMessage('Agri Plus', machineId), 'message')}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm whitespace-nowrap"
                >{machineMessageCopied ? '✔ الرسالة جاهزة' : 'تجهيز الرسالة'}</button>
              </div>
              <p data-clipboard-feedback="1" className="text-xs mt-2 min-h-4 text-emerald-700 dark:text-emerald-300">{clipboardFeedback || '\u00a0'}</p>
            </div>
            {/* حكم المالك (13:18): «يمكن وضع الكود أو كود التفعيل الجديد في أي وقت — تبقى الخانة
                مفعّلة في أي وقت». كانت الخانة مقفولة على صاحب الترخيص السنوي/الدائم
                (`!isFullLicenseActive`) فمش يقدر يجدّد ولا يرقّي قبل الانتهاء. بقت ظاهرة في كل
                الحالات: تجربة · ساري · منتهي/قراءة فقط. الظهور بس — منطق الحساب والقبول زي ما هو. */}
            <>
                <div>
                  <label className="text-xs text-slate-500 block mb-1">كود التفعيل</label>
                  <textarea
                    value={licenseCode}
                    onChange={e => setLicenseCode(e.target.value)}
                    placeholder="الصق كود التفعيل الذي استلمته من البائع هنا (AGRI2...)"
                    rows={3}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-secondary font-mono text-xs resize-none"
                  />
                </div>
                <div className="flex gap-2">
                  <button onClick={handleActivate} className="bg-accent-bg text-white px-5 py-2.5 rounded-xl font-medium hover:bg-emerald-600">
                    تفعيل
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      // ١٢ ديسمبر (مراجعة 1.7.33): navigator.clipboard.readText بترمي NotAllowedError
                      // جوه Electron، فالزرار كان ميت. بنقرا الحافظة من العملية الرئيسية الأول.
                      let text = '';
                      try {
                        const res = await window.electronAPI?.readClipboardText?.();
                        text = String(res?.text || '');
                      } catch { text = ''; }
                      if (!text) {
                        try { text = await navigator.clipboard.readText(); } catch { text = ''; }
                      }
                      const clean = text.trim();
                      if (!clean) {
                        setActivationFeedback({ verdict: 'empty', label: 'الحافظة فاضية', hint: 'انسخ الكود من واتساب الأول، وبعدها اضغط «لصق من الحافظة».' });
                        return;
                      }
                      setLicenseCode(clean);
                      setActivationFeedback(null);
                    }}
                    className="px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm"
                  >
                    لصق من الحافظة
                  </button>
                </div>
                {activationFeedback && (
                  <div
                    data-activation-feedback={activationFeedback.verdict}
                    className={activationFeedback.verdict === 'valid'
                      ? 'text-sm rounded-xl px-4 py-2.5 bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300'
                      : 'text-sm rounded-xl px-4 py-2.5 bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300'}
                  >
                    <strong>{activationFeedback.label}</strong> — {activationFeedback.hint}
                  </div>
                )}
                <p className="text-xs text-slate-400">انسخ معرّف الجهاز أعلاه وأرسله للبائع، وسيرسل لك كود تفعيل تلصقه هنا.</p>
                {(data.license as any)?.machineIdSource === 'disk-serial' && (
                  <p className="text-xs text-amber-700 dark:text-amber-300" data-disk-serial-warning="1">
                    تنبيه: بصمة الجهاز من القرص — تبديل القرص يحتاج كودًا جديدًا من البائع (إعادة إصدار).
                  </p>
                )}
                <p className="text-xs text-slate-400" data-db-encryption-limit="1">
                  قاعدة البيانات غير مشفّرة على القرص — احمِ حساب ويندوز والنسخ الاحتياطية.
                </p>
            </>
          </div>
        );
      })()}
      {!licenseLocked && (
      <div className="bg-surface rounded-2xl p-6 shadow-soft border border-red-200 dark:border-red-900/50 space-y-4">
        <h3 className="font-bold text-red-600 dark:text-red-400">حذف جميع البيانات</h3>
        <p className="text-sm text-slate-500 dark:text-slate-400">يحذف كل البيانات واسم المحل وشعاره وكلمة سر الأرباح، والتفعيل يفضل. قبل الحذف تتعمل نسخة أمان pre-clear-all-…agpbackup وهي طريق الرجوع الوحيد. يتطلب كلمة مرور الأرباح.</p>
        <input type="password" value={wipePassword} onChange={e => setWipePassword(e.target.value)}
          placeholder="كلمة مرور الأرباح للتأكيد"
          className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-red-500" />
        <button
          type="button"
          onClick={() => submitWrite('clearAllData', async write => { if (await write(() => clearAllData(wipePassword))) setWipePassword(''); })}
          className="bg-red-600 hover:bg-red-700 text-white px-5 py-2.5 rounded-xl font-medium"
        >
          حذف جميع البيانات
        </button>
      </div>

      )}
    </div>
  );
}
