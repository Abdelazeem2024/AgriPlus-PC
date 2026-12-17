'use strict';
/**
 * AGP-049 (مقاس المشرف ٣:٣٧) — «فتح روابط أوسع من الحاجة».
 *
 * المقيس على `62dc04da6520`: `open-external` كان بيرفض `http:` و`javascript:` بس، وبيفتح:
 *   • `https://localhost:5173/admin` و`https://127.0.0.1:9000/` — عناوين الجهاز نفسه (سيرفر
 *     تطوير أو خدمة محلية، والباب بيتفتح على حاجة المستخدم مش قاصده).
 *   • `https://user:pass@evil.example/x` — رابط فيه بيانات اعتماد بتتفتح وبتتبعت للمتصفح.
 *
 * القاعدة: https فقط · بلا بيانات اعتماد في الرابط · بلا منفذ غير ٤٤٣ · وبلا عنوان محلي/داخلي
 * (loopback، شبكات خاصة، link-local، `.local`). الرابط اللي مش من النوع ده بيترفض **بسبب مسمّى**.
 *
 * دالة نقية: النص مدخل، والقرار مخرج — تتقاس من غير إلكترون.
 */

const PRIVATE_V4 = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^0\./
];

function isIpLiteral(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^\[?[0-9a-f:]+\]?$/i.test(host);
}

/**
 * @param {string} rawUrl
 * @returns {{allow: boolean, reason?: string, message?: string, url?: string}}
 */
function linkDecision(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return { allow: false, reason: 'empty', message: 'رابط فاضي' };
  let parsed;
  try { parsed = new URL(raw); } catch { return { allow: false, reason: 'invalid', message: 'رابط غير صالح' }; }

  if (parsed.protocol !== 'https:') {
    return { allow: false, reason: 'protocol', message: 'رابط غير مسموح به — المسموح https فقط' };
  }
  if (parsed.username || parsed.password) {
    return { allow: false, reason: 'credentials', message: 'رابط فيه بيانات اعتماد (اسم مستخدم/كلمة سر) — مرفوض' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { allow: false, reason: 'port', message: `رابط على منفذ ${parsed.port} — المسموح ٤٤٣ فقط` };
  }
  const host = String(parsed.hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return { allow: false, reason: 'no_host', message: 'رابط بلا اسم نطاق' };
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { allow: false, reason: 'local_name', message: `رابط لعنوان محلي (${host}) — مرفوض` };
  }
  if (isIpLiteral(host)) {
    if (host === '::1' || host === '[::1]' || /^127\./.test(host) || host === '0.0.0.0') {
      return { allow: false, reason: 'loopback', message: `رابط لعنوان الجهاز نفسه (${host}) — مرفوض` };
    }
    if (PRIVATE_V4.some((re) => re.test(host))) {
      return { allow: false, reason: 'private_ip', message: `رابط لعنوان شبكة داخلية (${host}) — مرفوض` };
    }
    if (host.includes(':') || host.startsWith('fe80') || host.startsWith('fc') || host.startsWith('fd')) {
      return { allow: false, reason: 'internal_ipv6', message: `رابط لعنوان داخلي (${host}) — مرفوض` };
    }
    return { allow: false, reason: 'ip_literal', message: `رابط بعنوان IP (${host}) — استخدم اسم النطاق` };
  }
  if (!host.includes('.')) {
    return { allow: false, reason: 'bare_host', message: `رابط باسم جهاز بلا نطاق (${host}) — مرفوض` };
  }
  return { allow: true, url: parsed.toString() };
}

module.exports = { linkDecision, isIpLiteral };
