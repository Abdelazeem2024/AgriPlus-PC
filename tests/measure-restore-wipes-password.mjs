/**
 * قياس: هل استرجاع بيانات (JSON) كامل بيمسح كلمة سر الأرباح؟
 *
 * بيقيس نفس النداء اللي `electron/backupArchive.cjs` بيعمله في فرع استرجاع JSON:
 *   saveAllData(payloadToSave, { replaceAll: true, fullRestore: true, keepTables })
 * على قاعدة فيها سر معيَّن، والحمولة بلا سر (زي ما التصدير بيطلعها والـsanitizer بيشيلها).
 *
 * بيطبع: العمود قبل/بعد، وهل السر القديم لسه بيفتح.
 */
import { loadDbModule, basePayload } from './helpers/db-harness.mjs';

const { db } = loadDbModule({ tag: 'measure-restore-pw' });
const read = () => {
  const row = db.liveDatabase().prepare('SELECT profit_password AS v FROM settings WHERE id = 1').get();
  return String((row && row.v) || '');
};

const set = db.setProfitPassword('', 'shop-pass-9');
if (!set || set.success !== true) {
  console.log('SETUP_FAILED ' + JSON.stringify(set));
  process.exit(2);
}
db.resignDbSeal(db.initDatabase());
const before = read();
const beforeVerify = db.verifyProfitPassword('shop-pass-9').valid;

const payload = basePayload();
payload.settings = { name: 'متجر مسترجع', phone: '', address: '', currency: 'ج.م', logo: '' };
const res = db.saveAllData(payload, { replaceAll: true, fullRestore: true, keepTables: [] });
const after = read();
const afterVerify = db.verifyProfitPassword('shop-pass-9').valid;

console.log(JSON.stringify({
  saveOk: !!(res && res.success !== false),
  beforeLen: before.length,
  afterLen: after.length,
  passwordSurvived: after === before && after.length > 0,
  oldPasswordStillOpens: afterVerify,
  beforeVerify,
  hasPasswordField: db.loadAllData().settings.hasProfitPassword,
}, null, 1));
