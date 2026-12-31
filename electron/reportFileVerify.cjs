/**
 * متوسط ٢٢ — تحقق بنيوي حقيقي من ملف تقرير مكتوب على القرص، لا بصمة
 * صيغة فقط: PDF لازم ترويسة إصدار و%%EOF وstartxref يشير لموضع صالح
 * و/Type /Catalog أو /Pages وصفحة واحدة على الأقل؛ وExcel (xlsx)
 * لازم ZIP بدليل مركزي سليم يحوي [Content_Types].xml وxl/workbook.xml
 * وورقة xl/worksheets/*.xml بمحتوى worksheet. ملف يبدأ %PDF/PK وباقيه
 * قمامة يُرفض — لا ✓ نجح التصدير ولا واتساب عليه.
 */
const fs = require('node:fs');
const zlib = require('node:zlib');

function verifyPdfBuffer(buf) {
  if (!buf || buf.length < 100) return { ok: false, error: 'ملف PDF صغير/فارغ — لم ينجح التصدير.' };
  const head = buf.subarray(0, 8).toString('latin1');
  if (!/^%PDF-\d\.\d/.test(head)) return { ok: false, error: 'الملف المكتوب مش PDF سليم الترويسة — لم ينجح التصدير.' };
  const tail = buf.subarray(Math.max(0, buf.length - 4096)).toString('latin1');
  const eofAt = tail.lastIndexOf('%%EOF');
  if (eofAt < 0) return { ok: false, error: 'ملف PDF ناقص (لا علامة نهاية %%EOF) — لم ينجح التصدير.' };
  const sx = /startxref\s*(\d+)\s*%%EOF/.exec(tail.slice(Math.max(0, eofAt - 64)));
  if (!sx) return { ok: false, error: 'ملف PDF بلا startxref صالح — لم ينجح التصدير.' };
  const xrefAt = Number(sx[1]);
  if (!Number.isInteger(xrefAt) || xrefAt < 0 || xrefAt >= buf.length) {
    return { ok: false, error: 'موضع xref في ملف PDF خارج الملف — لم ينجح التصدير.' };
  }
  const atXref = buf.subarray(xrefAt, Math.min(buf.length, xrefAt + 64)).toString('latin1');
  if (!(/^xref\b/.test(atXref) || /^\d+\s+\d+\s+obj\b/.test(atXref))) {
    return { ok: false, error: 'startxref في ملف PDF لا يشير لجدول xref — لم ينجح التصدير.' };
  }
  const text = buf.toString('latin1');
  if (!/\/Type\s*\/Catalog\b/.test(text) && !/\/Type\s*\/Pages\b/.test(text)) {
    return { ok: false, error: 'ملف PDF بلا كتالوج/صفحات — لم ينجح التصدير.' };
  }
  const pageCount = (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
  const countMatch = /\/Count\s+(\d+)/.exec(text);
  if (pageCount < 1 && !(countMatch && Number(countMatch[1]) >= 1)) {
    return { ok: false, error: 'ملف PDF بلا أي صفحة — لم ينجح التصدير.' };
  }
  return { ok: true, fileSize: buf.length, pages: Math.max(pageCount, countMatch ? Number(countMatch[1]) : 0) };
}

function readZipEntries(buf) {
  // دليل مركزي: سجل نهاية الدليل EOCD في آخر 64KB.
  const scanFrom = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= scanFrom; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > buf.length || total < 1 || total > 10000) return null;
  const entries = new Map();
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    entries.set(name, { method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function zipEntryText(buf, entry) {
  const p = entry.localOffset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) return null;
  const nameLen = buf.readUInt16LE(p + 26);
  const extraLen = buf.readUInt16LE(p + 28);
  const dataAt = p + 30 + nameLen + extraLen;
  const comp = buf.subarray(dataAt, dataAt + entry.compSize);
  if (comp.length !== entry.compSize) return null;
  try {
    if (entry.method === 0) return comp.toString('utf8');
    if (entry.method === 8) return zlib.inflateRawSync(comp).toString('utf8');
  } catch { return null; }
  return null;
}

function verifyXlsxBuffer(buf) {
  if (!buf || buf.length < 200) return { ok: false, error: 'ملف Excel صغير/فارغ — لم ينجح التصدير.' };
  if (!(buf[0] === 0x50 && buf[1] === 0x4b)) return { ok: false, error: 'الملف المكتوب مش Excel (xlsx) — لم ينجح التصدير.' };
  const entries = readZipEntries(buf);
  if (!entries) return { ok: false, error: 'ملف Excel تالف البنية (دليل ZIP غير سليم) — لم ينجح التصدير.' };
  for (const required of ['[Content_Types].xml', 'xl/workbook.xml']) {
    if (!entries.has(required)) return { ok: false, error: `ملف Excel ناقص (${required} غائب) — لم ينجح التصدير.` };
  }
  const sheetName = [...entries.keys()].find((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n));
  if (!sheetName) return { ok: false, error: 'ملف Excel بلا أي ورقة عمل — لم ينجح التصدير.' };
  const workbook = zipEntryText(buf, entries.get('xl/workbook.xml'));
  if (!workbook || !/<workbook[\s>]/.test(workbook) || !/<sheet[\s>]/.test(workbook)) {
    return { ok: false, error: 'مصنف Excel غير مقروء البنية — لم ينجح التصدير.' };
  }
  const sheet = zipEntryText(buf, entries.get(sheetName));
  if (!sheet || !/<worksheet[\s>]/.test(sheet)) {
    return { ok: false, error: 'ورقة Excel غير مقروءة البنية — لم ينجح التصدير.' };
  }
  const contentTypes = zipEntryText(buf, entries.get('[Content_Types].xml'));
  if (!contentTypes || !/spreadsheetml/.test(contentTypes)) {
    return { ok: false, error: 'ملف Excel لا يعلن نوع جدول بيانات — لم ينجح التصدير.' };
  }
  return { ok: true, fileSize: buf.length, sheets: [...entries.keys()].filter((n) => /^xl\/worksheets\//.test(n)).length };
}

function verifyWrittenReportFile(filePath, kind) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0) {
      return { ok: false, error: 'الملف اتكتب فاضيًا أو مش موجود — لم ينجح التصدير.' };
    }
    const buf = fs.readFileSync(filePath);
    if (buf.length !== stat.size) return { ok: false, error: 'حجم الملف المكتوب لا يطابق قراءته — لم ينجح التصدير.' };
    return kind === 'pdf' ? verifyPdfBuffer(buf) : verifyXlsxBuffer(buf);
  } catch (e) {
    return { ok: false, error: 'تعذّر التحقق من الملف المكتوب: ' + String((e && e.message) || e) };
  }
}

module.exports = { verifyWrittenReportFile, verifyPdfBuffer, verifyXlsxBuffer };
