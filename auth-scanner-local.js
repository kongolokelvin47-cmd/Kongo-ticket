const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AGENTS_KEY = 'kt_agents_dg_local_v1';
const AFF_KEY = 'kt_affectations_dg_local_v1';

const normOrdre = (v) =>
  String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

const lireListe = (key) => {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
};

export function connecterScannerLocal({ refEvenement, numeroOrdre, identifiantAgent }) {
  const ref = String(refEvenement || '').trim();
  const ordre = normOrdre(numeroOrdre ?? identifiantAgent);

  if (!ref || !ordre) {
    return { ok: false, message: "ID de l'événement et numéro d'ordre requis." };
  }

  const agents = lireListe(AGENTS_KEY);
  const affs = lireListe(AFF_KEY);
  const refLower = ref.toLowerCase();

  const agent = agents.find((a) => {
    if (a?.actif === false) return false;
    const ordreAgent = normOrdre(a?.numero_ordre || a?.code_ordre || a?.code_pin || a?.pin_code);
    return ordreAgent && ordreAgent === ordre;
  });

  if (!agent) {
    return { ok: false, message: "Numéro d'ordre introuvable dans le cache local." };
  }

  const aff = affs.find((x) =>
    (UUID_RE.test(ref) && String(x.evenement_id || '') === ref) ||
    String(x.evenement_label || '').toLowerCase() === refLower ||
    String(x.evenement_nom || '').toLowerCase() === refLower
  );

  return {
    ok: true,
    mode: 'local',
    agentId: agent.id || ordre,
    numeroOrdre: ordre,
    evenementId: aff?.evenement_id || (UUID_RE.test(ref) ? ref : null),
    evenementLabel: aff?.evenement_nom || aff?.evenement_label || ref
  };
}
