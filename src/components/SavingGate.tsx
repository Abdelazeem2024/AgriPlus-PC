import type { ReactNode } from 'react';
import { useApp } from '../store/AppContext';
import { SAVING_STOPPED_NOTICE, savingStopped } from '../lib/licenseUi';

/**
 * بوابة شاشات الكتابة (بند 27، قرار المالك 22:31).
 *
 * الزر المعطّل مش كفاية: المسار نفسه لازم يتقفل. لو الحالة canWrite=false، أي فتح لشاشة كتابة
 * (زرار، اختصار، رابط محفوظ، رجوع في الهيستوري) بيعرض نفس رسالة الشريط بدل الشاشة — مفيش خانة
 * تتكتب فيها حرف، فمفيش عشر دقايق شغل بتضيع على حفظ مرفوض.
 */
export function SavingGate({ children }: { children: ReactNode }) {
  const { data } = useApp();
  if (!savingStopped(data?.license)) return <>{children}</>;
  return (
    <div
      data-saving-stopped="route"
      dir="rtl"
      className="tint-stop max-w-2xl mx-auto mt-10 rounded-2xl border border-red-200 bg-red-50 p-6 text-center space-y-2"
    >
      <h2 className="text-lg font-bold text-red-800">الشاشة دي مش هتفتح للكتابة</h2>
      <p className="text-sm text-red-800">{SAVING_STOPPED_NOTICE}</p>
      <p className="text-sm text-slate-700">
        الحفظ يرجع لما الترخيص يتظبط من شاشة الإعدادات: أعد تثبيت البرنامج من المصدر الرسمي، أو ادخل كود التفعيل.
      </p>
    </div>
  );
}
