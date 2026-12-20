/** إعلانات صاحب الشركة (N4): بيان موقّع Ed25519 من مستودع مستقل.
 * الرابط والمفتاح العام متغيرا بناء؛ غيابهما يعطّل الإعلانات فقط.
 * الصيغة: { announcements: [{id,title,body,date,imageUrl?}], signature: hex }
 * imageUrl اختياري https فقط (نفس قاعدة الهاتف)، وجزء من الحمولة الموقّعة:
 * تبديل الصورة بيكسر التوقيع، وملف قديم بلا صورة بيتحقق بتوقيعه زي ما هو.
 * التوقيع على JSON قانوني لقائمة الإعلانات (مفاتيح مرتبة). */

declare const __AGRI_ANNOUNCE_URL__: string;
declare const __AGRI_ANNOUNCE_PUBKEY_HEX__: string;

export type Announcement = { id: string; title: string; body: string; date: string; imageUrl?: string };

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

export function canonicalAnnouncements(list: Announcement[]): string {
  const norm = (list || []).map(a => {
    const item: Record<string, string> = {
      body: String(a.body || ''),
      date: String(a.date || ''),
      id: String(a.id || ''),
      title: String(a.title || '')
    };
    // بيتدخل بس لو موجود، فتوقيع ملف قديم بلا صورة يفضل صالح.
    if (a.imageUrl) item.imageUrl = String(a.imageUrl);
    return item;
  });
  return JSON.stringify(norm);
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
  pubkeyHex: string
): Promise<boolean> {
  try {
    if (!/^[0-9a-fA-F]{128}$/.test(String(signatureHex || '').trim())) return false;
    if (!/^[0-9a-fA-F]{64}$/.test(String(pubkeyHex || '').trim())) return false;
    const subtle = (globalThis.crypto && globalThis.crypto.subtle) as SubtleCrypto | undefined;
    if (!subtle) return false;
    const key = await subtle.importKey('raw', hexToBytes(pubkeyHex) as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    const msg = new TextEncoder().encode(canonicalAnnouncements(list));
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
        ...(a.imageUrl ? { imageUrl: String(a.imageUrl) } : {})
      }));
    if (!list.length) return [];
    const ok = await verifyAnnouncements(list, String(payload?.signature || ''), pubkeyHex);
    return ok ? list : [];
  } catch {
    return [];
  }
}
