// ============================================
// Kongo-Ticket - Brique 3 Bis - Carte Billet QR (PNG & PDF HD)
// À placer à la racine sous le nom : billet-visuel.js
// ============================================

import { contenuQR } from './qr-sign.js';

let QRCodeLib = null;
let jsPDFLib = null;

async function chargerLibs() {
  if (!QRCodeLib) {
    try {
      const mod = await import('https://esm.sh/qrcode@1.5.4');
      QRCodeLib = mod.default || mod;
    } catch (_) {}
  }
  if (!jsPDFLib) {
    try {
      const mod = await import('https://esm.sh/jspdf@2.5.1');
      jsPDFLib = mod.jsPDF || mod.default || null;
    } catch (_) {}
  }
}

export function extraireCodeSecours4(numero, codeSecours) {
  if (codeSecours && /^\d{4}$/.test(String(codeSecours).trim())) {
    return String(codeSecours).trim();
  }
  const digits = String(numero || '0000').replace(/\D/g, '');
  return (digits.slice(-4) || '0000').padStart(4, '0');
}

function dessinerQRRepli(ctx, texte, x, y, taille) {
  // Repli déterministe si la lib externe n'est pas chargée hors-ligne
  const modules = 25;
  const cell = Math.floor(taille / modules);
  const realSize = cell * modules;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(x, y, realSize, realSize);

  let hash = 2166136261;
  for (let i = 0; i < texte.length; i++) {
    hash ^= texte.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  ctx.fillStyle = '#051D58';
  for (let r = 0; r < modules; r++) {
    for (let c = 0; c < modules; c++) {
      const inFinder =
        (r < 7 && c < 7) ||
        (r < 7 && c >= modules - 7) ||
        (r >= modules - 7 && c < 7);

      if (inFinder) {
        const border = r === 0 || r === 6 || c === 0 || c === 6 ||
          (r < 7 && (c === modules - 7 || c === modules - 1)) ||
          (c >= modules - 7 && (r === 0 || r === 6)) ||
          (r >= modules - 7 && (c === 0 || c === 6)) ||
          (r === modules - 1 || c === modules - 1);
        const center =
          (r >= 2 && r <= 4 && c >= 2 && c <= 4) ||
          (r >= 2 && r <= 4 && c >= modules - 5 && c <= modules - 3) ||
          (r >= modules - 5 && r <= modules - 3 && c >= 2 && c <= 4);
        if (border || center) {
          ctx.fillRect(x + c * cell, y + r * cell, cell, cell);
        }
      } else {
        const mix = (hash ^ (r * 73856093) ^ (c * 19349663)) >>> 0;
        if ((mix % 3) === 0) {
          ctx.fillRect(x + c * cell, y + r * cell, cell, cell);
        }
      }
    }
  }
}

async function rendreQRCanvas(payload, taillePx = 300) {
  await chargerLibs();
  const qrCanvas = document.createElement('canvas');
  qrCanvas.width = taillePx;
  qrCanvas.height = taillePx;

  if (QRCodeLib && typeof QRCodeLib.toCanvas === 'function') {
    await QRCodeLib.toCanvas(qrCanvas, payload, {
      width: taillePx,
      margin: 1,
      color: {
        dark: '#051D58',
        light: '#FFFFFF'
      }
    });
    return qrCanvas;
  }

  const ctx = qrCanvas.getContext('2d');
  dessinerQRRepli(ctx, payload, 0, 0, taillePx);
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

/**
 * Génère un canvas HD (1080x620) représentant le billet ou l'invitation Kongo-Ticket.
 */
export async function genererCarteBilletCanvas({
  numero,
  signature,
  codeSecours,
  nomInvite = 'Invité',
  evenementNom = 'Événement Kongo-Ticket',
  dateEvenement = '',
  lieuEvenement = 'Kinshasa, RDC',
  typeBillet = 'Standard',
  prixPaye = 0,
  devise = 'CDF',
  mode = 'public'
}) {
  const payload = contenuQR(numero, signature || '');
  const code4 = extraireCodeSecours4(numero, codeSecours);
  const qrCanvas = await rendreQRCanvas(payload, 310);

  const width = 1080;
  const height = 620;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Fond général
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, width, height);

  // Carte principale
  arrondirRect(ctx, 28, 28, width - 56, height - 56, 28);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#CBD5E1';
  ctx.stroke();

  // Bandeau supérieur bleu royal + orange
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

  // Titre marque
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

  // Badge type billet à droite dans l'en-tête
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

  // Zone gauche : détails événement & invité
  ctx.fillStyle = '#051D58';
  ctx.font = '900 34px system-ui, -apple-system, sans-serif';
  const titreLines = wrapText(ctx, evenementNom, 610).slice(0, 2);
  let yCursor = 204;
  for (const line of titreLines) {
    ctx.fillText(line, 64, yCursor);
    yCursor += 42;
  }

  ctx.fillStyle = '#475569';
  ctx.font = '600 21px system-ui, -apple-system, sans-serif';
  const infosMeta = [
    dateEvenement ? `📅 ${dateEvenement}` : null,
    lieuEvenement ? `📍 ${lieuEvenement}` : null,
    `👤 Titulaire : ${nomInvite || 'Invité'}`
  ].filter(Boolean);

  yCursor += 8;
  for (const meta of infosMeta) {
    ctx.fillText(meta, 64, yCursor, 610);
    yCursor += 34;
  }

  // Bloc Numéro + Code Secours 4 chiffres
  yCursor += 10;
  arrondirRect(ctx, 64, yCursor, 610, 128, 16);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '700 15px system-ui, -apple-system, sans-serif';
  ctx.fillText('NUMÉRO DE BILLET', 86, yCursor + 34);
  ctx.fillText('CODE SECOURS (4 CHIFFRES)', 410, yCursor + 34);

  ctx.fillStyle = '#0F172A';
  ctx.font = '900 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(String(numero || '—'), 86, yCursor + 72, 300);

  ctx.fillStyle = '#08328E';
  ctx.font = '900 34px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(code4, 410, yCursor + 76);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`SIG : ${signature || '—'}`, 86, yCursor + 106, 560);

  // Zone droite : cadre QR code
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

  // Pied de carte
  ctx.fillStyle = '#64748B';
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    'Assistance Kongo-Ticket : 0825888889 / 0985924965 / 0808926170 • Kinshasa, RDC',
    64,
    562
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

export async function telechargerBilletPNG(billetData) {
  const canvas = await genererCarteBilletCanvas(billetData);
  const dataUrl = canvas.toDataURL('image/png', 1.0);
  const safeNum = String(billetData.numero || 'billet').replace(/[^a-zA-Z0-9_-]/g, '_');
  declencherTelechargement(dataUrl, `${safeNum}.png`);
  return { ok: true, format: 'png', dataUrl };
}

export async function telechargerBilletPDF(billetData) {
  const canvas = await genererCarteBilletCanvas(billetData);
  const imgData = canvas.toDataURL('image/png', 1.0);
  const safeNum = String(billetData.numero || 'billet').replace(/[^a-zA-Z0-9_-]/g, '_');

  await chargerLibs();
  if (jsPDFLib) {
    // Format paysage carte / billet (180mm x 103mm)
    const doc = new jsPDFLib({
      orientation: 'landscape',
      unit: 'mm',
      format: [103, 180]
    });
    doc.addImage(imgData, 'PNG', 0, 0, 180, 103);
    doc.save(`${safeNum}.pdf`);
    return { ok: true, format: 'pdf' };
  }

  // Repli si jsPDF n'est pas disponible hors-ligne : télécharge le PNG HD
  declencherTelechargement(imgData, `${safeNum}.png`);
  return { ok: true, format: 'png-fallback' };
}
