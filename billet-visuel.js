// ============================================
// Kongo-Ticket — Carte Billet QR (PNG & PDF HD)
// Zéro damier de secours : vrai QR uniquement
// ============================================

import { contenuQR } from './qr-sign.js';

let QRCodeLib = null;
let jsPDFLib = null;

async function chargerScriptGlobal(src, checkFn) {
  if (typeof document === 'undefined') return false;
  const exist = document.querySelector(`script[src="${src}"]`);
  if (exist && checkFn()) return true;

  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve(Boolean(checkFn()));
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

async function chargerQRCodeLib() {
  if (QRCodeLib && typeof QRCodeLib.toCanvas === 'function') return QRCodeLib;
  if (typeof window !== 'undefined' && window.QRCode && typeof window.QRCode.toCanvas === 'function') {
    QRCodeLib = window.QRCode;
    return QRCodeLib;
  }

  const sources = [
    './vendor/qrcode.min.js',
    './qrcode.min.js',
    'https://cdn.jsdelivr.net/npm/qrcode@1.5.4/build/qrcode.min.js'
  ];

  for (const src of sources) {
    const ok = await chargerScriptGlobal(
      src,
      () => Boolean(window.QRCode && typeof window.QRCode.toCanvas === 'function')
    );
    if (ok) {
      QRCodeLib = window.QRCode;
      return QRCodeLib;
    }
  }

  try {
    const mod = await import('https://esm.sh/qrcode@1.5.4');
    const lib = mod.default || mod;
    if (lib && typeof lib.toCanvas === 'function') {
      QRCodeLib = lib;
      return QRCodeLib;
    }
  } catch (_) {}

  return null;
}

async function chargerJsPDF() {
  if (jsPDFLib) return jsPDFLib;
  if (typeof window !== 'undefined' && window.jspdf?.jsPDF) {
    jsPDFLib = window.jspdf.jsPDF;
    return jsPDFLib;
  }
  try {
    const mod = await import('https://esm.sh/jspdf@2.5.1');
    jsPDFLib = mod.jsPDF || mod.default || null;
  } catch (_) {}
  return jsPDFLib;
}

export function extraireCodeSecours4(numero, codeSecours) {
  if (codeSecours && /^\d{4}$/.test(String(codeSecours).trim())) {
    return String(codeSecours).trim();
  }
  const digits = String(numero || '0000').replace(/\D/g, '');
  return (digits.slice(-4) || '0000').padStart(4, '0');
}

export async function rendreQRCanvas(payload, taillePx = 310) {
  const lib = await chargerQRCodeLib();
  if (!lib) {
    throw new Error('Encodeur QR indisponible : placez ./vendor/qrcode.min.js pour le mode hors-ligne.');
  }
  const qrCanvas = document.createElement('canvas');
  qrCanvas.width = taillePx;
  qrCanvas.height = taillePx;
  await lib.toCanvas(qrCanvas, String(payload || ''), {
    width: taillePx,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#051D58',
      light: '#FFFFFF'
    }
  });
  return qrCanvas;
}

function arrondirRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) {
      line = test;
    } else {
      if (line) lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function genererCarteBilletCanvas(billetData = {}) {
  const {
    numero = 'KTG-2026-0000',
    signature = '',
    codeSecours,
    nomInvite = 'Invité',
    evenementNom = 'Événement Kongo-Ticket',
    dateEvenement = '',
    lieuEvenement = 'Kinshasa, RDC',
    typeBillet = 'Standard',
    prixPaye = 0,
    devise = 'CDF',
    mode = 'public'
  } = billetData;

  const payload = contenuQR(numero, signature);
  const code4 = extraireCodeSecours4(numero, codeSecours);
  const qrCanvas = await rendreQRCanvas(payload, 310);

  const width = 1080;
  const height = 620;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, width, height);

  arrondirRect(ctx, 28, 28, width - 56, height - 56, 28);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#CBD5E1';
  ctx.stroke();

  ctx.save();
  arrondirRect(ctx, 28, 28, width - 56, 118, 28);
  ctx.clip();
  const grad = ctx.createLinearGradient(28, 28, width - 28, 28);
  grad.addColorStop(0, '#051D58');
  grad.addColorStop(1, '#08328E');
  ctx.fillStyle = grad;
  ctx.fillRect(28, 28, width - 56, 118);
  ctx.restore();

  ctx.fillStyle = '#F97316';
  ctx.fillRect(28, 140, width - 56, 8);

  ctx.fillStyle = '#FACC15';
  ctx.font = '900 32px system-ui, -apple-system, sans-serif';
  ctx.fillText('KONGO-TICKET', 64, 82);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    String(mode).toLowerCase() === 'prive'
      ? 'INVITATION OFFICIELLE • 1 QR = 1 PERSONNE = 1 SCAN'
      : 'BILLET OFFICIEL • CONTRÔLE D’ACCÈS SÉCURISÉ',
    64,
    114
  );

  const badgeText = `${String(typeBillet || 'PASS').toUpperCase()}${Number(prixPaye) > 0 ? ` • ${Number(prixPaye).toLocaleString('fr-FR')} ${devise}` : ' • INVITATION'}`;
  ctx.font = '800 18px system-ui, -apple-system, sans-serif';
  const badgeW = Math.min(390, ctx.measureText(badgeText).width + 36);
  const badgeX = width - 64 - badgeW;
  arrondirRect(ctx, badgeX, 64, badgeW, 44, 22);
  ctx.fillStyle = '#F97316';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.fillText(badgeText, badgeX + badgeW / 2, 92, badgeW - 20);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#051D58';
  ctx.font = '900 34px system-ui, -apple-system, sans-serif';
  const titreLines = wrapText(ctx, evenementNom, 610).slice(0, 2);
  let yCursor = 200;
  for (const line of titreLines) {
    ctx.fillText(line, 64, yCursor);
    yCursor += 40;
  }

  ctx.fillStyle = '#475569';
  ctx.font = '600 20px system-ui, -apple-system, sans-serif';
  const infosMeta = [
    dateEvenement ? `📅 ${dateEvenement}` : null,
    lieuEvenement ? `📍 ${lieuEvenement}` : null,
    `👤 Titulaire : ${nomInvite || 'Invité'}`
  ].filter(Boolean);

  yCursor += 6;
  for (const meta of infosMeta) {
    ctx.fillText(meta, 64, yCursor, 610);
    yCursor += 31;
  }

  const blocTop = Math.min(Math.max(yCursor + 8, 330), 392);
  const blocH = 122;
  arrondirRect(ctx, 64, blocTop, 610, blocH, 16);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '700 14px system-ui, -apple-system, sans-serif';
  ctx.fillText('NUMÉRO DE BILLET', 86, blocTop + 30);
  ctx.fillText('CODE SECOURS (4 CHIFFRES)', 410, blocTop + 30);

  ctx.fillStyle = '#0F172A';
  ctx.font = '900 23px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(String(numero || '—'), 86, blocTop + 66, 300);

  ctx.fillStyle = '#08328E';
  ctx.font = '900 32px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(code4, 410, blocTop + 70);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`SIG : ${signature || '—'}`, 86, blocTop + 102, 560);

  const qrBoxX = 710;
  const qrBoxY = 178;
  const qrBoxW = 306;
  const qrBoxH = 356;

  arrondirRect(ctx, qrBoxX, qrBoxY, qrBoxW, qrBoxH, 20);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#08328E';
  ctx.stroke();

  ctx.drawImage(qrCanvas, qrBoxX + 18, qrBoxY + 16, 270, 270);

  ctx.fillStyle = '#051D58';
  ctx.font = '800 15px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SCANNER À L’ENTRÉE', qrBoxX + qrBoxW / 2, qrBoxY + 312);
  ctx.fillStyle = '#64748B';
  ctx.font = '600 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('Valable pour une seule entrée', qrBoxX + qrBoxW / 2, qrBoxY + 334);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#64748B';
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    'Assistance Kongo-Ticket : 0825888889 / 0985924965 / 0808926170 • Kinshasa, RDC',
    64,
    566
  );

  return canvas;
}

function declencherTelechargement(href, nomFichier) {
  const a = document.createElement('a');
  a.href = href;
  a.download = nomFichier;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function telechargerBilletPNG(billetData = {}) {
  const canvas = await genererCarteBilletCanvas(billetData);
  const dataUrl = canvas.toDataURL('image/png', 1.0);
  const safeNum = String(billetData.numero || 'billet').replace(/[^a-zA-Z0-9_-]/g, '_');
  declencherTelechargement(dataUrl, `${safeNum}.png`);
  return { ok: true, format: 'png', dataUrl };
}

export async function telechargerBilletPDF(billetData = {}) {
  const canvas = await genererCarteBilletCanvas(billetData);
  const imgData = canvas.toDataURL('image/png', 1.0);
  const safeNum = String(billetData.numero || 'billet').replace(/[^a-zA-Z0-9_-]/g, '_');

  const JsPDF = await chargerJsPDF();
  if (JsPDF) {
    const doc = new JsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: [103, 180]
    });
    doc.addImage(imgData, 'PNG', 0, 0, 180, 103);
    doc.save(`${safeNum}.pdf`);
    return { ok: true, format: 'pdf' };
  }

  declencherTelechargement(imgData, `${safeNum}.png`);
  return { ok: true, format: 'png-fallback' };
}
