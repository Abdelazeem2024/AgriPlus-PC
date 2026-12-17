#!/bin/bash
set -u
cd /downloads/pc/agriplus-pc-tree
cp tests/guard-weak-batch3.test.mjs /tmp/b3.bak
python3 - <<'PY'
p='tests/guard-weak-batch3.test.mjs'
s=open(p,encoding='utf-8').read()

# 1) المشهد: الصنف عنده مخزون، فالمندوب يقدر يرجّع فعلاً (قبل كده كان بيترفض «المخزون غير كافٍ»
#    والفحص كان بيعدّي بسبب الرفض، مش بسبب السلوك اللي البند بيقيسه).
old_fx = "minStock: 0, currentStock: 0"
assert s.count(old_fx)==1
s = s.replace(old_fx, "minStock: 0, currentStock: 5", 1)

# 2) الفحص: يقيس الوسم الظاهر، مش مجرد الرفض.
old_blk = """console.log('\\nAGP-210 — مرتجع مندوب بسعر صفر');
alerts.length = 0;
let okZero = null;
await act(async () => { okZero = await api.addRepresentativeReturn({ representativeId: 'rp1', representativeName: 'مندوب', date: '2026-12-06', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 0, total: 0 }], totalValue: 0, paidAmount: 0, notes: '' }); });
await wait(600);
const repAfter = db.loadAllData();
const repRet = (repAfter.representativeReturns || [])[0];
const repBalance = ACC.getRepresentativeBalance('rp1', repAfter);
console.log('   saved=' + okZero + ' · مستندات=' + (repAfter.representativeReturns || []).length + ' · رصيد المندوب=' + repBalance.balance + ' · تنبيه=' + (alerts[0] || '').split('\\n')[0]);
check('مرتجع بسعر صفر ما اتحفظش كأنه قيمة صفر', okZero === false || Number(repBalance.balance) !== 0, 'saved=' + okZero + ' balance=' + repBalance.balance);"""
assert old_blk in s, '210 block not found'
new_blk = """console.log('\\nAGP-210 — مرتجع مندوب بتكلفة مجهولة (سعر صفر): يتقبل بوسم ظاهر، مش مستند قيمته صفر');
alerts.length = 0;
let okZero = null;
await act(async () => { okZero = await api.addRepresentativeReturn({ representativeId: 'rp1', representativeName: 'مندوب', date: '2026-12-06', items: [{ productId: 'p1', productName: 'صنف', quantity: 2, unitPrice: 0, total: 0 }], totalValue: 0, paidAmount: 0, notes: '' }); });
await wait(600);
const repAfter = db.loadAllData();
const repRet = (repAfter.representativeReturns || [])[0];
const zeroLine = repRet && (repRet.items || [])[0];
const zeroBd = repRet ? ACC.getRepresentativeReturnValueBreakdown(repRet, repAfter.products) : null;
console.log('   saved=' + okZero + ' · مستندات=' + (repAfter.representativeReturns || []).length
  + ' · وسوم السطر=' + JSON.stringify(zeroLine && { costUnknown: zeroLine.costUnknown, unitPrice: zeroLine.unitPrice })
  + ' · التفصيل=' + JSON.stringify(zeroBd) + ' · تنبيه=' + (alerts[0] || '').split('\\n')[0]);
check('البضاعة رجعت فالمستند اتسجل (مش مرفوض)', okZero === true && !!repRet, 'saved=' + okZero);
check('والسطر متوسّم «تكلفة مجهولة» — مش صفر صامت', !!(zeroLine && zeroLine.costUnknown === true), JSON.stringify(zeroLine && zeroLine.costUnknown));
check('والتفصيل بيقول مجهول مش صفر معروف', !!(zeroBd && zeroBd.excluded === true && zeroBd.value === null), JSON.stringify(zeroBd));"""
s = s.replace(old_blk, new_blk, 1)
open(p,'w',encoding='utf-8').write(s)
print('210 block rewritten')
PY
echo "### بلا عطل — لازم أخضر"
timeout 100 node tests/guard-weak-batch3.test.mjs 2>&1 | grep -E "AGP-210|saved=|✗|النتيجة" | tail -8