import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Users, UserCheck, Package, FileText,
  BarChart3, Lock, Settings, Leaf, RotateCcw, Wallet, PackagePlus, Sparkles, Smartphone, KeyRound, Receipt, Gift
} from 'lucide-react';
import { cn } from '../lib/utils';
import { APP_VERSION } from '../lib/buildId';
import DesktopUpdateBanner from './DesktopUpdateBanner';

// متوسط ٢٣: «لوحة التحكم» اسم واحد في القائمة والصفحة، والإعدادات/الترخيص/
// المكافآت مثبتة أسفل القائمة دائمًا (لا تحت طي التمرير)، وتظليل الترخيص
// وحده عند #license والإعدادات وحدها بدونه — لا الاثنان معًا.
const links = [
  { to: '/', icon: LayoutDashboard, label: 'لوحة التحكم' },
  { to: '/ai-assistant', icon: Sparkles, label: 'المساعد الذكي', highlight: true },
  { to: '/customers', icon: Users, label: 'العملاء' },
  { to: '/invoices', icon: FileText, label: 'فواتير البيع' },
  { to: '/collections', icon: Wallet, label: 'التحصيلات' },
  { to: '/expenses', icon: Receipt, label: 'المصروفات' },
  { to: '/customer-returns', icon: RotateCcw, label: 'مرتجعات العملاء' },
  { to: '/representatives', icon: UserCheck, label: 'إدارة المندوبين' },
  { to: '/stock-receipts', icon: PackagePlus, label: 'فواتير الشراء' },
  { to: '/rep-payments', icon: Wallet, label: 'مدفوعات المندوبين' },
  { to: '/representative-returns', icon: RotateCcw, label: 'مرتجعات المندوبين' },
  { to: '/products', icon: Package, label: 'الأصناف والمخزون' },
  { to: '/reports', icon: BarChart3, label: 'التقارير' },
  { to: '/profits', icon: Lock, label: 'الأرباح' },
  { to: '/sync', icon: Smartphone, label: 'ربط الموبايل' }
];

export default function Sidebar() {
  const location = useLocation();
  const pinned = [
    { to: '/rewards', icon: Gift, label: 'المكافآت', active: location.pathname === '/rewards' },
    { to: '/settings#license', icon: KeyRound, label: 'الترخيص', active: location.pathname === '/settings' && location.hash === '#license' },
    { to: '/settings', icon: Settings, label: 'الإعدادات', active: location.pathname === '/settings' && location.hash !== '#license' }
  ];
  const linkClass = (isActive: boolean, highlight?: boolean) => cn(
    'flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all',
    isActive
      ? highlight
        ? 'sidebar-active-grad text-white shadow-md'
        : 'bg-accent-bg text-white shadow-md'
      : highlight
        ? 'text-amber-200 hover:bg-white/10 hover:text-amber-100'
        : 'text-white/70 hover:bg-white/10 hover:text-white'
  );
  return (
    <aside className="w-64 bg-primary text-white flex flex-col h-full shrink-0 shadow-xl">
      <div className="p-5 border-b border-white/10 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-accent-bg flex items-center justify-center">
          <Leaf className="w-6 h-6 text-white" />
        </div>
        <div>
          <h1 className="font-bold text-lg leading-tight">Agri Plus</h1>
          
        </div>
      </div>
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {links.map(({ to, icon: Icon, label, highlight }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => linkClass(isActive, highlight)}
          >
            <Icon className="w-5 h-5 shrink-0" />
            <span className="truncate">{label}</span>
          </NavLink>
        ))}
      </nav>
      <nav className="p-3 pt-2 space-y-1 border-t border-white/10 shrink-0" data-sidebar-pinned="1">
        {pinned.map(({ to, icon: Icon, label, active }) => (
          <NavLink key={to} to={to} className={linkClass(active)}>
            <Icon className="w-5 h-5 shrink-0" />
            <span className="truncate">{label}</span>
          </NavLink>
        ))}
      </nav>
      {/* منخفض ٤٠: زر التحديث في القائمة لا شريط دائم يأكل مساحة الشاشة */}
      <DesktopUpdateBanner />
      <div className="p-4 border-t border-white/10 text-center text-xs text-white/50">
        الإصدار {APP_VERSION}
      </div>
    </aside>
  );
}
