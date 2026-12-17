/**
 * دليل التشغيل السريع داخل Agri Plus — Operational Help Guide
 * ============================================================
 * يقدم خطوات عملية دقيقة لكل شاشة داخل البرنامج مع روابط انتقال مباشرة.
 */
import type { AIResult } from './types';

interface HelpEntry {
  title: string;
  summary: string;
  routes: { label: string; to: string }[];
  suggestions: { label: string; query: string }[];
}

const HELP_ENTRIES: Record<string, HelpEntry> = {
  new_invoice: {
    title: 'طريقة إنشاء فاتورة بيع جديدة',
    summary:
      'افتح صفحة "فاتورة جديدة" من القائمة الجانبية، اختر العميل ثم أضف الأصناف والكميات وأي خصم إن وُجد، واضغط حفظ. يتم خصم المخزون تلقائياً بنظام FIFO وتسجيل الفاتورة في كشف حساب العميل.',
    routes: [
      { label: 'فتح شاشة فاتورة جديدة', to: '/invoices/new' },
      { label: 'عرض كل الفواتير', to: '/invoices' }
    ],
    suggestions: [{ label: 'إزاي أسجل تحصيل من عميل؟', query: 'إزاي أسجل تحصيل؟' }]
  },
  add_customer: {
    title: 'طريقة إضافة عميل جديد',
    summary:
      'افتح صفحة "العملاء" واضغط "إضافة عميل"، ثم أدخل الاسم ورقم الهاتف والمنطقة والرصيد الافتتاحي إن وُجد. بعد الحفظ يظهر في الفواتير والتحصيلات وكشف الحساب.',
    routes: [{ label: 'الذهاب لصفحة العملاء', to: '/customers' }],
    suggestions: [{ label: 'إزاي أعمل فاتورة؟', query: 'إزاي أعمل فاتورة؟' }]
  },
  add_product: {
    title: 'طريقة إضافة صنف أو مبيد جديد',
    summary:
      'افتح صفحة "المنتجات / المخزون" واضغط "إضافة صنف"، ثم اكتب الاسم التجاري والمادة الفعالة والتصنيف وسعر الشراء وسعر البيع والحد الأدنى للتنبيه.',
    routes: [
      { label: 'الذهاب لصفحة المنتجات', to: '/products' },
      { label: 'تسجيل استلام بضاعة من مندوب', to: '/stock-receipts' }
    ],
    suggestions: [{ label: 'الأصناف اللي قربت تخلص', query: 'إيه الأصناف اللي قربت تخلص؟' }]
  },
  add_collection: {
    title: 'طريقة تسجيل تحصيل نقدي من عميل',
    summary:
      'افتح صفحة "التحصيلات" واختر العميل والمبلغ والتاريخ ثم احفظ. يُخصم المبلغ مباشرة من مديونية العميل ويظهر في صافي التحصيلات وكشف الحساب.',
    routes: [{ label: 'فتح شاشة التحصيلات', to: '/collections' }],
    suggestions: [{ label: 'تحصيلات النهارده', query: 'قبضنا كام النهارده؟' }]
  },
  customer_return: {
    title: 'طريقة تسجيل مرتجع عميل',
    summary:
      'افتح صفحة "مرتجعات العملاء"، اختر العميل والفاتورة المرتبطة، حدّد الأصناف والكميات المرتجعة والمبلغ المسترد نقداً (إن وجد)، ثم احفظ. يعود المخزون تلقائياً وتُعدل تكلفة الأرباح.',
    routes: [{ label: 'فتح شاشة مرتجعات العملاء', to: '/customer-returns' }],
    suggestions: [{ label: 'مرتجعات الشهر ده', query: 'كام قيمة المرتجعات الشهر ده؟' }]
  },
  rep_return: {
    title: 'طريقة إرجاع بضاعة إلى المندوب (المورد)',
    summary:
      'افتح صفحة "مرتجعات المندوبين"، اختر المندوب والأصناف المرتجعة والكميات، ثم احفظ لخصم البضاعة من المخزون ومن مستحقات المندوب.',
    routes: [{ label: 'فتح شاشة مرتجعات المندوبين', to: '/representative-returns' }],
    suggestions: [{ label: 'حسابات المندوبين', query: 'وريني حسابات المندوبين' }]
  },
  backup: {
    title: 'طريقة أخذ نسخة احتياطية من البيانات',
    summary:
      'افتح صفحة "الإعدادات" ثم قسم النسخ الاحتياطي لتصدير ملف النسخة الاحتياطية يدوياً أو تفعيل الحفظ التلقائي الدوري في مجلد آمن على جهازك.',
    routes: [{ label: 'فتح صفحة الإعدادات', to: '/settings' }],
    suggestions: [{ label: 'إزاي أقفل صفحة الأرباح بكلمة سر؟', query: 'إزاي أعمل كلمة سر للأرباح؟' }]
  },
  profit_password: {
    title: 'حماية الأرباح بكلمة مرور',
    summary:
      'افتح صفحة "الأرباح"، وإذا لم تكن كلمة المرور مُعدة بعد يمكنك تعيين كلمة مرور (4 أحرف على الأقل) أو تغييرها لاحقاً لحماية أرقام التكلفة وصافي الربح.',
    routes: [{ label: 'فتح صفحة الأرباح', to: '/profits' }],
    suggestions: [{ label: 'صافي الربح هذا الشهر', query: 'كسبنا كام الشهر ده؟' }]
  },
  general: {
    title: 'كيف أساعدك في استخدام Agri Plus؟',
    summary:
      'يمكنني شرح خطوات: إنشاء فاتورة، إضافة عميل أو صنف، تسجيل تحصيل، عمل مرتجع عميل أو مندوب، أخذ نسخة احتياطية، أو الاستعلام الفوري عن أرقام المبيعات والمديونيات والمخزون والأرباح.',
    routes: [
      { label: 'فاتورة جديدة', to: '/invoices/new' },
      { label: 'التحصيلات', to: '/collections' },
      { label: 'التقارير', to: '/reports' }
    ],
    suggestions: [
      { label: 'إزاي أعمل فاتورة؟', query: 'إزاي أعمل فاتورة؟' },
      { label: 'إزاي أسجل تحصيل؟', query: 'إزاي أسجل تحصيل؟' },
      { label: 'إزاي آخد نسخة احتياطية؟', query: 'إزاي آخد نسخة احتياطية؟' }
    ]
  }
};

export function executeHelpTopic(topic?: string): AIResult {
  const entry = HELP_ENTRIES[topic || 'general'] || HELP_ENTRIES.general;
  return {
    understood: true,
    intent: 'operational_help',
    title: entry.title,
    summary: entry.summary,
    actionLinks: entry.routes,
    quickReplies: entry.suggestions
  };
}
