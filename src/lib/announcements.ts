/** إعلانات صاحب الشركة (N4): بيان موقّع Ed25519 من مستودع مستقل.
 * الرابط والمفتاح العام متغيرا بناء؛ غيابهما يعطّل الإعلانات فقط.
 * الصيغة: { announcements: [{id,title,body,date}], signature: hex }
 * التوقيع على JSON قانوني لقائمة الإعلانات (مفاتيح مرتبة). */

declare const __AGRI_ANNOUNCE_URL__: string;
declare const __AGRI_ANNOUNCE_PUBKEY_HEX__: string;

export type Announcement = { id: string; title: string; body: string; date: string };

export function announceConfig(): { url: string; pubkeyHex: string } {
  const url = typeof __AGRI_ANNOUNCE_URL__ !== 'undefined' ? String(__AGRI_ANNOUNCE_URL__ || '') : '';
  const pubkeyHex = typeof __AGRI_ANNOUNCE_PUBKEY_HEX__ !== 'undefined' ? String(__AGRI_ANNOUNCE_PUBKEY_HEX__ || '') : '';
  return { url: url.trim(), pubkeyHex: pubkeyHex.trim() };
}

export function announcementsEnabled(): boolean {
  const { url, pubkeyHex } = announceConfig();
  return /^https:\/\//.test(url) && /^[0-9a-fA-F]{64}$/.test(pubkeyHex);
}

export function canonicalAnnouncements(list: Announcement[]): string {
  const norm = (list || []).map(a => ({
    body: String(a.body || ''),
    date: String(a.date || ''),
    id: String(a.id || ''),
    title: String(a.title || '')
  }));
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

export async function fetchAnnouncements(): Promise<Announcement[]> {
  if (!announcementsEnabled()) return [];
  const { url, pubkeyHex } = announceConfig();
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return [];
    const payload: any = await res.json();
    const list: Announcement[] = Array.isArray(payload?.announcements)
      ? payload.announcements
          .filter((a: any) => a && a.id && a.title)
          .map((a: any) => ({
            id: String(a.id), title: String(a.title),
            body: String(a.body || ''), date: String(a.date || '')
          }))
      : [];
    if (!list.length) return [];
    const ok = await verifyAnnouncements(list, String(payload?.signature || ''), pubkeyHex);
    return ok ? list : [];
  } catch {
    return [];
  }
}
