/**
 * إدارة ملفات الإدخال الصوتي (whisper.cpp)
 * ==========================================
 * الملف التنفيذي وملفاته المرافقة (whisper-cli.exe + ggml.dll + whisper.dll +
 * ggml-base.dll) مُضمَّنة الآن مباشرة داخل حزمة التثبيت نفسها — كل عميل
 * يحصل عليها تلقائياً بدون أي خطوة يدوية. المتبقي فقط هو تحميل ملف النموذج
 * (75 ميجا، من Hugging Face الرسمي) عند أول استخدام للمساعد الصوتي.
 *
 * كل شيء هنا محلي بالكامل بعد التحميل الأول — لا اتصال إنترنت لاحقاً أثناء
 * الاستخدام الفعلي للمساعد الذكي.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { app } = require('electron');

// المصدر الرسمي المُثبَّت (Hugging Face — نفس ناشر whisper.cpp عند التزام محدد مع SHA-256 موثّق)
const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/fb5ed9369c26eaf08392504d8446da431e0fffb9/ggml-tiny.bin';
const MODEL_SHA256 = 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21';
const MODEL_SIZE_APPROX = 77691713;
const MODEL_MIN_BYTES = 30 * 1024 * 1024;
const MODEL_MAX_BYTES = 150 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_WAV_BASE64_LEN = 14 * 1024 * 1024;
const MAX_WAV_BYTES = 10 * 1024 * 1024;

let downloadingPromise = null;

function getVoiceDir() {
  const dir = path.join(app.getPath('userData'), 'ai-voice');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getModelPath() {
  return path.join(getVoiceDir(), 'ggml-tiny.bin');
}

function getBinaryDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'whisper-bin');
  }
  return path.join(__dirname, '..', 'build', 'whisper-bin');
}

function getBinaryPath() {
  return path.join(getBinaryDir(), 'whisper-cli.exe');
}

function isVoiceReady() {
  return fs.existsSync(getModelPath()) && fs.existsSync(getBinaryPath());
}

function getStatus() {
  return {
    modelReady: fs.existsSync(getModelPath()),
    binaryReady: fs.existsSync(getBinaryPath()),
    voiceDir: getVoiceDir(),
    modelSizeApprox: MODEL_SIZE_APPROX
  };
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch { /* ignore */ }
}

function cleanupTempFiles() {
  try {
    const dir = path.join(app.getPath('userData'), 'ai-voice');
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      if ((entry.startsWith('rec-') && (entry.endsWith('.wav') || entry.endsWith('.txt'))) || entry.endsWith('.part')) {
        safeUnlink(path.join(dir, entry));
      }
    }
  } catch { /* ignore */ }
}

/**
 * تحميل آمن للنموذج مع قفل تحميل أحادي وإعادة توجيه HTTPS فقط وتحقق SHA-256 وحدود الحجم
 */
function downloadModel(onProgress) {
  if (downloadingPromise) {
    return downloadingPromise;
  }

  downloadingPromise = new Promise((resolve, reject) => {
    const dest = getModelPath();
    const tmp = dest + '.part';
    safeUnlink(tmp);

    let finished = false;
    let activeReq = null;

    const fail = (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(hardTimer);
      safeUnlink(tmp);
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const hardTimer = setTimeout(() => {
      if (activeReq) {
        try { activeReq.destroy(); } catch { /* ignore */ }
      }
      fail(new Error('انتهت مهلة تحميل النموذج الصوتي'));
    }, DOWNLOAD_TIMEOUT_MS);

    function request(rawUrl, redirectsLeft) {
      if (finished) return;
      let parsedUrl;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        fail(new Error('رابط تحميل النموذج الصوتي غير صالح'));
        return;
      }
      if (parsedUrl.protocol !== 'https:') {
        fail(new Error('مسموح بالتحميل عبر HTTPS فقط لأمان النموذج'));
        return;
      }

      const req = https.get(parsedUrl.toString(), { timeout: 60000 }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            fail(new Error('تم تجاوز الحد الأقصى لإعادة التوجيه أثناء تحميل النموذج'));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsedUrl).toString();
          request(nextUrl, redirectsLeft - 1);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          fail(new Error(`فشل التحميل — رمز الاستجابة: ${res.statusCode}`));
          return;
        }

        const headerLen = parseInt(res.headers['content-length'] || '0', 10);
        if (headerLen > MODEL_MAX_BYTES) {
          res.destroy();
          fail(new Error('حجم ملف النموذج يتجاوز الحد الأقصى المسموح به'));
          return;
        }

        const total = headerLen || MODEL_SIZE_APPROX;
        let received = 0;
        const hash = crypto.createHash('sha256');
        const fileStream = fs.createWriteStream(tmp);

        res.on('data', chunk => {
          received += chunk.length;
          if (received > MODEL_MAX_BYTES) {
            res.destroy();
            fileStream.destroy();
            fail(new Error('تجاوز التحميل الحد الأقصى المسموح به للحجم'));
            return;
          }
          hash.update(chunk);
          if (onProgress) onProgress(received, total);
        });

        res.on('error', err => {
          fileStream.destroy();
          fail(err);
        });

        fileStream.on('error', err => fail(err));

        fileStream.on('finish', () => {
          fileStream.close(() => {
            if (finished) return;
            try {
              const stat = fs.statSync(tmp);
              if (stat.size < MODEL_MIN_BYTES || stat.size > MODEL_MAX_BYTES) {
                fail(new Error('حجم النموذج المحمّل غير مطابق للمواصفات المطلوبة'));
                return;
              }
              const actualSha256 = hash.digest('hex');
              if (actualSha256 !== MODEL_SHA256) {
                fail(new Error('فشل التحقق الأمني (SHA-256) لملف النموذج الصوتي'));
                return;
              }
              fs.renameSync(tmp, dest);
              finished = true;
              clearTimeout(hardTimer);
              resolve({ success: true, path: dest, sha256: actualSha256 });
            } catch (err) {
              fail(err);
            }
          });
        });

        res.pipe(fileStream);
      });

      activeReq = req;
      req.on('timeout', () => {
        req.destroy(new Error('انقطع الاتصال أو تأخر الخادم أثناء تحميل النموذج'));
      });
      req.on('error', err => fail(err));
    }

    request(MODEL_URL, 5);
  }).finally(() => {
    downloadingPromise = null;
  });

  return downloadingPromise;
}

/** تحسين خفيف لنص التفريغ العربي في مجال المحاسبة والمبيدات */
function postProcessArabicTranscript(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\u200f|\u200e/g, '')
    .replace(/\s+/g, ' ')
    .replace(/النهار\s+ده/g, 'النهارده')
    .replace(/الاسبوع\s+اللي\s+فات/g, 'الأسبوع اللي فات')
    .replace(/الشهر\s+اللي\s+فات/g, 'الشهر اللي فات')
    .trim();
}

function validateWavBuffer(wavBase64) {
  if (typeof wavBase64 !== 'string' || !wavBase64.trim()) {
    throw new Error('لم يتم استلام بيانات صوتية صالحة');
  }
  if (wavBase64.length > MAX_WAV_BASE64_LEN) {
    throw new Error('حجم التسجيل الصوتي يتجاوز الحد الأقصى المسموح به');
  }
  const buf = Buffer.from(wavBase64, 'base64');
  if (buf.length < 44 || buf.length > MAX_WAV_BYTES) {
    throw new Error('ملف الصوت غير مكتمل أو يتجاوز الحد المسموح به');
  }
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('صيغة الملف الصوتي غير صالحة — يجب أن يكون WAV سليماً');
  }
  return buf;
}

function transcribeAudio(wavBase64) {
  return new Promise((resolve, reject) => {
    if (!isVoiceReady()) {
      reject(new Error('ملفات الصوت غير مكتملة بعد — راجع قسم الإدخال الصوتي في الإعدادات'));
      return;
    }

    let wavBuf;
    try {
      wavBuf = validateWavBuffer(wavBase64);
    } catch (e) {
      reject(e);
      return;
    }

    const dir = getVoiceDir();
    const tmpId = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const wavPath = path.join(dir, `rec-${tmpId}.wav`);
    const outBase = path.join(dir, `rec-${tmpId}`);
    const txtPath = outBase + '.txt';

    try {
      fs.writeFileSync(wavPath, wavBuf);
    } catch (e) {
      reject(e);
      return;
    }

    const args = ['-m', getModelPath(), '-f', wavPath, '-otxt', '-of', outBase, '-l', 'ar', '-nt'];

    execFile(getBinaryPath(), args, { timeout: 60000 }, (error) => {
      const cleanup = () => {
        safeUnlink(wavPath);
        safeUnlink(txtPath);
      };
      if (error) {
        cleanup();
        reject(new Error('تعذّر تشغيل محرك التعرّف على الصوت: ' + error.message));
        return;
      }
      try {
        const text = postProcessArabicTranscript(fs.readFileSync(txtPath, 'utf8'));
        cleanup();
        resolve(text);
      } catch {
        cleanup();
        reject(new Error('تعذّر قراءة نتيجة التفريغ الصوتي'));
      }
    });
  });
}

module.exports = {
  getVoiceDir,
  getModelPath,
  getBinaryPath,
  isVoiceReady,
  getStatus,
  downloadModel,
  transcribeAudio,
  cleanupTempFiles,
  validateWavBuffer,
  postProcessArabicTranscript
};
