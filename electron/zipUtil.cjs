/**
 * Agri Plus — Pure Node Standard ZIP Writer & Reader (RFC 1951 / PKZIP)
 * Zero external dependencies. Supports UTF-8 filenames, CRC-32 verification,
 * DEFLATE/STORE compression, and Zip-Slip path traversal protection.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

// Precomputed CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

const DEFAULT_MAX_UNCOMPRESSED_TOTAL = 512 * 1024 * 1024;
/** أقصى ما يمكن أن يُفكّ في الذاكرة، أرشيفنا كان أو غيره — القارئ يحمل الأرشيف كله مفكوكاً. */
const HARD_CEILING_BYTES = 100 * 1024 * 1024 * 1024; // سقف أمان 100GB — الحاكم الفعلي مساحة القرص
const CAP_ERROR_MESSAGE = 'حجم الأرشيف المفكوك يتجاوز الحد المسموح به';
const ENTRY_LIE_MESSAGE = 'ملف النسخة غير سليم — أحد ملفاته يحمل حجماً أكبر من الحجم المعلن له';

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sanitizeZipEntryName(name) {
  const raw = String(name || '').replace(/\\/g, '/');
  if (!raw || raw.includes('\0')) {
    throw new Error('اسم ملف غير صالح داخل الأرشيف');
  }
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new Error('مسار مطلق غير آمن داخل الأرشيف (Path Traversal)');
  }
  const parts = raw.split('/');
  if (parts.some(p => p === '..' || p === '.')) {
    throw new Error('مسار غير آمن داخل الأرشيف (Path Traversal)');
  }
  return raw;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Create a standard ZIP Buffer from entries: Array<{ name: string, data: Buffer }>
 */
// Low: ZIP64 غير مدعوم قراءةً ولا كتابةً — الكاتب يرفض صراحة قبل أي رأس
// مقصوص بدل أرشيف تالف عند 4GiB أو 65535 مدخلاً.
function assertZip32(value, label) {
  if (!Number.isFinite(value) || value >= 0xFFFFFFFF) {
    const err = new Error(`حجم ${label} تجاوز حد ZIP العادي (4 جيجا) وZIP64 غير مدعوم — لم تُكتب نسخة. قسّم البيانات أو اتصل بالدعم.`);
    err.code = 'ZIP64_UNSUPPORTED';
    throw err;
  }
}
function assertZipEntryCount(entries) {
  if (!Array.isArray(entries) || entries.length > 0xFFFF) {
    const err = new Error('عدد ملفات الأرشيف تجاوز حد ZIP العادي وZIP64 غير مدعوم — لم تُكتب نسخة.');
    err.code = 'ZIP64_UNSUPPORTED';
    throw err;
  }
}


/** XLSX33-21: اسم مكرر داخل الأرشيف — آخر نسخة كانت تكسب والأولى تضيع صامتًا. */
function assertNoDuplicateZipNames(names) {
  const seen = new Set();
  for (const name of names) {
    if (seen.has(name)) throw new Error(`الأرشيف فيه ملف مكرر بنفس الاسم «${name}» — اترفض بدل ما نسخة تلغي التانية بصمت.`);
    seen.add(name);
  }
}

function buildZipBuffer(entries) {
  assertZipEntryCount(entries);
  assertNoDuplicateZipNames(entries.map((e) => sanitizeZipEntryName(e.name)));
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { dosTime, dosDate } = dosDateTime();

  for (const entry of entries) {
    const entryName = sanitizeZipEntryName(entry.name);
    const nameBuf = Buffer.from(entryName, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '');
    assertZip32(rawBuf.length, 'ملف داخل الأرشيف');
    assertZip32(offset, 'موضع داخل الأرشيف');
    if (nameBuf.length >= 0xFFFF) assertZip32(0xFFFFFFFF, 'اسم ملف داخل الأرشيف');
    const crc = crc32(rawBuf);

    let method = 0;
    let payload = rawBuf;
    if (rawBuf.length > 64) {
      const deflated = zlib.deflateRawSync(rawBuf, { level: 6 });
      if (deflated.length < rawBuf.length) {
        method = 8;
        payload = deflated;
      }
    }

    // Local file header (30 bytes + name)
    const lfh = Buffer.allocUnsafe(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);        // version needed 2.0
    lfh.writeUInt16LE(0x0800, 6);    // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);        // extra length

    localParts.push(lfh, nameBuf, payload);

    // Central directory header (46 bytes + name)
    const cdh = Buffer.allocUnsafe(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);        // version made by
    cdh.writeUInt16LE(20, 6);        // version needed
    cdh.writeUInt16LE(0x0800, 8);    // UTF-8 flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);        // extra length
    cdh.writeUInt16LE(0, 32);        // comment length
    cdh.writeUInt16LE(0, 34);        // disk number
    cdh.writeUInt16LE(0, 36);        // internal attrs
    cdh.writeUInt32LE(0, 38);        // external attrs
    cdh.writeUInt32LE(offset, 42);   // relative offset of local header

    assertZip32(payload.length, 'ملف مضغوط داخل الأرشيف');
    centralParts.push(cdh, nameBuf);
    offset += 30 + nameBuf.length + payload.length;
    assertZip32(offset, 'الأرشيف');
  }

  const centralDirBuf = Buffer.concat(centralParts);
  assertZip32(centralDirBuf.length, 'فهرس الأرشيف');
  const eocd = Buffer.allocUnsafe(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function writeZipFile(filePath, entries) {
  const buf = buildZipBuffer(entries);
  fs.writeFileSync(filePath, buf);
  // AG-P1-ص12: حاجز متانة — البايتات تُسلَّم إلى القرص قبل أن يعلن الـrename أن هذا هو الأرشيف.
  // بدونه: انقطاع بعد الـrename يترك اسماً كاملاً بمحتوى ناقص، والنسخة الوحيدة تضيع.
  try {
    const fd = fs.openSync(filePath, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } catch (syncErr) {
    // لا نُفشل التصدير (لا يضيع أرشيف المحل بسبب نداء تثبيت)، لكن الفشل لا يمرّ صامتاً:
    // تصدير يعلن أنه صمد للانقطاع ولم يصمد أسوأ من تصدير يعرف أنه لم يصمد.
    console.error('[backup-export] تعذّر تثبيت الأرشيف على القرص قبل الـrename:', filePath, '|', syncErr && syncErr.message ? syncErr.message : syncErr);
  }
  return buf.length;
}

/** CRC-32 لملف على القرص، على قطع — بلا تحميله في الذاكرة. */
function crc32File(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let crc = 0xffffffff;
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      for (let i = 0; i < n; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  } finally { fs.closeSync(fd); }
}

/** يضغط ملفاً إلى ملف آخر على قطع (تدفق)، ويردّ حجم المضغوط. */
async function deflateFileTo(srcPath, destPath) {
  // AG-P1-size: الحجم والبصمة لازم يخرجوا من نفس القراءة اللي أنتجت البيانات المضغوطة. القياس
  // السابق (`statSync` قبل الضغط) كان بيسجّل حجماً أصغر لو الملف اتغيّر في النافذة، فيطلع أرشيف
  // بحجم معلن غلط — والقارئ يرفض نسخة المحل نفسه.
  let inputSize = 0;
  let inputCrc = 0xffffffff;
  await new Promise((resolve, reject) => {
    const input = fs.createReadStream(srcPath, { highWaterMark: 1024 * 1024 });
    const output = fs.createWriteStream(destPath);
    const deflate = zlib.createDeflateRaw({ level: 6 });
    input.on('error', reject);
    output.on('error', reject);
    deflate.on('error', reject);
    output.on('finish', resolve);
    input.on('data', (chunk) => {
      inputSize += chunk.length;
      for (let k = 0; k < chunk.length; k++) inputCrc = CRC_TABLE[(inputCrc ^ chunk[k]) & 0xff] ^ (inputCrc >>> 8);
    });
    input.pipe(deflate).pipe(output);
  });
  return { deflatedSize: fs.statSync(destPath).size, inputSize, inputCrc: (inputCrc ^ 0xffffffff) >>> 0 };
}

/**
 * AG-P1-س2 (الذاكرة): كتابة أرشيف من ملفات على القرص، على قطع.
 *
 * `buildZipBuffer` يحتاج كل محتوى الأرشيف في الذاكرة. لمحل قاعدته 531 ميجابايت هذا يعني نسخة كاملة
 * من القاعدة في الـBuffer، وأخرى مضغوطة، وثالثة مشفّرة — وهي القمة التي تقتل العملية. هنا يُقرأ كل
 * ملف على قطع، يُحسب CRC-32 له في مرور أول، يُضغط إلى ملف مؤقت، ثم يُنسخ إلى الأرشيف في مرور ثالث.
 * الذاكرة المستخدمة لا تتجاوز قطعة واحدة.
 */
async function writeZipFileStreaming(filePath, entries, opts = {}) {
  assertZipEntryCount(entries);
  assertNoDuplicateZipNames(entries.map((e) => sanitizeZipEntryName(e.name)));
  const tmpDir = opts.tmpDir || path.dirname(filePath);
  const { dosTime, dosDate } = dosDateTime();
  const fd = fs.openSync(filePath, 'w');
  const centralParts = [];
  let offset = 0;
  const tmpFiles = [];
  try {
    for (const entry of entries) {
      const entryName = sanitizeZipEntryName(entry.name);
      const nameBuf = Buffer.from(entryName, 'utf8');
      let size;
      let crc;
      let sourcePath = '';
      let rawBuf = null;
      if (entry.filePath) {
        sourcePath = entry.filePath;
        size = fs.statSync(sourcePath).size;
        crc = crc32File(sourcePath);
      } else {
        rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '');
        size = rawBuf.length;
        crc = crc32(rawBuf);
      }

      let method = 0;
      let payloadPath = sourcePath;
      let payloadSize = size;
      if (entry.compress !== false && size > 64) {
        const deflatedPath = path.join(tmpDir, `.zipentry-${process.pid}-${offset}-${Math.random().toString(16).slice(2)}.deflate`);
        tmpFiles.push(deflatedPath);
        const deflated = await deflateFileTo(sourcePath || writeTemp(rawBuf, tmpDir, tmpFiles), deflatedPath);
        // AG-P1-size: المُعلن في الرأس هو ما اتقرأ فعلاً (والـCRC من نفس البايتات)، مش stat سابق.
        if (deflated.deflatedSize < deflated.inputSize) {
          method = 8;
          payloadPath = deflatedPath;
          payloadSize = deflated.deflatedSize;
          if (deflated.inputSize !== size || deflated.inputCrc !== crc) {
            size = deflated.inputSize;
            crc = deflated.inputCrc;
          }
        }
      }
      assertZip32(size, 'ملف داخل الأرشيف');
      assertZip32(payloadSize, 'ملف مضغوط داخل الأرشيف');
      assertZip32(offset, 'موضع داخل الأرشيف');
      if (nameBuf.length >= 0xFFFF) assertZip32(0xFFFFFFFF, 'اسم ملف داخل الأرشيف');
      if (!payloadPath) payloadPath = writeTemp(rawBuf, tmpDir, tmpFiles);

      const lfh = Buffer.allocUnsafe(30);
      lfh.writeUInt32LE(0x04034b50, 0);
      lfh.writeUInt16LE(20, 4);
      lfh.writeUInt16LE(0x0800, 6);
      lfh.writeUInt16LE(method, 8);
      lfh.writeUInt16LE(dosTime, 10);
      lfh.writeUInt16LE(dosDate, 12);
      lfh.writeUInt32LE(crc >>> 0, 14);
      lfh.writeUInt32LE(payloadSize, 18);
      lfh.writeUInt32LE(size, 22);
      lfh.writeUInt16LE(nameBuf.length, 26);
      lfh.writeUInt16LE(0, 28);
      fs.writeSync(fd, lfh);
      fs.writeSync(fd, nameBuf);
      const writtenBytes = copyFileIntoFd(payloadPath, fd);
      // AG-P1-size (الكاتب): الرأس بيسجّل الحجم من stat قبل القراءة. لو الملف المصدر اتغيّر في
      // النافذة دي، الأرشيف بيطلع بحجم معلن غلط — ونسخة المحل نفسه تبقى غير قابلة للاستعادة.
      // هنا الفرق بيتحوّل لرفض صريح بدل أرشيف باين سليم.
      if (writtenBytes !== payloadSize) {
        throw new Error('الملف "' + (entryName || path.basename(sourcePath)) + '" اتغيّر أثناء كتابة النسخة (المعلن '
          + payloadSize + ' بايت والمكتوب ' + writtenBytes + ') — لم تُكتب نسخة. أعد المحاولة بعد ما توقف العملية اللي بتكتب فيه.');
      }

      const cd = Buffer.allocUnsafe(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0x0800, 8);
      cd.writeUInt16LE(method, 10);
      cd.writeUInt16LE(dosTime, 12);
      cd.writeUInt16LE(dosDate, 14);
      cd.writeUInt32LE(crc >>> 0, 16);
      cd.writeUInt32LE(payloadSize, 20);
      cd.writeUInt32LE(size, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt16LE(0, 30);
      cd.writeUInt16LE(0, 32);
      cd.writeUInt16LE(0, 34);
      cd.writeUInt16LE(0, 36);
      cd.writeUInt32LE(0, 38);
      cd.writeUInt32LE(offset, 42);
      centralParts.push(cd, nameBuf);
      offset += 30 + nameBuf.length + payloadSize;
      assertZip32(offset, 'الأرشيف');
    }

    const cdBuf = Buffer.concat(centralParts);
    assertZip32(cdBuf.length, 'فهرس الأرشيف');
    fs.writeSync(fd, cdBuf);
    const eocd = Buffer.allocUnsafe(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    fs.writeSync(fd, eocd);
  } finally {
    fs.closeSync(fd);
    for (const f of tmpFiles) { try { fs.unlinkSync(f); } catch { /* ignore */ } }
  }
  try {
    const sfd = fs.openSync(filePath, 'r+');
    try { fs.fsyncSync(sfd); } finally { fs.closeSync(sfd); }
  } catch (syncErr) {
    // لا نُفشل التصدير، لكن الفشل لا يمرّ صامتاً — كما في writeZipFile.
    console.error('[backup-export] تعذّر تثبيت الأرشيف على القرص قبل الـrename:', filePath, '|', syncErr && syncErr.message ? syncErr.message : syncErr);
  }
  return fs.statSync(filePath).size;
}

function writeTemp(buf, dir, list) {
  const p = path.join(dir, `.zipentry-data-${process.pid}-${Math.random().toString(16).slice(2)}`);
  fs.writeFileSync(p, buf);
  list.push(p);
  return p;
}

function copyFileIntoFd(srcPath, destFd) {
  const inFd = fs.openSync(srcPath, 'r');
  let written = 0;
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let n;
    while ((n = fs.readSync(inFd, buf, 0, buf.length, null)) > 0) { fs.writeSync(destFd, buf, 0, n); written += n; }
  } finally { fs.closeSync(inFd); }
  return written;
}

/**
 * Parse and validate the ZIP central directory WITHOUT inflating anything.
 * Returns { entries: [{ safeName, method, expectedCrc, compSize, uncompSize, dataStart }], totalUncompressed }.
 */
/**
 * AG-P1-س2 (ب): ZIP64 صنف خطأ لا نص. كل مسار يلمس المحل (استعادة، فحص، تحقق) يعيد الجملة كما هي
 * بدل أن يلفّها في «تالف أو ليس أرشيفاً قياسياً»، فيقرأ المحل ما حدث فعلاً.
 */
function zip64Error() {
  const err = new Error('أرشيف ZIP64 غير مدعوم — لا ينتجه هذا البرنامج');
  err.code = 'ZIP64';
  return err;
}

function parseZipDirectory(buf) {
  if (buf.length < 22) {
    throw new Error('الملف تالف أو ليس أرشيف ZIP صالحاً');
  }

  // Locate End of Central Directory (EOCD)
  const minPos = Math.max(0, buf.length - 65557);
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos === -1) {
    throw new Error('ملف النسخة الاحتياطية تالف (تعذر قراءة فهرس الأرشيف)');
  }

  // AG-P1-س2 (ب): ZIP64 يُعرف من سجل موضعه (التوقيع 0x07064b50 قبل EOCD)، كما في قارئ الملف.
  // بلا هذا الفحص يقرأ القارئ الذاكرتي أرشيف ZIP64 كأنه سليم بأرقام مقصوصة.
  if (eocdPos - 20 >= 0 && buf.readUInt32LE(eocdPos - 20) === 0x07064b50) throw zip64Error();

  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);

  if (cdOffset + cdSize > eocdPos) {
    throw new Error('ملف النسخة الاحتياطية ناقص أو تالف');
  }

  const entries = [];
  let ptr = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > eocdPos || buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('بنية جدول المحتويات داخل الأرشيف تالفة');
    }
    const method = buf.readUInt16LE(ptr + 10);
    const expectedCrc = buf.readUInt32LE(ptr + 16);
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);

    const nameRaw = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    const safeName = sanitizeZipEntryName(nameRaw);

    ptr += 46 + nameLen + extraLen + commentLen;

    totalUncompressed += uncompSize;

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`رأس الملف "${safeName}" تالف داخل الأرشيف`);
    }
    const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compSize;

    if (dataEnd > buf.length) {
      throw new Error(`بيانات الملف "${safeName}" مقطوعة أو ناقصة`);
    }

    entries.push({ safeName, method, expectedCrc, compSize, uncompSize, dataStart });
  }

  assertNoDuplicateZipNames(entries.map((e) => e.safeName));
  return { entries, totalUncompressed };
}

/**
 * Inflate one directory entry and verify its declared size and CRC-32.
 *
 * AG-P1-س2: `budget` is the number of bytes still allowed for this archive. Inflation is stopped
 * the moment the produced bytes would pass it, so the bound is measured on what is actually
 * inflated and never on a size the archive declares about itself.
 */
function inflateZipEntry(buf, entry, budget = DEFAULT_MAX_UNCOMPRESSED_TOTAL, opts = {}) {
  // AG-P1-size: التسامح مع حجم معلن أصغر مربوط بثقة مثبتة (المحل أكّد إنها نسخته أو سجل
  // البرنامج يعرفها)، مش برقم سقف. الحجم الكبير مش دليل ثقة، والملف الغريب يفضل مرفوض.
  const trustSizeField = opts.trustSizeField === true;
  const compressed = buf.subarray(entry.dataStart, entry.dataStart + entry.compSize);
  // AG-P1-size: الحجم المعلن في رأس المدخل مش دليل سلامة، هو رقم كتبه الكاتب من stat قبل ما يقرا
  // الملف. لو الملف اتغيّر في النافذة دي (لقطة قاعدة بتتكمل، عملية تانية بتكتب) بيطلع أرشيف سليم
  // بحجم معلن أصغر — والقارئ كان بيرفض نسخة المحل نفسه بجملة «حجم أكبر من الحجم المعلن».
  // الحكم بقى للبصمة: المُعلن الأصغر بيمدّ الحدّ لسقف الأرشيف (لا لحد لا نهائي)، والقبول بـCRC-32.
  const declaredBound = entry.uncompSize + 1;
  const hardBudget = Math.max(1, Math.min(budget, declaredBound));
  let sizeFieldWrong = false;
  let data;
  if (entry.method === 0) {
    if (compressed.length > budget) throw new Error(CAP_ERROR_MESSAGE);
    if (compressed.length > declaredBound) {
      if (!trustSizeField) throw new Error(ENTRY_LIE_MESSAGE);
      sizeFieldWrong = true;
    }
    data = Buffer.from(compressed);
  } else if (entry.method === 8) {
    try {
      data = zlib.inflateRawSync(compressed, { maxOutputLength: hardBudget });
    } catch (e) {
      if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || e.code === 'ERR_OUT_OF_RANGE')) {
        if (declaredBound > budget) throw new Error(CAP_ERROR_MESSAGE);
        if (!trustSizeField) throw new Error(ENTRY_LIE_MESSAGE);
        try { data = zlib.inflateRawSync(compressed, { maxOutputLength: budget }); }
        catch { throw new Error(CAP_ERROR_MESSAGE); }
        sizeFieldWrong = true;
      } else {
        throw new Error('فشل فك ضغط الملف "' + entry.safeName + '" — الأرشيف تالف');
      }
    }
    if (data.length > budget) throw new Error(CAP_ERROR_MESSAGE);
  } else {
    throw new Error('طريقة ضغط غير مدعومة (' + entry.method + ') للملف "' + entry.safeName + '"');
  }

  if (!sizeFieldWrong && data.length !== entry.uncompSize) {
    throw new Error('حجم الملف "' + entry.safeName + '" لا يطابق السجل المتوقع');
  }
  const actualCrc = crc32(data);
  if (actualCrc !== entry.expectedCrc) {
    throw new Error(sizeFieldWrong
      ? ENTRY_LIE_MESSAGE
      : 'فشل التحقق من سلامة "' + entry.safeName + '" (CRC-32 غير مطابق)');
  }
  return data;
}

function inflateZipEntries(buf, dir, maxUncompressedTotalBytes, opts = {}) {
  if (dir.totalUncompressed > maxUncompressedTotalBytes) {
    throw new Error(CAP_ERROR_MESSAGE);
  }
  const out = new Map();
  let used = 0;
  assertNoDuplicateZipNames(dir.entries.map((e) => e.safeName));
  for (const entry of dir.entries) {
    const data = inflateZipEntry(buf, entry, maxUncompressedTotalBytes - used, opts);
    used += data.length;
    out.set(entry.safeName, data);
  }
  return out;
}

/**
 * Parse and validate every entry (CRC-32 + sizes + safe paths) from a ZIP Buffer or file path.
 * Returns Map<entryName, Buffer>
 */
function readZipArchive(input, maxUncompressedTotalBytes = DEFAULT_MAX_UNCOMPRESSED_TOTAL) {
  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  const dir = parseZipDirectory(buf);
  return inflateZipEntries(buf, dir, maxUncompressedTotalBytes);
}

/**
 * AG-P1-س2 (الذاكرة): فكّ ملف واحد من الأرشيف إلى ملف على القرص، بتدفق.
 *
 * `inflateZipEntry` يردّ Buffer كاملاً؛ لقاعدة 531 ميجابايت هذا هو الجدار. هنا يمرّ المفكوك على قطع
 * إلى القرص، وتُحسب البصمة وCRC-32 أثناء التدفق نفسه، ويُقطع فور تجاوز الحد (سقف الأرشيف، أو ما يعلنه
 * الملف عن نفسه زائد بايت). الذاكرة المستخدمة لا تتجاوز قطعة واحدة.
 */
async function inflateEntryToFile(buf, entry, destPath, budget = DEFAULT_MAX_UNCOMPRESSED_TOTAL, opts = {}) {
  const trustSizeField = opts.trustSizeField === true;
  const compressed = buf.subarray(entry.dataStart, entry.dataStart + entry.compSize);
  const declaredBound = entry.uncompSize + 1;
  let limit = Math.max(1, Math.min(budget, declaredBound));
  // AG-P1-size: المُعلن الأصغر بيمدّ الحدّ لسقف الأرشيف، والقرار للبصمة (نفس حكم القارئ).
  let sizeFieldWrong = false;
  const hash = crypto.createHash('sha256');
  let size = 0;
  let crc = 0xffffffff;
  const out = fs.openSync(destPath, 'w');
  try {
    if (entry.method === 0) {
      if (compressed.length > budget) throw new Error(CAP_ERROR_MESSAGE);
      if (compressed.length > declaredBound) {
      if (!trustSizeField) throw new Error(ENTRY_LIE_MESSAGE);
      sizeFieldWrong = true;
    }
      for (let i = 0; i < compressed.length; i += 4 * 1024 * 1024) {
        const chunk = compressed.subarray(i, Math.min(i + 4 * 1024 * 1024, compressed.length));
        for (let k = 0; k < chunk.length; k++) crc = CRC_TABLE[(crc ^ chunk[k]) & 0xff] ^ (crc >>> 8);
        hash.update(chunk);
        fs.writeSync(out, chunk);
        size += chunk.length;
      }
    } else if (entry.method === 8) {
      const inflater = zlib.createInflateRaw();
      const src = Buffer.from(compressed);
      await new Promise((resolve, reject) => {
        let aborted = false;
        const stop = (err) => { if (!aborted) { aborted = true; try { inflater.destroy(); } catch { /* ignore */ } reject(err); } };
        inflater.on('data', (chunk) => {
          if (aborted) return;
          size += chunk.length;
          if (size > limit) {
            if (declaredBound > budget) { stop(new Error(CAP_ERROR_MESSAGE)); return; }
            if (!trustSizeField) { stop(new Error(ENTRY_LIE_MESSAGE)); return; }
            sizeFieldWrong = true;
            limit = budget;
            if (size > limit) { stop(new Error(CAP_ERROR_MESSAGE)); return; }
          }
          for (let k = 0; k < chunk.length; k++) crc = CRC_TABLE[(crc ^ chunk[k]) & 0xff] ^ (crc >>> 8);
          hash.update(chunk);
          try { fs.writeSync(out, chunk); } catch (e) { stop(e); }
        });
        inflater.on('error', (e) => stop(new Error(`فشل فك ضغط الملف "${entry.safeName}" — الأرشيف تالف`)));
        inflater.on('end', () => { if (!aborted) resolve(); });
        inflater.end(src);
      });
    } else {
      throw new Error(`طريقة ضغط غير مدعومة (${entry.method}) للملف "${entry.safeName}"`);
    }
  } catch (e) {
    // M16: رفض/فشل = لا بقايا جزئية على القرص.
    try { fs.closeSync(out); } catch { /* ignore */ }
    try { fs.unlinkSync(destPath); } catch { /* ignore */ }
    throw e;
  }
  fs.closeSync(out);
  if (!sizeFieldWrong && size !== entry.uncompSize) { try { fs.unlinkSync(destPath); } catch { /* ignore */ } throw new Error(`حجم الملف "${entry.safeName}" لا يطابق السجل المتوقع`); }
  const actualCrc = (crc ^ 0xffffffff) >>> 0;
  if (actualCrc !== entry.expectedCrc) {
    try { fs.unlinkSync(destPath); } catch { /* ignore */ }
    throw new Error(sizeFieldWrong
      ? ENTRY_LIE_MESSAGE
      : `فشل التحقق من سلامة "${entry.safeName}" (CRC-32 غير مطابق)`);
  }
  return { size, sha256: hash.digest('hex'), path: destPath };
}

/**
 * AG-P1-س2 (الذاكرة): قراءة دليل الأرشيف من **ملف** على القرص، بلا تحميله.
 *
 * يقرأ ذيل الملف لموضع EOCD، ثم منطقة الدليل المركزية وحدها، ثم 30 بايتاً عند كل رأس محلي لمعرفة
 * طول اسمه وextra. الناتج بنفس شكل `parseZipDirectory` بالحرف. أرشيف ZIP64 يُرفض برسالة صريحة
 * بدل تخمين (ملفات هذا البرنامج لا تتجاوزه: القاعدة نفسها تُقسَّم على قطع).
 */
function parseZipDirectoryFromFile(srcPath) {
  const fd = fs.openSync(srcPath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size < 22) throw new Error('الملف تالف أو ليس أرشيف ZIP صالحاً');
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.allocUnsafe(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocdPos = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocdPos = i; break; }
    }
    if (eocdPos === -1) throw new Error('ملف النسخة الاحتياطية تالف (تعذر قراءة فهرس الأرشيف)');
    const totalEntries = tail.readUInt16LE(eocdPos + 10);
    const cdSize = tail.readUInt32LE(eocdPos + 12);
    const cdOffset = tail.readUInt32LE(eocdPos + 16);
    const eocdAbs = size - tailLen + eocdPos;
    // AG-P1-س2: ZIP64 يُعرف من سجل موضعه (التوقيع 0x07064b50 قبل EOCD)، لا من رقم.
    // أرشيف سليم فيه 65,535 مدخلاً بالضبط كان يُرفض ظلماً بهذا الفحص.
    let isZip64 = false;
    if (eocdAbs - 20 >= 0) {
      const loc = Buffer.allocUnsafe(4);
      fs.readSync(fd, loc, 0, 4, eocdAbs - 20);
      isZip64 = loc.readUInt32LE(0) === 0x07064b50;
    }
    if (isZip64) throw zip64Error();
    if (cdOffset + cdSize > eocdAbs) throw new Error('ملف النسخة الاحتياطية ناقص أو تالف');
    const cd = Buffer.allocUnsafe(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOffset);
    const entries = [];
    let totalUncompressed = 0;
    let ptr = 0;
    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > cdSize || cd.readUInt32LE(ptr) !== 0x02014b50) {
        throw new Error('بنية جدول المحتويات داخل الأرشيف تالفة');
      }
      const method = cd.readUInt16LE(ptr + 10);
      const expectedCrc = cd.readUInt32LE(ptr + 16);
      const compSize = cd.readUInt32LE(ptr + 20);
      const uncompSize = cd.readUInt32LE(ptr + 24);
      const nameLen = cd.readUInt16LE(ptr + 28);
      const extraLen = cd.readUInt16LE(ptr + 30);
      const commentLen = cd.readUInt16LE(ptr + 32);
      const localHeaderOffset = cd.readUInt32LE(ptr + 42);
      const nameRaw = cd.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
      const safeName = sanitizeZipEntryName(nameRaw);
      ptr += 46 + nameLen + extraLen + commentLen;
      totalUncompressed += uncompSize;
      const lfh = Buffer.allocUnsafe(30);
      if (localHeaderOffset + 30 > size) throw new Error(`رأس الملف "${safeName}" تالف داخل الأرشيف`);
      fs.readSync(fd, lfh, 0, 30, localHeaderOffset);
      if (lfh.readUInt32LE(0) !== 0x04034b50) throw new Error(`رأس الملف "${safeName}" تالف داخل الأرشيف`);
      const lfhNameLen = lfh.readUInt16LE(26);
      const lfhExtraLen = lfh.readUInt16LE(28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      if (dataStart + compSize > size) throw new Error(`بيانات الملف "${safeName}" مقطوعة أو ناقصة`);
      entries.push({ safeName, method, expectedCrc, compSize, uncompSize, dataStart });
    }
    assertNoDuplicateZipNames(entries.map((e) => e.safeName));
  return { entries, totalUncompressed };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * AG-P1-س2 (الذاكرة): فكّ مدخل من **ملف** أرشيف على القرص إلى ملف آخر، بالتدفق، بلا تحميل الأرشيف.
 *
 * النظير المتدفق لـ`inflateEntryToFile` حين يكون الأرشيف نفسه ملفاً (الحزمة الداخلية بعد فكّ التشفير):
 * القراءة من واصف الملف بموضع `dataStart` وطول `compSize`، ونفس الحدّين (سقف الأرشيف وما يعلنه
 * المدخل)، ونفس حساب CRC-32 والبصمة أثناء التدفق.
 */
async function inflateEntryToFileFromFile(srcPath, entry, destPath, budget = DEFAULT_MAX_UNCOMPRESSED_TOTAL, opts = {}) {
  const trustSizeField = opts.trustSizeField === true;
  const declaredBound = entry.uncompSize + 1;
  let limit = Math.max(1, Math.min(budget, declaredBound));
  // AG-P1-size: المُعلن الأصغر بيمدّ الحدّ لسقف الأرشيف، والقرار للبصمة (نفس حكم القارئ).
  let sizeFieldWrong = false;
  const hash = crypto.createHash('sha256');
  let size = 0;
  let crc = 0xffffffff;
  const inFd = fs.openSync(srcPath, 'r');
  const out = fs.openSync(destPath, 'w');
  try {
    if (entry.method === 0) {
      if (entry.compSize > budget) throw new Error(CAP_ERROR_MESSAGE);
      if (entry.compSize > declaredBound) {
        if (!trustSizeField) throw new Error(ENTRY_LIE_MESSAGE);
        sizeFieldWrong = true;
      }
      const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
      let pos = entry.dataStart;
      let remaining = entry.compSize;
      while (remaining > 0) {
        const want = Math.min(buf.length, remaining);
        const n = fs.readSync(inFd, buf, 0, want, pos);
        if (n <= 0) throw new Error(`بيانات الملف "${entry.safeName}" مقطوعة`);
        const chunk = buf.subarray(0, n);
        for (let k = 0; k < chunk.length; k++) crc = CRC_TABLE[(crc ^ chunk[k]) & 0xff] ^ (crc >>> 8);
        hash.update(chunk);
        fs.writeSync(out, chunk);
        size += chunk.length;
        pos += n;
        remaining -= n;
      }
    } else if (entry.method === 8) {
      const inflater = zlib.createInflateRaw();
      await new Promise((resolve, reject) => {
        let aborted = false;
        const stop = (err) => { if (!aborted) { aborted = true; try { inflater.destroy(); } catch { /* ignore */ } reject(err); } };
        inflater.on('data', (chunk) => {
          if (aborted) return;
          size += chunk.length;
          if (size > limit) {
            if (declaredBound > budget) { stop(new Error(CAP_ERROR_MESSAGE)); return; }
            if (!trustSizeField) { stop(new Error(ENTRY_LIE_MESSAGE)); return; }
            sizeFieldWrong = true;
            limit = budget;
            if (size > limit) { stop(new Error(CAP_ERROR_MESSAGE)); return; }
          }
          for (let k = 0; k < chunk.length; k++) crc = CRC_TABLE[(crc ^ chunk[k]) & 0xff] ^ (crc >>> 8);
          hash.update(chunk);
          try { fs.writeSync(out, chunk); } catch (e) { stop(e); }
        });
        inflater.on('error', () => stop(new Error(`فشل فك ضغط الملف "${entry.safeName}" — الأرشيف تالف`)));
        inflater.on('end', () => { if (!aborted) resolve(); });
        const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
        let pos = entry.dataStart;
        let remaining = entry.compSize;
        while (remaining > 0 && !aborted) {
          const want = Math.min(buf.length, remaining);
          const n = fs.readSync(inFd, buf, 0, want, pos);
          if (n <= 0) { stop(new Error(`بيانات الملف "${entry.safeName}" مقطوعة`)); return; }
          inflater.write(Buffer.from(buf.subarray(0, n)));
          pos += n;
          remaining -= n;
        }
        if (!aborted) inflater.end();
      });
    } else {
      throw new Error(`طريقة ضغط غير مدعومة (${entry.method}) للملف "${entry.safeName}"`);
    }
  } catch (e) {
    try { fs.closeSync(inFd); } catch { /* ignore */ }
    try { fs.closeSync(out); } catch { /* ignore */ }
    try { fs.unlinkSync(destPath); } catch { /* ignore */ }
    throw e;
  }
  fs.closeSync(inFd);
  fs.closeSync(out);
  if (!sizeFieldWrong && size !== entry.uncompSize) { try { fs.unlinkSync(destPath); } catch { /* ignore */ } throw new Error(`حجم الملف "${entry.safeName}" لا يطابق السجل المتوقع`); }
  const actualCrc = (crc ^ 0xffffffff) >>> 0;
  if (actualCrc !== entry.expectedCrc) {
    try { fs.unlinkSync(destPath); } catch { /* ignore */ }
    throw new Error(sizeFieldWrong
      ? ENTRY_LIE_MESSAGE
      : `فشل التحقق من سلامة "${entry.safeName}" (CRC-32 غير مطابق)`);
  }
  return { size, sha256: hash.digest('hex'), path: destPath };
}

/**
 * Read an archive this app wrote itself, whose size may exceed the default reader cap.
 *
 * AG-P1-س2 (الثانية): السقف المرفوع لا يُشتق من شيء يقوله الأرشيف عن نفسه. يُمنح فقط حين يمرّر
 * المستدعي `allowanceBytes` — وهو رقم يعرفه البرنامج من نفسه: حجم وبصمة ملف كتبه هو، مسجّلين عند
 * الكتابة. كل ملف آخر، أي بيان يحمل وأي حجم يعلن، يبقى عند السقف الافتراضي. والمُعلن داخل الأرشيف
 * لا يفتح شيئاً أبداً. وفي كل الحالات يُقاس المُفكَّك فعلياً، لا المُعلن، ويُقطع عند أول تجاوز.
 */
function readOwnArchive(input, opts = {}) {
  const hardCeiling = opts.hardCeiling || HARD_CEILING_BYTES;
  const wanted = typeof opts.allowanceBytes === 'number' && Number.isFinite(opts.allowanceBytes) && opts.allowanceBytes > 0
    ? opts.allowanceBytes
    : 0;
  const allowance = wanted > 0
    ? Math.min(hardCeiling, Math.max(DEFAULT_MAX_UNCOMPRESSED_TOTAL, wanted))
    : DEFAULT_MAX_UNCOMPRESSED_TOTAL;

  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  const dir = parseZipDirectory(buf);
  return inflateZipEntries(buf, dir, allowance, opts);
}

/**
 * AG-P1-س2 (الذاكرة): قراءة أرشيف كتبه البرنامج، مع فكّ مدخل واحد إلى ملف على القرص بدل الذاكرة.
 * بقية المدخلات تُفكّ كالمعتاد (البيان والتفضيلات: كيلوبايتات). المدخل المطلوب يمرّ على
 * inflateEntryToFile، ويُعاد حجمه وبصمته محسوبين أثناء التدفق نفسه ليُتحقق بهما مقابل البيان.
 */
async function readOwnArchiveStreamedEntry(input, opts = {}, entryName = '', destPath = '') {
  const hardCeiling = opts.hardCeiling || HARD_CEILING_BYTES;
  const wanted = typeof opts.allowanceBytes === 'number' && Number.isFinite(opts.allowanceBytes) && opts.allowanceBytes > 0
    ? opts.allowanceBytes
    : 0;
  const allowance = wanted > 0
    ? Math.min(hardCeiling, Math.max(DEFAULT_MAX_UNCOMPRESSED_TOTAL, wanted))
    : DEFAULT_MAX_UNCOMPRESSED_TOTAL;

  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  const dir = parseZipDirectory(buf);
  const idx = dir.entries.findIndex((e) => e.safeName === entryName);
  if (idx < 0 || !destPath) {
    return { entries: inflateZipEntries(buf, dir, allowance, opts), streamed: null };
  }
  const target = dir.entries[idx];
  const rest = {
    entries: dir.entries.filter((_, i) => i !== idx),
    totalUncompressed: dir.totalUncompressed - target.uncompSize
  };
  const entries = inflateZipEntries(buf, rest, allowance, opts);
  // M16: ميزانية تراكمية واحدة للأرشيف كله — الباقي استهلك جزءاً منها.
  let used = 0; for (const v of entries.values()) used += v.length;
  if (used > allowance) throw new Error(CAP_ERROR_MESSAGE);
  const streamed = await inflateEntryToFile(buf, target, destPath, allowance - used, opts);
  return { entries, streamed };
}

/**
 * M02/M16 (1.7.52): فكّ أرشيف من ملفه على القرص بلا تحميله كله في الذاكرة.
 * المداخل المسماة في streamEntries تُفكّ متدفقة لملفاتها، والباقي في الذاكرة بسقف لكل مدخل،
 * وكلها من ميزانية تراكمية واحدة (allowanceBytes أو الافتراضي). أي فشل ينظّف الملفات الجزئية.
 */
async function readOwnArchiveStreamedEntriesFromFile(srcPath, opts = {}, streamEntries = {}) {
  const hardCeiling = opts.hardCeiling || HARD_CEILING_BYTES;
  const wanted = typeof opts.allowanceBytes === 'number' && Number.isFinite(opts.allowanceBytes) && opts.allowanceBytes > 0 ? opts.allowanceBytes : 0;
  const allowance = wanted > 0 ? Math.min(hardCeiling, Math.max(DEFAULT_MAX_UNCOMPRESSED_TOTAL, wanted)) : DEFAULT_MAX_UNCOMPRESSED_TOTAL;
  const perEntryMemoryCap = opts.perEntryMemoryCap || 64 * 1024 * 1024;
  const memoryCap = opts.memoryCap || 128 * 1024 * 1024;
  let memoryUsed = 0;
  const dir = parseZipDirectoryFromFile(srcPath);
  if (dir.totalUncompressed > allowance && opts.trustSizeField !== true) throw new Error(CAP_ERROR_MESSAGE);
  const entries = new Map();
  const streamed = {};
  let used = 0;
  const tmpDir = opts.tmpDir || path.dirname(srcPath);
  try {
    for (const entry of dir.entries) {
      const remaining = allowance - used;
      if (remaining <= 0) throw new Error(CAP_ERROR_MESSAGE);
      const dest = streamEntries[entry.safeName];
      if (dest) {
        const res = await inflateEntryToFileFromFile(srcPath, entry, dest, remaining, opts);
        streamed[entry.safeName] = res;
        used += res.size;
      } else {
        if (entry.uncompSize > perEntryMemoryCap) throw new Error('مدخل داخل الأرشيف أكبر من حد الذاكرة المسموح لغير قاعدة البيانات: ' + entry.safeName);
        if (memoryUsed + entry.uncompSize > memoryCap) throw new Error('حجم الأرشيف المفكوك يتجاوز الحد المسموح به (مداخل ذاكرة تراكمية)');
        const tmpPath = path.join(tmpDir, 'agri-entry-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2));
        try {
          const res = await inflateEntryToFileFromFile(srcPath, entry, tmpPath, Math.min(remaining, perEntryMemoryCap), opts);
          entries.set(entry.safeName, fs.readFileSync(tmpPath));
          used += res.size; memoryUsed += res.size;
        } finally { try { fs.unlinkSync(tmpPath); } catch { /* ignore */ } }
      }
      if (used > allowance) throw new Error(CAP_ERROR_MESSAGE);
    }
  } catch (e) {
    for (const res of Object.values(streamed)) { try { fs.unlinkSync(res.path); } catch { /* ignore */ } }
    throw e;
  }
  return { entries, streamed, usedBytes: used, allowanceBytes: allowance };
}

module.exports = {
  assertZip32,
  crc32,
  sanitizeZipEntryName,
  buildZipBuffer,
  writeZipFile,
  writeZipFileStreaming,
  inflateEntryToFile,
  inflateEntryToFileFromFile,
  readOwnArchiveStreamedEntry,
  readOwnArchiveStreamedEntriesFromFile,
  inflateZipEntry,
  inflateZipEntries,
  crc32File,
  readZipArchive,
  readOwnArchive,
  HARD_CEILING_BYTES,
  parseZipDirectory,
  assertNoDuplicateZipNames,
  parseZipDirectoryFromFile,
  DEFAULT_MAX_UNCOMPRESSED_TOTAL
};
