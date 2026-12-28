import { useState, useMemo, useRef, useEffect } from 'react';
import { licenseExpiryNotice, licenseBadge, TRIAL_HELP_TEXT } from '../lib/licenseUi';
import { Search, Moon, Sun, Bell, Plus, Users, Package, FileText, UserCheck, AlertTriangle } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { useNavigate } from 'react-router-dom';
import { includesArabic, formatRemainingDaysAr } from '../lib/utils';
import { SAVING_STOPPED_NOTICE, savingStopped } from '../lib/licenseUi';
import { fetchAnnouncements, announcementsEnabled, type Announcement } from '../lib/announcements';
import { getDesktopUpdates, type UpdateState } from '../lib/desktopUpdates';
import { notifyNewArrivals } from '../lib/notificationSound';
import { countUnreadNotifications, markNotificationsRead } from '../lib/notificationBadge';

interface SearchResult {
  id: string;
  type: 'customer' | 'product' | 'representative' | 'invoice';
  label: string;
  sub: string;
  go: () => void;
}

export default function TopBar() {
  const { darkMode, toggleDarkMode, trialDaysLeft, licenseValid, data } = useApp();
  // ١٢ ديسمبر (مراجعة 1.7.33): الشارة بقت تفتح شرح — التجربة ٣٠ يوم، وبعدها إيه بالظبط.
  const [showTrialHelp, setShowTrialHelp] = useState(false);
  const expiry = licenseExpiryNotice({ type: data.license?.type, expiresAt: (data.license as any)?.expiresAt });
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const alertsRef = useRef<HTMLDivElement>(null);

  const isPaidActive = !!(data.license?.activated && licenseValid);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);
  const [readTick, setReadTick] = useState(0);
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  useEffect(() => {
    let alive = true;
    const loadAnnouncements = () => fetchAnnouncements().then(list => {
      if (!alive) return;
      setAnnouncements(list);
      // F-sound: إعلان جديد بس بيصوّت، مرة واحدة، ولا تكرار عند كل فتح.
      notifyNewArrivals(list.map(a => 'ann:' + a.id));
    }).catch(() => {});
    loadAnnouncements();
    // إعلان يُنشر أثناء جلسة طويلة أو بعد عودة النت يظهر بلا إعادة تشغيل.
    const timer = window.setInterval(loadAnnouncements, 30 * 60 * 1000);
    window.addEventListener('online', loadAnnouncements);
    const updates = getDesktopUpdates();
    let off: (() => void) | undefined;
    if (updates) {
      const onUpdate = (st: UpdateState) => {
        if (!alive) return;
        setUpdateState(st);
        // F-sound: تحديث جديد بس بيصوّت (معرّفه النسخة)، ولا تكرار لنفس النسخة.
        if ((st.phase === 'available' || st.phase === 'ready') && st.version) {
          notifyNewArrivals(['update:' + st.version]);
        }
      };
      updates.state().then(onUpdate).catch(() => {});
      off = updates.onState(onUpdate);
    }
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('online', loadAnnouncements); if (off) off(); };
  }, []);
  const updateAvailable = !!updateState && ['available', 'ready', 'downloading'].includes(updateState.phase);
  const lowStockProducts = useMemo(
    // PC-111: نفس قاعدة لوحة التنبيهات — السالب الأول (الأقل رقم = الأشد عجزاً)، والوسم في السطر
    () => data.products
      .filter(p => Number(p.currentStock) <= Number(p.minStock))
      .sort((a, b) => Number(a.currentStock) - Number(b.currentStock)),
    [data.products]
  );

  const results = useMemo<SearchResult[]>(() => {
    const q = query.trim();
    if (!q) return [];
    const out: SearchResult[] = [];

    let cCount = 0;
    for (const c of data.customers) {
      if (includesArabic(c.name, q) || includesArabic(c.phone, q)) {
        out.push({ id: c.id, type: 'customer', label: c.name, sub: c.phone || 'عميل', go: () => navigate(`/customers/${c.id}/statement`) });
        if (++cCount >= 5) break;
      }
    }
    let rCount = 0;
    for (const r of data.representatives) {
      if (includesArabic(r.name, q) || includesArabic(r.phone, q)) {
        out.push({ id: r.id, type: 'representative', label: r.name, sub: r.phone || 'مندوب', go: () => navigate(`/representatives/${r.id}/statement`) });
        if (++rCount >= 5) break;
      }
    }
    let pCount = 0;
    for (const p of data.products) {
      if (includesArabic(p.name, q) || includesArabic(p.tradeName, q) || includesArabic(p.activeIngredient, q)) {
        out.push({ id: p.id, type: 'product', label: p.name, sub: p.tradeName || 'صنف', go: () => navigate('/products') });
        if (++pCount >= 5) break;
      }
    }
    let iCount = 0;
    for (const inv of data.invoices) {
      if (includesArabic(inv.number, q) || includesArabic(inv.customerName, q)) {
        out.push({ id: inv.id, type: 'invoice', label: inv.number, sub: inv.customerName, go: () => navigate(`/invoices/${inv.id}/edit`) });
        if (++iCount >= 5) break;
      }
    }

    return out.slice(0, 15);
  }, [query, data, navigate]);

  useEffect(() => { setActiveIndex(0); }, [query]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
      if (alertsRef.current && !alertsRef.current.contains(e.target as Node)) setAlertsOpen(false);
    };
    const onEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') setAlertsOpen(false); };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onEscape);
    return () => { document.removeEventListener('mousedown', onClickOutside); document.removeEventListener('keydown', onEscape); };
  }, []);

  const pick = (r: SearchResult) => {
    r.go();
    setQuery('');
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex(i => Math.min(i + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(results[activeIndex]); }
    else if (e.key === 'Escape') { setOpen(false); }
  };

  const notificationIds = [
    ...announcements.map(a => 'ann:' + a.id),
    ...(updateAvailable && updateState?.version ? ['update:' + updateState.version] : []),
  ];
  // العدد الأحمر لغير المقروء فقط (تحديث/إعلان)؛ نقص المخزون بلا عدد وبلا صوت.
  const unreadCount = useMemo(
    () => countUnreadNotifications(notificationIds),
    // readTick يعيد الحساب بعد فتح الإشعارات وتسجيلها مقروءة
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [announcements, updateAvailable, updateState?.version, readTick]
  );
  useEffect(() => {
    if (alertsOpen && notificationIds.length > 0) {
      markNotificationsRead(notificationIds);
      setReadTick(t => t + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertsOpen, announcements, updateAvailable, updateState?.version]);
  const toggleAlerts = () => {
    setAlertsOpen(v => {
      if (!v) { markNotificationsRead(notificationIds); setReadTick(t => t + 1); }
      return !v;
    });
  };

  const typeIcon = { customer: Users, product: Package, representative: UserCheck, invoice: FileText } as const;
  const typeLabel = { customer: 'عميل', product: 'صنف', representative: 'مندوب', invoice: 'فاتورة' } as const;

  return (
    <header className="h-16 bg-surface border-b border-slate-200 dark:border-slate-700 flex items-center justify-between px-6 shrink-0">
      <div className="flex items-center gap-4 flex-1 max-w-xl">
        <div className="relative w-full" ref={boxRef}>
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 z-10" />
          <input
            type="text"
            value={query}
            onChange={e => { setQuery(e.target.value); setOpen(true); }}
            onFocus={() => query && setOpen(true)}
            onKeyDown={handleKeyDown}
            placeholder="بحث سريع في كل شيء... (عملاء، أصناف، مندوبين، فواتير)"
            autoComplete="off"
            className="w-full pr-10 pl-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border-0 focus:ring-2 focus:ring-secondary text-sm outline-none"
          />
          {open && query && (
            <div className="absolute top-full mt-2 w-full bg-surface border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-96 overflow-y-auto z-50">
              {results.length === 0 ? (
                <div className="p-4 text-center text-sm text-slate-400">لا توجد نتائج لـ "{query}"</div>
              ) : (
                results.map((r, i) => {
                  const Icon = typeIcon[r.type];
                  return (
                    <button
                      key={`${r.type}-${r.id}`}
                      type="button"
                      onMouseEnter={() => setActiveIndex(i)}
                      onClick={() => pick(r)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-right text-sm ${i === activeIndex ? 'bg-accent-bg/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                    >
                      <Icon className="w-4 h-4 text-secondary shrink-0" />
                      <span className="flex-1 min-w-0">
                        <span className="block font-medium truncate">{r.label}</span>
                        <span className="block text-xs text-slate-400 truncate">{r.sub}</span>
                      </span>
                      <span className="text-[10px] text-slate-400 bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded-full shrink-0">{typeLabel[r.type]}</span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        {expiry.tone !== 'none' && (
          <button
            type="button"
            data-license-indicator={expiry.tone}
            onClick={() => navigate('/settings#license')}
            title="فتح قسم الترخيص"
            className={expiry.tone === 'ended'
              ? 'text-xs bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200 px-3 py-1 rounded-full font-medium'
              : expiry.tone === 'soon'
                ? 'text-xs bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 px-3 py-1 rounded-full font-medium'
                : 'text-xs bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 px-3 py-1 rounded-full font-medium'}
          >
            {expiry.label}
          </button>
        )}
        {showTrialHelp && (
          <div data-trial-help="1" className="fixed inset-0 z-[90] bg-black/50 flex items-center justify-center p-4" onClick={() => setShowTrialHelp(false)}>
            <div className="bg-surface rounded-2xl p-6 w-full max-w-md shadow-2xl border border-slate-200 dark:border-slate-600 space-y-3" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-lg font-bold">الفترة التجريبية — ٣٠ يوماً</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">{TRIAL_HELP_TEXT}</p>
              <p className="text-sm text-slate-600 dark:text-slate-300">بياناتك ما بتتمسحش في أي حالة. للتفعيل: انسخ معرّف الجهاز من قسم الترخيص وابعته للبائع، وهيوصلك كود تلصقه هناك.</p>
              <div className="flex gap-2 justify-end">
                <button type="button" onClick={() => { setShowTrialHelp(false); navigate('/settings#license'); }} className="bg-accent-bg text-white px-4 py-2 rounded-xl text-sm">افتح قسم الترخيص</button>
                <button type="button" onClick={() => setShowTrialHelp(false)} className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-sm">تمام</button>
              </div>
            </div>
          </div>
        )}
        {(() => { const badge = licenseBadge({ activated: !!data.license?.activated, type: data.license?.type, state: (data.license as any)?.state, licenseValid, trialDaysLeft, expiresAt: (data.license as any)?.expiresAt }); return badge.show && (
          <button
            type="button"
            onClick={() => badge.kind === 'trial' ? setShowTrialHelp(true) : navigate('/settings#license')}
            className="text-xs bg-amber-100 hover:bg-amber-200 text-amber-800 dark:bg-amber-900 dark:text-amber-200 px-3 py-1 rounded-full font-medium transition-colors"
            title="الانتقال إلى شاشة التفعيل"
          >
            {badge.label}
          </button>
        ); })()}

        {/* بند 27 (قرار 22:31): الحفظ متوقف = المدخل ده ما بيفتحش شاشة كتابة. الزر بيتعطّل بنفس
            السبب، والسبب مكتوب جنبه مش في tooltip بس — صاحب المحل مش بيhover. */}
        {savingStopped(data.license) && (
          <span
            data-saving-stopped="topbar"
            title={SAVING_STOPPED_NOTICE}
            className="text-xs bg-red-100 text-red-800 px-3 py-1 rounded-full font-medium"
          >
            الحفظ متوقف
          </span>
        )}
        <button
          data-new-invoice-button="topbar"
          onClick={() => navigate('/invoices/new')}
          disabled={savingStopped(data.license)}
          title={savingStopped(data.license) ? SAVING_STOPPED_NOTICE : undefined}
          className="flex items-center gap-2 bg-accent-bg hover:bg-emerald-600 text-white px-4 py-2 rounded-xl text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-accent-bg"
        >
          <Plus className="w-4 h-4" />
          فاتورة جديدة
        </button>

        <button
          onClick={toggleDarkMode}
          title={darkMode ? 'الوضع النهاري' : 'الوضع الليلي'}
          className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
        </button>

        <div className="relative" ref={alertsRef}>
          <button
            type="button"
            onClick={toggleAlerts}
            title="الإشعارات"
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 relative"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span data-notification-badge="1" className="absolute -top-0.5 -left-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[10px] font-bold flex items-center justify-center">
                {unreadCount}
              </span>
            )}
          </button>
          {alertsOpen && (
            <div className="absolute left-0 top-full mt-2 w-72 bg-surface border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
                <span className="text-xs font-bold">الإشعارات</span>
                <button type="button" aria-label="إغلاق الإشعارات" title="إغلاق"
                  onClick={() => { markNotificationsRead(notificationIds); setReadTick(t => t + 1); setAlertsOpen(false); }}
                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm leading-none px-1">✕</button>
              </div>
              {updateAvailable && (
                <button type="button" onClick={() => { setAlertsOpen(false); navigate('/settings'); }}
                  className="w-full px-4 py-2.5 text-right text-xs hover:bg-slate-50 dark:hover:bg-slate-800 border-b border-slate-50 dark:border-slate-800">
                  <span className="font-bold block">تحديث متاح{updateState?.version ? ` — ${updateState.version}` : ''}</span>
                </button>
              )}
              {!announcementsEnabled() && (
                <p className="px-4 py-2.5 text-xs text-slate-500 border-b border-slate-50 dark:border-slate-800">الإعلانات غير مهيأة</p>
              )}
              {announcements.map(a => (
                <button type="button" key={a.id} data-announcement-item="1" onClick={() => setSelectedAnnouncement(a)}
                  className="w-full px-4 py-2.5 text-xs text-right border-b border-slate-50 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800">
                  {a.imageUrl && (
                    <img src={a.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"
                      className="w-full rounded-xl mb-2 object-contain max-h-40 bg-slate-100 dark:bg-slate-900" />
                  )}
                  <span className="font-bold block">{a.title}</span>
                  {a.body && <span className="text-slate-500 block mt-0.5">{a.body}</span>}
                  {a.date && <span className="text-[10px] text-slate-400">{a.date}</span>}
                </button>
              ))}
              <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
                <span className="text-xs font-bold">تنبيهات نقص المخزون</span>
                <span className="text-[11px] text-slate-400">{lowStockProducts.length} صنف</span>
              </div>
              <div className="max-h-64 overflow-y-auto">
                {lowStockProducts.length === 0 ? (
                  <p className="p-4 text-center text-xs text-slate-400">كل الأصناف فوق الحد الأدنى</p>
                ) : (
                  lowStockProducts.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => { setAlertsOpen(false); navigate('/products'); }}
                      className="w-full px-4 py-2.5 text-right text-xs hover:bg-slate-50 dark:hover:bg-slate-800 border-b border-slate-50 dark:border-slate-800 last:border-b-0 flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-2 font-medium truncate">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span className="truncate">{p.name}</span>
                      </span>
                      <span className="text-danger font-bold shrink-0">{p.currentStock} / {p.minStock}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      {selectedAnnouncement && (
        <div data-announcement-view="1" className="fixed inset-0 z-[95] bg-black/60 flex items-center justify-center p-4" onClick={() => setSelectedAnnouncement(null)}>
          <article className="bg-surface text-slate-900 dark:text-slate-100 rounded-3xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-600" onClick={e => e.stopPropagation()}>
            {selectedAnnouncement.imageUrl && (
              <img src={selectedAnnouncement.imageUrl} alt="" referrerPolicy="no-referrer" className="w-full max-h-[60vh] object-contain bg-slate-100 dark:bg-slate-900 rounded-t-3xl" />
            )}
            <div className="p-6 space-y-3">
              <h3 className="text-xl font-bold leading-relaxed">{selectedAnnouncement.title}</h3>
              {selectedAnnouncement.date && <p className="text-xs text-slate-500 dark:text-slate-400">{selectedAnnouncement.date}</p>}
              {selectedAnnouncement.body && <p className="text-base leading-8 whitespace-pre-wrap">{selectedAnnouncement.body}</p>}
              <div className="flex justify-end pt-2">
                <button type="button" onClick={() => setSelectedAnnouncement(null)} className="bg-accent-bg text-white px-5 py-2 rounded-xl text-sm font-medium">إغلاق</button>
              </div>
            </div>
          </article>
        </div>
      )}
    </header>
  );
}
