'use strict';
/**
 * مولّد QR داخلي — بدون أي مكتبة خارجية.
 *
 * ليه مكتوب بإيدنا: زيب البرنامج بيتسلّم بدون `node_modules` جديدة، ومكتبة QR كانت هتضيف
 * تبعية إنتاج كاملة عشان ٦٠ بايت. المشفّر ده بايت-مود (0100)، إصدارات ١..١٠، تصحيح أخطاء M —
 * كفاية لعنوان + كود ربط، وبيطلع SVG/DataURL للعرض في الشاشة.
 *
 * المقارنة المرجعية: المصفوفة الناتجة بتتقارن بايت-بايت مع مكتبة Python `qrcode` (تطبيق مستقل)
 * في `tests/sync-qr-matrix.test.mjs` — نفس الإصدار ونفس الـmask. أي فرق في الترميز أو RS أو
 * الترتيب بيطلع أحمر هناك.
 */

const BLOCKS_M = {
  1: [10, [[1, 16]]],
  2: [16, [[1, 28]]],
  3: [26, [[1, 44]]],
  4: [18, [[2, 32]]],
  5: [24, [[2, 43]]],
  6: [16, [[4, 27]]],
  7: [18, [[4, 31]]],
  8: [22, [[2, 38], [2, 39]]],
  9: [22, [[3, 36], [2, 37]]],
  10: [26, [[4, 43], [1, 44]]]
};

const ECC_M_BITS = 0b00;

function dataCodewords(version) {
  const [, groups] = BLOCKS_M[version];
  return groups.reduce((sum, [n, len]) => sum + n * len, 0);
}

function byteCapacity(version) {
  const bits = dataCodewords(version) * 8;
  const headerBits = 4 + (version <= 9 ? 8 : 16);
  return Math.floor((bits - headerBits) / 8);
}

function pickVersion(byteLen) {
  for (let v = 1; v <= 10; v++) {
    if (byteLen <= byteCapacity(v)) return v;
  }
  throw new Error('qr: النص أطول من سعة الإصدار ١٠ (' + byteLen + ' بايت)');
}

// ── GF(256) وReed–Solomon ──────────────────────────────────────────────
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11D;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, degree) {
  const gen = rsGenerator(degree);
  const rem = new Array(degree).fill(0);
  for (const b of data) {
    const factor = b ^ rem[0];
    rem.shift();
    rem.push(0);
    for (let i = 0; i < degree; i++) rem[i] ^= gfMul(gen[i + 1], factor);
  }
  return rem;
}

// ── بناء البيانات ─────────────────────────────────────────────────────
function buildCodewords(text, version) {
  const bytes = Array.from(Buffer.from(text, 'utf8'));
  const capacityBytes = byteCapacity(version);
  if (bytes.length > capacityBytes) throw new Error('qr: النص أطول من سعة الإصدار ' + version);

  const bits = [];
  const push = (value, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  // منهي الرسالة: لحد ٤ أصفار، وبعدها محاذاة لبايت
  const totalBits = dataCodewords(version) * 8;
  const terminator = Math.min(4, totalBits - bits.length);
  push(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  const pad = [0xEC, 0x11];
  let padIndex = 0;
  while (codewords.length < dataCodewords(version)) codewords.push(pad[padIndex++ % 2]);
  return codewords;
}

function interleave(codewords, version) {
  const [ecLen, groups] = BLOCKS_M[version];
  const blocks = [];
  let offset = 0;
  for (const [count, len] of groups) {
    for (let i = 0; i < count; i++) {
      const data = codewords.slice(offset, offset + len);
      offset += len;
      blocks.push({ data, ec: rsRemainder(data, ecLen) });
    }
  }
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) {
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const b of blocks) out.push(b.ec[i]);
  }
  return out;
}

// ── المصفوفة ──────────────────────────────────────────────────────────
function alignmentPositions(version, size) {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
  return result;
}

function maskBit(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: throw new Error('qr: mask غير صالح ' + mask);
  }
}

function formatBits(mask) {
  const data = (ECC_M_BITS << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
  return (version << 12) | rem;
}

function buildMatrix(codewords, version, mask) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFn = (x, y, dark) => {
    modules[y][x] = !!dark;
    isFunction[y][x] = true;
  };

  // أنماط الإيجاد + الفواصل
  const drawFinder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(x, y, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // أنماط التوقيت
  for (let i = 0; i < size; i++) {
    if (!isFunction[6][i]) setFn(i, 6, i % 2 === 0);
    if (!isFunction[i][6]) setFn(6, i, i % 2 === 0);
  }

  // أنماط المحاذاة
  const align = alignmentPositions(version, size);
  for (let i = 0; i < align.length; i++) {
    for (let j = 0; j < align.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFn(align[i] + dx, align[j] + dy, dist !== 1);
        }
      }
    }
  }

  // معلومات الإصدار (٧+)
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  // معلومات القناع — الحقول تُحجز قبل وضع البيانات
  const fmt = formatBits(mask);
  for (let i = 0; i <= 5; i++) setFn(8, i, ((fmt >>> i) & 1) === 1);
  setFn(8, 7, ((fmt >>> 6) & 1) === 1);
  setFn(8, 8, ((fmt >>> 7) & 1) === 1);
  setFn(7, 8, ((fmt >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i++) setFn(14 - i, 8, ((fmt >>> i) & 1) === 1);
  for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, ((fmt >>> i) & 1) === 1);
  for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, ((fmt >>> i) & 1) === 1);
  setFn(8, size - 8, true);

  // وضع البيانات (زجزاج من تحت-يمين)
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (isFunction[y][x]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          dark = ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex++;
        }
        modules[y][x] = dark !== maskBit(mask, x, y);
      }
    }
  }
  return modules;
}

// ── اختيار القناع ─────────────────────────────────────────────────────
function penaltyScore(modules) {
  const size = modules.length;
  let score = 0;
  const finderPatterns = [
    [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0],
    [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1]
  ];
  const matchAt = (get, len, start, pattern) => {
    for (let i = 0; i < pattern.length; i++) if (get(start + i) !== pattern[i]) return false;
    return true;
  };

  for (let y = 0; y < size; y++) {
    let run = 1;
    for (let x = 1; x <= size; x++) {
      const same = x < size && modules[y][x] === modules[y][x - 1];
      if (same) {
        run++;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    for (let x = 0; x + 11 <= size; x++) {
      const get = (i) => (modules[y][x + i] ? 1 : 0);
      for (const p of finderPatterns) if (matchAt(get, size, 0, p)) { score += 40; break; }
    }
  }
  for (let x = 0; x < size; x++) {
    let run = 1;
    for (let y = 1; y <= size; y++) {
      const same = y < size && modules[y][x] === modules[y - 1][x];
      if (same) {
        run++;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    for (let y = 0; y + 11 <= size; y++) {
      const get = (i) => (modules[y + i][x] ? 1 : 0);
      for (const p of finderPatterns) if (matchAt(get, size, 0, p)) { score += 40; break; }
    }
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
    }
  }
  let dark = 0;
  for (const row of modules) for (const cell of row) if (cell) dark++;
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  score += Math.max(0, k) * 10;
  return score;
}

/**
 * @param {string} text
 * @param {{version?:number, mask?:number}} [opts] — version/mask للتثبيت (الاختبار المرجعي)
 * @returns {number[][]} مصفوفة 0/1 بحجم size×size بدون هامش
 */
function encode(text, opts = {}) {
  const value = String(text);
  const version = opts.version || pickVersion(Buffer.byteLength(value, 'utf8'));
  if (!BLOCKS_M[version]) throw new Error('qr: إصدار غير مدعوم ' + version);
  const codewords = interleave(buildCodewords(value, version), version);
  if (Number.isInteger(opts.mask)) return toBinary(buildMatrix(codewords, version, opts.mask));
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const matrix = buildMatrix(codewords, version, mask);
    const score = penaltyScore(matrix);
    if (score < bestScore) {
      bestScore = score;
      best = matrix;
    }
  }
  return toBinary(best);
}

function toBinary(modules) {
  return modules.map((row) => row.map((cell) => (cell ? 1 : 0)));
}

function toSvg(matrix, options = {}) {
  const scale = options.scale || 6;
  const border = options.border == null ? 4 : options.border;
  const size = matrix.length;
  const dim = (size + border * 2) * scale;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges">`,
    `<rect width="${dim}" height="${dim}" fill="#ffffff"/>`
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!matrix[y][x]) continue;
      parts.push(`<rect x="${(x + border) * scale}" y="${(y + border) * scale}" width="${scale}" height="${scale}" fill="#000000"/>`);
    }
  }
  parts.push('</svg>');
  return parts.join('');
}

function toDataUrl(matrix, options = {}) {
  const svg = toSvg(matrix, options);
  return 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64');
}

module.exports = {
  encode,
  toSvg,
  toDataUrl,
  byteCapacity,
  pickVersion,
  BLOCKS_M,
  // للاختبار المرجعي
  _internals: { buildCodewords, interleave, buildMatrix, formatBits, versionBits, rsRemainder, dataCodewords }
};
