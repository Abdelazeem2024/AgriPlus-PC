'use strict';
/**
 * اختيار عنوان الشبكة المحلية اللي السيرفر بيربط عليه.
 *
 * السيرفر **ما بيربطش على 0.0.0.0**: الربط العام بيكشف البرنامج على كل واجهة، ومنها واجهات
 * الافتراضية (VPN) والواي فاي العام. هنا بنختار عنوان واحد من شبكة المحل، وبندّي سبب صريح لو مفيش.
 */

const PRIVATE_RANK = [
  [/^192\.168\./, 0],
  [/^10\./, 1],
  [/^172\.(1[6-9]|2\d|3[01])\./, 2]
];

function rankOf(address) {
  // loopback المحقون صراحةً (internal:false) آخر مرشح — أي عنوان شبكة حقيقي يكسبه.
  if (/^127\./.test(address)) return 99;
  for (const [pattern, rank] of PRIVATE_RANK) if (pattern.test(address)) return rank;
  return 9;
}

/**
 * @param {object} interfaces نتيجة os.networkInterfaces()
 * @returns {{address:string, iface:string}|null}
 */
function pickLanAddress(interfaces) {
  const candidates = [];
  for (const [iface, list] of Object.entries(interfaces || {})) {
    for (const entry of list || []) {
      if (!entry) continue;
      if (entry.internal) continue;
      const family = entry.family;
      const isV4 = family === 'IPv4' || family === 4;
      if (!isV4) continue;
      const address = String(entry.address || '');
      if (!/^\d+\.\d+\.\d+\.\d+$/.test(address)) continue;
      // 0.0.0.0 مش عنوان جهاز (معناه «كل الواجهات»)، و169.254.* شبكة محلية تلقائية بلا موجّه.
      if (address === '0.0.0.0' || address === '255.255.255.255') continue;
      if (/^169\.254\./.test(address)) continue;
      candidates.push({ address, iface, rank: rankOf(address) });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (a.rank - b.rank) || a.iface.localeCompare(b.iface) || a.address.localeCompare(b.address));
  return { address: candidates[0].address, iface: candidates[0].iface };
}

module.exports = { pickLanAddress, rankOf };
