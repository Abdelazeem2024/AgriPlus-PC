'use strict';
// N2: المسار ده اتلغى نهائيًا — مفتاح التحديث لا يُشتق من مفتاح الترخيص.
// استخدم AGRI_UPDATE_PUBKEY_HEX (عام فقط) مع scripts/inject-update-pubkey.cjs،
// ووقّع البيان محليًا بالمفتاح الخاص على جهاز المالك.
console.error('مرفوض: مفتاح التحديث منفصل عن مفتاح الترخيص. اضبط AGRI_UPDATE_PUBKEY_HEX وشغّل scripts/inject-update-pubkey.cjs');
process.exit(2);
