'use strict';
/**
 * Band A (1.7.54): تدفق JSON بلا مكتبات جديدة.
 *
 * القارئ يمشي على ملف JSON من القرص بمقاطع صغيرة (StringDecoder، فحدود
 * المقاطع لا تقطع حرفًا عربيًا ولا تسلسل هروب)، ويُسلّم صفوف الأقسام
 * المعروفة صفًا صفًا لمعالج المستدعي، فلا يحمل الملف كله — ولا قسمًا
 * كاملًا — في الذاكرة أبدًا. القيم الصغيرة (إعدادات/ترخيص/بيانات وصفية)
 * تُبنى كاملة بسقف حجم مسمّى، وقسم مجهول ضخم يُرفض بالاسم بدل أن
 * يُبتلع بصمت أو يقتل العملية.
 *
 * دلالات JSON.parse محفوظة: BOM، pretty/compact، الهروب بما فيه
 * \uXXXX وأزواج surrogate، الأرقام بنفس قراءة Number، المفتاح المكرر
 * داخل الصف آخر قيمة تفوز، و`__proto__` خاصية عادية لا تلوّث النموذج.
 * مفتاح مكرر في المستوى الأعلى يُرفض بالاسم: قسم مكرر يعني صفوفًا
 * مضاعفة لو قُبل، وملف التصدير الحقيقي لا يكرر قسمًا أبدًا.
 */
const fs = require('fs');
const crypto = require('crypto');
const { StringDecoder } = require('string_decoder');

class JsonStreamError extends Error {
  constructor(code, message, extra) {
    super(message);
    this.name = 'JsonStreamError';
    this.code = code;
    if (extra && typeof extra === 'object') Object.assign(this, extra);
  }
}

/** نفس الشكل القانوني الذي تحسب به بصمة التصدير القديمة (v1). */
function stableStringify(v) {
  if (v === undefined || typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map((x) => { const r = stableStringify(x); return r === undefined ? 'null' : r; }).join(',') + ']';
  const parts = [];
  for (const k of Object.keys(v).sort()) {
    const r = stableStringify(v[k]);
    if (r !== undefined) parts.push(JSON.stringify(k) + ':' + r);
  }
  return '{' + parts.join(',') + '}';
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/**
 * بصمة قسم واحد تُحسب أثناء التدفق: للقوائم sha256 للنص القانوني
 * `[صف,صف,...]`، وللقيمة sha256 لنصها القانوني. نفس التعريف في
 * التصدير والاستيراد، فالبصمة تثبت المحتوى لا شكل الملف.
 */
function createSectionDigest() {
  const hash = crypto.createHash('sha256');
  let count = 0;
  let started = false;
  return {
    addRow(row) {
      if (!started) { hash.update('[', 'utf8'); started = true; }
      if (count > 0) hash.update(',', 'utf8');
      hash.update(stableStringify(row === undefined ? null : row), 'utf8');
      count += 1;
    },
    addRowText(text) {
      if (!started) { hash.update('[', 'utf8'); started = true; }
      if (count > 0) hash.update(',', 'utf8');
      hash.update(text, 'utf8');
      count += 1;
    },
    addValueText(text) {
      hash.update(text, 'utf8');
      count = 1;
      started = true;
    },
    addValue(value) {
      hash.update(stableStringify(value === undefined ? null : value), 'utf8');
      count = 1;
      started = true;
    },
    finishArray() {
      if (!started) { hash.update('[]', 'utf8'); started = true; }
      else hash.update(']', 'utf8');
      return hash.digest('hex');
    },
    finishValue() {
      return hash.digest('hex');
    },
    get count() { return count; }
  };
}

/** مصدر مقاطع من ملف: قراءة متزامنة بمقاطع، وفك UTF-8 عبر الحدود. */
function fileChunkSource(filePath, chunkBytes) {
  const size = Math.max(1024, Math.min(4 * 1024 * 1024, Number(chunkBytes) || 1024 * 1024));
  const fd = fs.openSync(filePath, 'r');
  const decoder = new StringDecoder('utf8');
  const buffer = Buffer.allocUnsafe(size);
  let closed = false;
  return {
    readChunk() {
      if (closed) return null;
      const n = fs.readSync(fd, buffer, 0, size, null);
      if (n <= 0) {
        const tail = decoder.end();
        return tail ? tail : null;
      }
      return decoder.write(buffer.subarray(0, n));
    },
    close() {
      if (!closed) { closed = true; try { fs.closeSync(fd); } catch { /* أُغلق */ } }
    }
  };
}

/** مصدر مقاطع من قائمة نصوص — للاختبارات وحدود المقاطع المصنوعة. */
function chunksSource(chunks) {
  let i = 0;
  return {
    readChunk() { return i < chunks.length ? String(chunks[i++]) : null; },
    close() {}
  };
}

const STRING_STOP_RE = /["\\]/g;

class Parser {
  constructor(source, options) {
    this.source = source;
    this.buf = '';
    this.pos = 0;
    this.eof = false;
    this.totalRead = 0;
    this.maxDepth = Math.max(8, Number(options && options.maxDepth) || 200);
    this.budget = null; // {limit, start, label}
  }

  consumed() {
    return this.totalRead - (this.buf.length - this.pos);
  }

  checkBudget() {
    if (this.budget && this.consumed() - this.budget.start > this.budget.limit) {
      throw new JsonStreamError('TOO_LARGE',
        `قسم «${this.budget.label}» أكبر من حد القراءة الآمن (${Math.round(this.budget.limit / (1024 * 1024))} ميجا للصف/القيمة الواحدة) — لم يُستورد شيء.`,
        { section: this.budget.label });
    }
  }

  refill() {
    if (this.eof) return false;
    if (this.pos > 0) { this.buf = this.buf.slice(this.pos); this.pos = 0; }
    const chunk = this.source.readChunk();
    if (chunk === null || chunk === undefined) { this.eof = true; return false; }
    if (chunk === '') return this.refill();
    this.buf += chunk;
    this.totalRead += chunk.length;
    return true;
  }

  /** يضمن وجود حرف عند pos إن بقي في الملف شيء. */
  ensure() {
    while (this.pos >= this.buf.length && !this.eof) this.refill();
    return this.pos < this.buf.length;
  }

  peek() {
    return this.ensure() ? this.buf[this.pos] : '';
  }

  fail(message) {
    throw new JsonStreamError('INVALID_JSON', message || 'ملف JSON غير صالح أو تالف');
  }

  skipWs() {
    for (;;) {
      while (this.pos < this.buf.length) {
        const c = this.buf[this.pos];
        if (c === ' ' || c === '\t' || c === '\n' || c === '\r') this.pos += 1;
        else return;
      }
      if (!this.refill()) return;
    }
  }

  expect(ch) {
    this.skipWs();
    if (this.peek() !== ch) this.fail();
    this.pos += 1;
  }

  parseString() {
    // pos على علامة الاقتباس الافتتاحية
    this.pos += 1;
    const parts = [];
    for (;;) {
      if (!this.ensure()) this.fail();
      const buf = this.buf;
      const start = this.pos;
      // U04: مسح واحد لأقرب اقتباس/هروب — indexOf منفصل للهروب كان يمسح
      // باقي المقطع كله لكل نص بلا هروب (تربيعي داخل المقطع).
      STRING_STOP_RE.lastIndex = start;
      const stopMatch = STRING_STOP_RE.exec(buf);
      let stop = -1;
      let isQuote = false;
      if (stopMatch) { stop = stopMatch.index; isQuote = stopMatch[0] === '"'; }
      if (stop === -1) {
        const segment = buf.slice(start);
        if (/[\u0000-\u001f]/.test(segment)) this.fail();
        parts.push(segment);
        this.pos = buf.length;
        this.checkBudget();
        if (!this.refill()) this.fail();
        continue;
      }
      const segment = buf.slice(start, stop);
      if (/[\u0000-\u001f]/.test(segment)) this.fail();
      parts.push(segment);
      this.pos = stop;
      if (isQuote) { this.pos += 1; return parts.join(''); }
      // هروب: نحتاج حرفين على الأقل في المخزن
      while (this.buf.length - this.pos < 2 && !this.eof) {
        const keep = this.pos;
        if (!this.refill()) break;
        void keep;
      }
      if (this.buf.length - this.pos < 2) this.fail();
      const esc = this.buf[this.pos + 1];
      const simple = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (Object.prototype.hasOwnProperty.call(simple, esc)) {
        parts.push(simple[esc]);
        this.pos += 2;
        continue;
      }
      if (esc === 'u') {
        while (this.buf.length - this.pos < 6 && !this.eof) this.refill();
        const hex = this.buf.slice(this.pos + 2, this.pos + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail();
        parts.push(String.fromCharCode(parseInt(hex, 16)));
        this.pos += 6;
        continue;
      }
      this.fail();
    }
  }

  parseNumber() {
    let token = '';
    for (;;) {
      const buf = this.buf;
      let i = this.pos;
      while (i < buf.length) {
        const c = buf[i];
        if ((c >= '0' && c <= '9') || c === '-' || c === '+' || c === '.' || c === 'e' || c === 'E') i += 1;
        else break;
      }
      token += buf.slice(this.pos, i);
      this.pos = i;
      if (i < buf.length || this.eof) break;
      if (!this.refill()) break;
    }
    if (!/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(token)) this.fail();
    return Number(token);
  }

  parseLiteral(word, value) {
    while (this.buf.length - this.pos < word.length && !this.eof) this.refill();
    if (this.buf.slice(this.pos, this.pos + word.length) !== word) this.fail();
    this.pos += word.length;
    return value;
  }

  parseValue(depth) {
    if (depth > this.maxDepth) {
      throw new JsonStreamError('TOO_DEEP', 'ملف JSON متداخل بعمق غير طبيعي — لم يُستورد شيء.');
    }
    this.checkBudget();
    this.skipWs();
    const c = this.peek();
    if (c === '{') {
      this.pos += 1;
      const obj = {};
      this.skipWs();
      if (this.peek() === '}') { this.pos += 1; return obj; }
      for (;;) {
        this.skipWs();
        if (this.peek() !== '"') this.fail();
        const key = this.parseString();
        this.expect(':');
        const value = this.parseValue(depth + 1);
        if (key === '__proto__') {
          Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true });
        } else {
          obj[key] = value;
        }
        this.checkBudget();
        this.skipWs();
        const sep = this.peek();
        if (sep === ',') { this.pos += 1; continue; }
        if (sep === '}') { this.pos += 1; return obj; }
        this.fail();
      }
    }
    if (c === '[') {
      this.pos += 1;
      const arr = [];
      this.skipWs();
      if (this.peek() === ']') { this.pos += 1; return arr; }
      for (;;) {
        arr.push(this.parseValue(depth + 1));
        this.checkBudget();
        this.skipWs();
        const sep = this.peek();
        if (sep === ',') { this.pos += 1; continue; }
        if (sep === ']') { this.pos += 1; return arr; }
        this.fail();
      }
    }
    if (c === '"') return this.parseString();
    if (c === 't') return this.parseLiteral('true', true);
    if (c === 'f') return this.parseLiteral('false', false);
    if (c === 'n') return this.parseLiteral('null', null);
    if (c === '-' || (c >= '0' && c <= '9')) return this.parseNumber();
    this.fail();
    return null;
  }

  /** قائمة قسم: كل عنصر يُسلَّم فور قراءته ولا يُحتفظ به هنا. */
  parseRowArray(section, onRow, maxRowChars) {
    this.skipWs();
    if (this.peek() !== '[') {
      throw new JsonStreamError('SECTION_NOT_ARRAY', `ملف غير صالح — قائمة (${section}) مفقودة أو غير صحيحة`, { section });
    }
    this.pos += 1;
    let count = 0;
    this.skipWs();
    if (this.peek() === ']') { this.pos += 1; return 0; }
    for (;;) {
      this.budget = { limit: maxRowChars, start: this.consumed(), label: section };
      let row;
      try { row = this.parseValue(1); } finally { this.budget = null; }
      onRow(section, row, count);
      count += 1;
      this.skipWs();
      const sep = this.peek();
      if (sep === ',') { this.pos += 1; continue; }
      if (sep === ']') { this.pos += 1; return count; }
      this.fail();
    }
  }
}

/**
 * يقرأ كائنًا علويًا واحدًا بالتدفق.
 * handlers: { arraySections:Set|Array, nestedArraySections:Set|Array,
 *   onRow(section,row,index), onValue(key,value),
 *   onNestedTable(parent,table,count), maxRowChars, maxValueChars, maxDepth }
 * يرجع { keys, sections: {key:{kind,count,tables?}} }
 */
function parseTopLevelJson(source, handlers) {
  const h = handlers || {};
  const arraySections = new Set(h.arraySections || []);
  const nestedSections = new Set(h.nestedArraySections || []);
  const maxRowChars = Math.max(1024, Number(h.maxRowChars) || 64 * 1024 * 1024);
  const maxValueChars = Math.max(1024, Number(h.maxValueChars) || 32 * 1024 * 1024);
  const parser = new Parser(source, h);
  const keys = [];
  const seen = new Set();
  const sections = {};
  try {
    // BOM واحد في أول الملف فقط
    if (parser.peek() === '\uFEFF') parser.pos += 1;
    parser.skipWs();
    if (parser.peek() !== '{') parser.fail('ملف غير صالح — البنية الأساسية مفقودة');
    parser.pos += 1;
    parser.skipWs();
    if (parser.peek() === '}') {
      parser.pos += 1;
    } else {
      for (;;) {
        parser.skipWs();
        if (parser.peek() !== '"') parser.fail();
        const key = parser.parseString();
        if (seen.has(key)) {
          throw new JsonStreamError('DUPLICATE_SECTION',
            `الملف فيه قسم مكرر «${key}» — لم يُستورد شيء وبياناتك كما هي.`, { section: key });
        }
        seen.add(key);
        keys.push(key);
        parser.expect(':');
        parser.skipWs();
        if (h.streamUnknownArrays === true && !arraySections.has(key)
          && !nestedSections.has(key) && parser.peek() === '[') {
          // قائمة كيانات مستقبلية مجهولة: تُبث صفًا صفًا كأي قسم معروف،
          // فلا تُحمَّل كاملة في الذاكرة ولا تسقط عند الحفظ المحفوظ.
          const count = parser.parseRowArray(key, h.onRow || (() => {}), maxRowChars);
          sections[key] = { kind: 'array', count };
        } else if (arraySections.has(key)) {
          const count = parser.parseRowArray(key, h.onRow || (() => {}), maxRowChars);
          sections[key] = { kind: 'array', count };
        } else if (nestedSections.has(key) && parser.peek() === '{') {
          parser.pos += 1;
          const tables = {};
          let total = 0;
          parser.skipWs();
          if (parser.peek() === '}') {
            parser.pos += 1;
          } else {
            for (;;) {
              parser.skipWs();
              if (parser.peek() !== '"') parser.fail();
              const table = parser.parseString();
              if (Object.prototype.hasOwnProperty.call(tables, table)) {
                throw new JsonStreamError('DUPLICATE_SECTION',
                  `الملف فيه قسم مكرر «${key}.${table}» — لم يُستورد شيء وبياناتك كما هي.`,
                  { section: key + '.' + table });
              }
              parser.expect(':');
              const count = parser.parseRowArray(key + '.' + table, h.onRow || (() => {}), maxRowChars);
              tables[table] = count;
              total += count;
              if (h.onNestedTable) h.onNestedTable(key, table, count);
              parser.skipWs();
              const sep = parser.peek();
              if (sep === ',') { parser.pos += 1; continue; }
              if (sep === '}') { parser.pos += 1; break; }
              parser.fail();
            }
          }
          sections[key] = { kind: 'nested', count: total, tables };
        } else {
          parser.budget = { limit: maxValueChars, start: parser.consumed(), label: key };
          let value;
          try { value = parser.parseValue(0); } finally { parser.budget = null; }
          sections[key] = { kind: 'value', count: Array.isArray(value) ? value.length : 1 };
          if (h.onValue) h.onValue(key, value);
        }
        parser.skipWs();
        const sep = parser.peek();
        if (sep === ',') { parser.pos += 1; continue; }
        if (sep === '}') { parser.pos += 1; break; }
        parser.fail();
      }
    }
    parser.skipWs();
    if (parser.ensure()) parser.fail();
    return { keys, sections };
  } finally {
    if (source && typeof source.close === 'function') source.close();
  }
}

module.exports = {
  JsonStreamError,
  stableStringify,
  sha256Hex,
  createSectionDigest,
  fileChunkSource,
  chunksSource,
  parseTopLevelJson
};
