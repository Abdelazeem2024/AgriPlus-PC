#!/usr/bin/env node
/**
 * توقيع ملف إعلانات الشركة لنسخة الكمبيوتر — يُشغَّل على جهاز صاحب الشركة فقط.
 * المفتاح الخاص لا يغادر جهازه أبداً (لا GitHub ولا غيره).
 *
 * الاستعمال:
 *   node tools/sign-announcements.mjs <announcements-input.json> <private-key-hex.txt> <out.json>
 *
 * ملف الإدخال: { "announcements": [{ "id": "...", "title": "...", "body": "...",
 *   "date": "2026-12-18", "imageUrl": "https://..." }] }
 * imageUrl اختياري، ولازم https، وجزء من الحمولة الموقّعة (تبديله بيكسر التوقيع).
 * الصيغة والحمولة القانونية نفس src/lib/announcements.ts بالحرف:
 *   { announcements: [...], signature: hex } والتوقيع على JSON قانوني
 *   (مفاتيح مرتبة، وimageUrl بيتدخل بس لو موجود فالملفات القديمة تفضل صالحة).
 * توليد زوج مفاتيح مرة واحدة: node tools/sign-announcements.mjs --keygen
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

function keypairFromSeed(seedHex) {
  const seed = Buffer.from(String(seedHex).trim(), 'hex');
  if (seed.length !== 32) throw new Error('المفتاح الخاص لازم 64 حرف hex');
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const priv = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const pubDer = crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' });
  const pubHex = Buffer.from(pubDer).subarray(-32).toString('hex');
  return { priv, pubHex };
}

export function canonicalAnnouncements(list, meta) {
  const norm = (list || []).map(a => {
    const item = {
      body: String(a.body || ''),
      date: String(a.date || ''),
      id: String(a.id || ''),
      title: String(a.title || '')
    };
    if (a.imageUrl) item.imageUrl = String(a.imageUrl);
    if (a.expiresAt) item.expiresAt = String(a.expiresAt);
    return item;
  });
  if (meta && (meta.seq !== undefined || meta.expiresAt)) {
    return JSON.stringify({
      announcements: norm,
      ...(meta.expiresAt ? { expiresAt: String(meta.expiresAt) } : {}),
      ...(meta.seq !== undefined ? { seq: Number(meta.seq) } : {})
    });
  }
  return JSON.stringify(norm);
}

export function signAnnouncements(list, seedHex, meta) {
  const seenIds = new Set();
  const announcements = (list || []).map(i => {
    const item = {
      id: String(i.id ?? ''), title: String(i.title ?? ''),
      body: String(i.body || ''), date: String(i.date || '')
    };
    if (!item.id || item.id.length > 80) throw new Error('id الإعلان لازم يكون موجود وأقل من 80 حرف');
    if (!item.title || item.title.length > 200) throw new Error('عنوان الإعلان لازم يكون موجود وأقل من 200 حرف');
    if (item.body.length > 2000) throw new Error('نص الإعلان أطول من 2000 حرف');
    if (item.date.length > 40) throw new Error('تاريخ الإعلان أطول من 40 حرف');
    if (seenIds.has(item.id)) throw new Error('id إعلان مكرر: ' + item.id);
    seenIds.add(item.id);
    if (i.expiresAt) item.expiresAt = String(i.expiresAt);
    if (i.imageUrl) {
      const imageUrl = String(i.imageUrl);
      if (!/^https:\/\/abdelazeem2024\.github\.io\/[^\s|]+$/i.test(imageUrl) || imageUrl.length > 500) {
        throw new Error('imageUrl لازم رابط https صالح: ' + imageUrl);
      }
      item.imageUrl = imageUrl;
    }
    return item;
  });
  const { priv, pubHex } = keypairFromSeed(seedHex);
  const cleanMeta = meta && (meta.seq !== undefined || meta.expiresAt)
    ? { ...(meta.expiresAt ? { expiresAt: String(meta.expiresAt) } : {}), ...(meta.seq !== undefined ? { seq: Number(meta.seq) } : {}) }
    : undefined;
  if (cleanMeta && cleanMeta.seq !== undefined && (!Number.isSafeInteger(cleanMeta.seq) || cleanMeta.seq <= 0)) {
    throw new Error('seq الإعلانات لازم عدد صحيح موجب يزيد كل نشر');
  }
  const signature = crypto.sign(null, Buffer.from(canonicalAnnouncements(announcements, cleanMeta), 'utf8'), priv).toString('hex');
  return { file: { announcements, ...(cleanMeta || {}), signature }, pubHex };
}

const isMain = process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href;
if (isMain) {
  if (process.argv[2] === '--keygen') {
    const seed = crypto.randomBytes(32).toString('hex');
    const { pubHex } = keypairFromSeed(seed);
    console.log('المفتاح الخاص (احفظه عندك في مكانين آمنين، لا يُرفع أبداً):');
    console.log(seed);
    console.log('المفتاح العام (لمتغير AGRI_ANNOUNCE_PUBKEY_HEX وقت البناء):');
    console.log(pubHex);
    process.exit(0);
  }
  const [inputPath, keyPath, outPath] = process.argv.slice(2);
  if (!inputPath || !keyPath || !outPath) {
    console.error('الاستعمال: node tools/sign-announcements.mjs <input.json> <private-key.txt> <out.json>');
    process.exit(2);
  }
  const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  if (!Number.isSafeInteger(input.seq) || input.seq <= 0) {
    console.error('ملف الإدخال لازم يحمل seq عددًا صحيحًا موجبًا يزيد كل نشر (منع إعادة ملف قديم)');
    process.exit(2);
  }
  const { file, pubHex } = signAnnouncements(input.announcements || input.items || [], fs.readFileSync(keyPath, 'utf8'),
    { seq: input.seq, ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}) });
  fs.writeFileSync(outPath, JSON.stringify(file, null, 2) + '\n');
  console.log('اتكتب: ' + outPath);
  console.log('المفتاح العام المقابل: ' + pubHex);
}
