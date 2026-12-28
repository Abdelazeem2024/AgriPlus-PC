'use strict';
/**
 * AGP-174 (قرار المالك ١٥ ديسمبر ٩:٣٧ م: «تمام نوقع الختم») — توقيع ختم قاعدة البيانات.
 *
 * المقاس على البناء المسلَّم: الختم كان **بصمة SHA-256 بلا مفتاح** في `db-seal.json`. أي حد يفتح
 * القاعدة بأداة SQL ويغيّر رقم، يعيد حساب البصمة ويكتبها في الملف ⇒ البرنامج يقبل التعديل.
 * البصمة بلا مفتاح بتكشف **تلف** بس، مش **تعديل متعمّد**.
 *
 * الحل هنا: الختم بيتوقّع بمفتاح مربوط بالجهاز (نفس مفتاح السلامة: DPAPI/safeStorage على ويندوز،
 * ومشتق من هوية الجهاز على غير ويندوز). إعادة حساب البصمة مش كفاية من غير المفتاح.
 *
 * التوافق (شرط المالك): الختم القديم **غير الموقّع** بيتقبل **مرة واحدة** وبيتختم موقّع بعدها —
 * مفيش قاعدة شغالة عند عميل بتترفض بسبب الترقية.
 *
 * **حد الحماية مكتوب صريح:** المفتاح على نفس الجهاز. اللي عنده الجهاز ويقدر يوصل لمفتاح الحماية
 * يقدر يوقّع برضه. اللي بنمنعه هو التعديل بأداة قاعدة بيانات — وده اللي بيحصل فعلًا في الواقع.
 */
const crypto = require('node:crypto');

const ALG = 'hmac-sha256';
const SIG_VERSION = 1;

/** النص اللي بيتوقّع: البصمة + الحجم، مش الوقت (الوقت بيتغيّر مع كل ختم). */
function sealPayload(seal) {
  const sha = String((seal && seal.sha256) || '');
  const size = Number((seal && seal.size) || 0);
  const rev = seal && seal.revision != null ? `|rev:${Number(seal.revision) || 0}` : '';
  return `${ALG}|${SIG_VERSION}|${sha}|${size}${rev}`;
}

/**
 * @param {{getKey:() => Buffer|string|null}} options
 */
function createSealSigner(options = {}) {
  const getKey = typeof options.getKey === 'function' ? options.getKey : () => null;
  const readKey = () => {
    let key = null;
    try { key = getKey(); } catch { key = null; }
    if (!key || (Buffer.isBuffer(key) ? key.length === 0 : String(key).length === 0)) return null;
    return Buffer.isBuffer(key) ? key : Buffer.from(String(key), 'utf8');
  };

  return {
    /** يرجّع الختم مع التوقيع. لو مفيش مفتاح بيرجّع الختم من غير توقيع (والحالة بتتقال). */
    sign(seal) {
      const key = readKey();
      if (!key) return { ...seal, sigVersion: 0 };
      const sig = crypto.createHmac('sha256', key).update(sealPayload(seal)).digest('base64');
      return { ...seal, alg: ALG, sigVersion: SIG_VERSION, sig };
    },
    /**
     * @returns {{ok:boolean, legacy?:boolean, reason:'ok'|'legacy'|'signature'|'no_key'}}
     */
    verify(seal) {
      const hasSig = seal && typeof seal.sig === 'string' && seal.sig.length > 0;
      if (!hasSig) return { ok: true, legacy: true, reason: 'legacy' };
      const key = readKey();
      if (!key) return { ok: false, reason: 'no_key' };
      const expected = crypto.createHmac('sha256', key).update(sealPayload(seal)).digest('base64');
      const got = String(seal.sig);
      const same = got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
      return same ? { ok: true, reason: 'ok' } : { ok: false, reason: 'signature' };
    }
  };
}

module.exports = { createSealSigner, sealPayload, ALG, SIG_VERSION };
