/** إعلانات صاحب الشركة (N4): بيان موقّع Ed25519 من مستودع مستقل.
 * الرابط والمفتاح العام متغيرا بناء؛ غيابهما يعطّل الإعلانات فقط.
 * الصيغة: { announcements: [{id,title,body,date,imageUrl?}], signature: hex }
 * imageUrl اختياري https فقط (نفس قاعدة الهاتف)، وجزء من الحمولة الموقّعة:
 * تبديل الصورة بيكسر التوقيع، وملف قديم بلا صورة بيتحقق بتوقيعه زي ما هو.
 * التوقيع على JSON قانوني لقائمة الإعلانات (مفاتيح مرتبة). */

declare const __AGRI_ANNOUNCE_URL__: string;
declare const __AGRI_ANNOUNCE_PUBKEY_HEX__: string;

export type Announcement = { id: string; title: string; body: string; date: string; imageUrl?: string; expiresAt?: string };
export type AnnouncementMeta = { seq?: number; expiresAt?: string };

export function announceConfig(): { url: string; pubkeyHex: string } {
  const url = typeof __AGRI_ANNOUNCE_URL__ !== 'undefined' ? String(__AGRI_ANNOUNCE_URL__ || '') : '';
  const pubkeyHex = typeof __AGRI_ANNOUNCE_PUBKEY_HEX__ !== 'undefined' ? String(__AGRI_ANNOUNCE_PUBKEY_HEX__ || '') : '';
  return { url: url.trim(), pubkeyHex: pubkeyHex.trim() };
}

export function announcementsEnabled(): boolean {
  const { url, pubkeyHex } = announceConfig();
  return /^https:\/\//.test(url) && /^[0-9a-fA-F]{64}$/.test(pubkeyHex);
}

export function isValidAnnouncementImageUrl(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= 500
    && /^https:\/\/abdelazeem2024\.github\.io\/[^\s|]+$/i.test(value);
}

export function canonicalAnnouncements(list: Announcement[], meta?: AnnouncementMeta): string {
  const norm = (list || []).map(a => {
    const item: Record<string, string> = {
      body: String(a.body || ''),
      date: String(a.date || ''),
      id: String(a.id || ''),
      title: String(a.title || '')
    };
    // بيتدخل بس لو موجود، فتوقيع ملف قديم بلا صورة يفضل صالح.
    if (a.imageUrl) item.imageUrl = String(a.imageUrl);
    if (a.expiresAt) item.expiresAt = String(a.expiresAt);
    return item;
  });
  // منخفض ٣٤: التسلسل والانتهاء داخل التوقيع نفسه — إعادة ملف قديم موقّع
  // لا تمرّ، وتبديل seq/expiresAt يكسر التوقيع. بلا meta = صيغة قديمة حرفيًا.
  if (meta && (meta.seq !== undefined || meta.expiresAt)) {
    return JSON.stringify({
      announcements: norm,
      ...(meta.expiresAt ? { expiresAt: String(meta.expiresAt) } : {}),
      ...(meta.seq !== undefined ? { seq: Number(meta.seq) } : {})
    });
  }
  return JSON.stringify(norm);
}

const SEQ_KEY = 'agri-announce-seq-v1';
export function storedAnnouncementSeq(): { seq: number; hash: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(SEQ_KEY) || 'null');
    if (raw && Number.isSafeInteger(raw.seq) && raw.seq > 0) return { seq: raw.seq, hash: String(raw.hash || '') };
  } catch { /* تخزين غير متاح */ }
  return { seq: 0, hash: '' };
}

/** قرار قبول حمولة موقّعة: تسلسل لا يرجع، نفس التسلسل بمحتوى آخر مرفوض،
 *  منتهي الصلاحية مرفوض/مصفّى، وملف قديم بلا تسلسل لا يمر بعد رؤية تسلسل
 *  (منع الرجوع) ولا بعد ٩٠ يومًا من تاريخه (حدّ لإعادة القديم). */
export function acceptAnnouncements(
  list: Announcement[], meta: AnnouncementMeta | undefined,
  stored: { seq: number; hash: string }, today: string
): { ok: boolean; reason: string; list: Announcement[] } {
  // تسلسل حاضر لكن تالف (كسري/سالب/صفر) لا ينزل لصيغة قديمة قابلة للإعادة.
  if (meta && meta.seq !== undefined && !(Number.isSafeInteger(meta.seq) && Number(meta.seq) > 0)) {
    return { ok: false, reason: 'bad-seq', list: [] };
  }
  const validDay = (v: unknown) => {
    const s = String(v || '').slice(0, 10);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? s : '';
  };
  if (meta && meta.expiresAt && !validDay(meta.expiresAt)) {
    return { ok: false, reason: 'bad-expiry', list: [] };
  }
  const seq = meta && Number.isSafeInteger(meta.seq) && Number(meta.seq) > 0 ? Number(meta.seq) : 0;
  if (meta && meta.expiresAt && String(meta.expiresAt).slice(0, 10) < today) {
    return { ok: false, reason: 'expired', list: [] };
  }
  if (seq && seq < stored.seq) return { ok: false, reason: 'replay-old-seq', list: [] };
  if (!seq && stored.seq > 0) return { ok: false, reason: 'downgrade-no-seq', list: [] };
  const hash = canonicalAnnouncements(list, meta);
  if (seq && seq === stored.seq && stored.hash && stored.hash !== hash) {
    return { ok: false, reason: 'same-seq-different-content', list: [] };
  }
  const cutoff = new Date(today + 'T00:00:00'); cutoff.setDate(cutoff.getDate() - 90);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const fresh = (list || []).filter(a => {
    if (a.expiresAt && (!validDay(a.expiresAt) || String(a.expiresAt).slice(0, 10) < today)) return false;
    // قديم بلا تسلسل وبلا تاريخ صالح/بتاريخ مستقبلي = إعادة لا تنتهي، فيُصفّى.
    if (!seq && (!validDay(a.date) || String(a.date).slice(0, 10) < cutoffStr || String(a.date).slice(0, 10) > today)) return false;
    return true;
  });
  return { ok: true, reason: seq ? 'seq' : 'legacy-bounded', list: fresh };
}

export function rememberAnnouncementSeq(list: Announcement[], meta: AnnouncementMeta | undefined): void {
  const seq = meta && Number.isSafeInteger(meta.seq) && Number(meta.seq) > 0 ? Number(meta.seq) : 0;
  if (!seq) return;
  try {
    localStorage.setItem(SEQ_KEY, JSON.stringify({ seq, hash: canonicalAnnouncements(list, meta) }));
  } catch { /* ignore */ }
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function verifyAnnouncements(
  list: Announcement[],
  signatureHex: string,
  pubkeyHex: string,
  meta?: AnnouncementMeta
): Promise<boolean> {
  try {
    if (!/^[0-9a-fA-F]{128}$/.test(String(signatureHex || '').trim())) return false;
    if (!/^[0-9a-fA-F]{64}$/.test(String(pubkeyHex || '').trim())) return false;
    const subtle = (globalThis.crypto && globalThis.crypto.subtle) as SubtleCrypto | undefined;
    if (!subtle) return false;
    const key = await subtle.importKey('raw', hexToBytes(pubkeyHex) as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    const msg = new TextEncoder().encode(canonicalAnnouncements(list, meta));
    return await subtle.verify({ name: 'Ed25519' }, key, hexToBytes(signatureHex) as BufferSource, msg as BufferSource);
  } catch {
    return false;
  }
}

let fetchInFlight: Promise<Announcement[]> | null = null;

export function fetchAnnouncements(): Promise<Announcement[]> {
  // فحص واحد جارٍ في المرة: الفحص الدوري وعودة الإنترنت ما يركّبوش طلبات معلّقة.
  if (fetchInFlight) return fetchInFlight;
  fetchInFlight = fetchAnnouncementsOnce().finally(() => { fetchInFlight = null; });
  return fetchInFlight;
}

async function fetchAnnouncementsOnce(): Promise<Announcement[]> {
  if (!announcementsEnabled()) return [];
  const { url, pubkeyHex } = announceConfig();
  try {
    // مهلة صريحة: شبكة معلّقة ما تسيبش الطلب مفتوحًا بلا نهاية.
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const payload: any = await res.json();
    const rawList: any[] = Array.isArray(payload?.announcements) ? payload.announcements : [];
    // صورة برابط غير https في ملف موقّع = شكل غير موثوق، الملف كله بيترفض (زي الهاتف).
    if (rawList.some((a: any) => a && a.imageUrl !== undefined && a.imageUrl !== null && a.imageUrl !== ''
      && !isValidAnnouncementImageUrl(a.imageUrl))) return [];
    const list: Announcement[] = rawList
      .filter((a: any) => a && a.id && a.title)
      .map((a: any) => ({
        id: String(a.id), title: String(a.title),
        body: String(a.body || ''), date: String(a.date || ''),
        ...(a.imageUrl ? { imageUrl: String(a.imageUrl) } : {}),
        ...(a.expiresAt ? { expiresAt: String(a.expiresAt) } : {})
      }));
    if (!list.length) return [];
    const meta: AnnouncementMeta = {
      ...(payload?.seq !== undefined ? { seq: Number(payload.seq) } : {}),
      ...(payload?.expiresAt ? { expiresAt: String(payload.expiresAt) } : {})
    };
    const ok = await verifyAnnouncements(list, String(payload?.signature || ''), pubkeyHex, meta);
    if (!ok) return [];
    const today = new Date(); const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const accepted = acceptAnnouncements(list, meta, storedAnnouncementSeq(), todayStr);
    if (!accepted.ok) return [];
    rememberAnnouncementSeq(list, meta);
    return accepted.list;
  } catch {
    return [];
  }
}
