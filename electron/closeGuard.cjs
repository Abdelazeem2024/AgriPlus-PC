/**
 * قرار الإغلاق مع شغل غير محفوظ — دالة نقية عشان تتقاس بلا Electron.
 * العيب المقاس: فاتورة ١٠ سطور ⇒ الإغلاق ⇒ صفر صفوف على القرص، بلا تحذير.
 */
function unsavedCloseDialogOptions() {
  return {
    type: 'warning',
    buttons: ['رجوع للبرنامج', 'اقفل واخرج'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    message: 'فيه شغل مش محفوظ',
    detail: 'فيه فاتورة فيها سطور ولسه ما اتحفظتش. لو قفلت دلوقتي، اللي كتبته بيروح.'
  };
}

/** 'stay' = ما نقفلش، 'close' = نكمّل الإغلاق. الافتراضي (Enter / Esc) هو «رجوع». */
function closeDecision(unsaved, choiceIndex) {
  if (!unsaved) return 'close';
  return choiceIndex === 1 ? 'close' : 'stay';
}

module.exports = { unsavedCloseDialogOptions, closeDecision };
