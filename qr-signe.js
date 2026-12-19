// ============================================
// Kongo-Ticket — Signature & Payload QR
// À placer à la racine sous : qr-sign.js
// ============================================

export function normaliserNumeroBillet(numero) {
  return String(numero || '').trim().toUpperCase();
}

export function normaliserSignature(signature) {
  return String(signature || '').trim().toUpperCase();
}

export function contenuQR(numero, signature = '') {
  const num = normaliserNumeroBillet(numero);
  const sig = normaliserSignature(signature);
  return sig ? `${num}|${sig}` : num;
}

export function parserContenuQR(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return { numero: '', signature: '' };
  const [numPart, sigPart = ''] = cleaned.split('|');
  return {
    numero: normaliserNumeroBillet(numPart),
    signature: normaliserSignature(sigPart)
  };
}

export function estSignatureValideFormat(signature) {
  const sig = normaliserSignature(signature);
  return /^[A-Z0-9-]{6,64}$/.test(sig);
}
