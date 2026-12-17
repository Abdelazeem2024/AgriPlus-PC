import csv

LEDGER = '/downloads/AGP-ledger-ddce2774.csv'
OUT = '/downloads/pc-166-sheet-status.md'

GUARD = {
    'AGP-017': ('phase5-rep-statement-filtered-balance', 'pending'),
    'AGP-018': ('guard-pc050-cash-kept-date-and-summary', 'pending'),
    'AGP-021': ('audit-pc071-future-date-warning-all-paths', 'pending'),
    'AGP-027': ('audit-opening-adjustment-cost + tip25-adjustment-door-zero-cost', 'pending'),
    'AGP-029': ('simulate-workday (صف مقارنة)', 'pending'),
    'AGP-030': ('guard-weak-batch2b', 'pending'),
    'AGP-034': ('guard-weak-batch2', 'red'),
    'AGP-036': ('guard-weak-batch2', 'pending'),
    'AGP-037': ('guard-weak-batch2b', 'red'),
    'AGP-038': ('guard-weak-batch2', 'pending'),
    'AGP-046': ('guard-agp046-save-cannot-write-profit-secret', 'red'),
    'AGP-047': ('guard-agp047-archive-bomb', 'red'),
    'AGP-048': ('guard-weak-batch2b', 'red'),
    'AGP-052': ('guard-agp052-accounting-test-claims', 'pending'),
    'AGP-056': ('guard-weak-batch3', 'pending'),
    'AGP-057': ('guard-weak-batch3', 'pending'),
    'AGP-064': ('guard-weak-batch3', 'red'),
    'AGP-071': ('guard-weak-batch4', 'pending'),
    'AGP-072': ('guard-agp072-safe-mode-refuses-wipe', 'red'),
    'AGP-076': ('guard-agp076-cash-kept-per-customer', 'red'),
    'AGP-077': ('guard-agp077-phone-balance-matches-core', 'incomplete'),
    'AGP-079': ('guard-agp079-update-notice-once-per-day', 'red'),
    'AGP-202': ('guard-weak-batch5', 'pending'),
    'AGP-204': ('guard-weak-batch5', 'pending'),
    'AGP-210': ('guard-weak-batch3', 'pending'),
    'AGP-213': ('guard-agp213-paper-orientation', 'red'),
    'AGP-216': ('guard-agp216-integrity-detects-tamper', 'red'),
    'AGP-217': ('guard-agp217-version-alignment', 'red'),
    'AGP-218': ('guard-weak-batch4', 'red'),
    'AGP-219': ('guard-weak-batch3', 'red'),
    'AGP-222': ('guard-agp222-advance-per-invoice', 'red'),
    'AGP-223': ('guard-agp223-225-backup-and-manifest', 'red'),
    'AGP-225': ('guard-agp223-225-backup-and-manifest', 'red'),
}
GAP = {
    'AGP-060': 'محتاج رندر صفحة كشف المندوب (React + راوتر)',
    'AGP-078': 'محتاج رندر صفحة كشف المندوب وقراءة الورق منها',
    'AGP-206': 'محتاج رندر صفحة المكافآت + سياق الشركة',
    'AGP-081': 'محتاج Electron + بيان تحديث موقَّع (Ed25519)',
    'AGP-215': 'محتاج Electron + بيان تحديث موقَّع (Ed25519)',
}

rows = list(csv.DictReader(open(LEDGER, encoding='utf-8-sig')))
pc = [r for r in rows if 'كمبيوتر' in (r.get('النسخة') or '')]

def cell(v):
    return (v or '').replace('|', '/').replace('\n', ' ').strip()

lines = [
    '# شيت الكمبيوتر — ١٦٦ بند · حالة القياس (١٧ ديسمبر ٢٠٢٦، ٤:٣٣ ص)',
    '',
    'عمود **الحارس** بيسمّي الملف اللي اتشغّل فعلاً. عمود **التحكم السالب** بيقول: `أحمر` = شيلنا الفحص ورجعنا والحارس اتغيّر (البند مقيس) · `لسه` = الحارس أخضر والتحكم ما اتعملش · `ناقص` = التحكم ما كملش.',
    '',
    '| # | الرقم | الخطورة | البند | حكم القياس | الحارس | التحكم السالب |',
    '|---|---|---|---|---|---|---|',
]
counts = {'red': 0, 'pending': 0, 'incomplete': 0, 'gap': 0, 'ledger': 0}

for i, r in enumerate(pc, 1):
    code = (r.get('الرقم') or '').strip()
    if code in GUARD:
        guard, ctl = GUARD[code]
        if ctl == 'red':
            verdict, ctl_txt = '**مقيس**', 'أحمر ✓'
            counts['red'] += 1
        elif ctl == 'pending':
            verdict, ctl_txt = 'مقيس بلا تحكم سالب', 'لسه'
            counts['pending'] += 1
        else:
            verdict, ctl_txt = '**مفتوح**', 'ناقص'
            counts['incomplete'] += 1
    elif code in GAP:
        verdict, guard, ctl_txt = '**ناقص مسمّى** — ' + GAP[code], '—', '—'
        counts['gap'] += 1
    else:
        verdict = cell(r.get('حكم القياس') or r.get('الحالة')) or '—'
        guard = cell(r.get('الحارس')) or '—'
        ctl_txt = '—'
        # ١٧ ديسمبر (ملاحظة المنسّق): صف بيقول «مفيش حارس» وحكمه «مقيس» = دليل غير مسمّى.
        if 'مفيش حارس' in guard and ('مقيس' in verdict or 'قياس' in verdict):
            verdict = '**دليل غير مسمّى** — الدفتر بيقول مقيس بلا حارس مذكور؛ يحتاج تسمية الحارس'
        counts['ledger'] += 1
    lines.append('| %d | %s | %s | %s | %s | %s | %s |' % (
        i, code, cell(r.get('الخطورة')), cell(r.get('البند'))[:66], verdict, guard[:64], ctl_txt))

lines += [
    '',
    '## الحساب',
    '',
    '| الخانة | العدد |',
    '|---|---|',
    '| مقيس (حارس + تحكم سالب أحمر) | %d |' % counts['red'],
    '| حارس أخضر والتحكم السالب لسه | %d |' % counts['pending'],
    '| مفتوح (التحكم ناقص) | %d |' % counts['incomplete'],
    '| ناقص مسمّى بسببه | %d |' % counts['gap'],
    '| باقي الشيت بحالة الدفتر قبل الليلة | %d |' % counts['ledger'],
    '| **الإجمالي** | **%d** |' % len(pc),
]
open(OUT, 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
print('written', OUT, counts, 'total', len(pc))
