'use strict';
/**
 * نقل v2 مشفّر (R-036/R-075): X25519 ECDH + HKDF-SHA256 + AES-256-GCM.
 * v1 يبقى كما هو للتوافق؛ v2 يغلّف نفس الطلبات/الردود فلا يسافر التوكن ولا البيانات صريحة على LAN.
 * حد صادق: مفتاح الخادم مؤقت لكل تشغيل ويُجلب من /v2/hello — التثبيت (pinning) على الهاتف
 * الحقيقي هو ما يمنع وسيطًا نشطًا، وهو مستثنى real-device في هذه الجولة.
 */
const crypto = require('node:crypto');

const ALG = 'x25519+hkdf-sha256+aes-256-gcm';

function generateTransferKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return {
    publicKey,
    privateKey,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString()
  };
}

function deriveKey(privateKey, peerPublicKey, aad) {
  const shared = crypto.diffieHellman({ privateKey, publicKey: peerPublicKey });
  return Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from('agri-plus-transfer-v2'), Buffer.from(String(aad || '')), 32));
}

function encryptTo(peerPublicKeyPem, plaintext, aad = 'request') {
  const ephemeral = crypto.generateKeyPairSync('x25519');
  const peer = crypto.createPublicKey(peerPublicKeyPem);
  const key = deriveKey(ephemeral.privateKey, peer, aad);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(String(aad)));
  const data = Buffer.concat([cipher.update(Buffer.from(String(plaintext), 'utf8')), cipher.final()]);
  return {
    v: 2,
    alg: ALG,
    epk: ephemeral.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64')
  };
}

function decryptWith(privateKey, envelope, aad = 'request') {
  if (!envelope || envelope.v !== 2 || envelope.alg !== ALG) throw new Error('مغلّف نقل v2 غير صالح');
  const peer = crypto.createPublicKey(String(envelope.epk || ''));
  const key = deriveKey(privateKey, peer, aad);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(String(envelope.iv || ''), 'base64'));
  decipher.setAAD(Buffer.from(String(aad)));
  decipher.setAuthTag(Buffer.from(String(envelope.tag || ''), 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(String(envelope.data || ''), 'base64')),
    decipher.final()
  ]).toString('utf8');
}

module.exports = { ALG, generateTransferKeyPair, encryptTo, decryptWith };
