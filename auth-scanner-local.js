const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AGENTS_KEY = 'kt_agents_dg_local_v1';
const AFF_KEY = 'kt_affectations_dg_local_v1';

const normTel = (v) => {
  let n = String(v || '').replace(/\D/g, '');
  if (n.startsWith('0')) n = '243' + n.slice(1);
  if (n.length === 9) n = '243' + n;
  return n;
};

const lireListe = (key) => {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
};

export function connecterScannerLocal({ refEvenement, identifiantAgent }) {
  const ref = String(refEvenement || '').trim();
  const id = String(identifiantAgent || '').trim();

  if (!ref || !id) {
    return { ok: false, message: 'Référence événement et identifiant agent requis.' };
  }

  const agents = lireListe(AGENTS_KEY);
  const affs = lireListe(AFF_KEY);
  const idNorm = normTel(id);
  const refLower = ref.toLowerCase();

  const agent = agents.find((a) =>
    String(a.id || '').toLowerCase() === id.toLowerCase() ||
    String(a.numero_ordre || '').toLowerCase() === id.toLowerCase() ||
    String(a.code_pin || '').toLowerCase() === id.toLowerCase() ||
    (idNorm && normTel(a.telephone) === idNorm)
  );

  if (!agent) {
    return { ok: false, message: 'Agent introuvable dans le cache local.' };
  }

  const aff = affs.find((x) =>
    (UUID_RE.test(ref) && String(x.evenement_id || '') === ref) ||
    String(x.evenement_label || '').toLowerCase() === refLower ||
    String(x.evenement_nom || '').toLowerCase() === refLower
  );

  return {
    ok: true,
    mode: 'local',
    agentId: agent.id || agent.numero_ordre || id,
    evenementId: aff?.evenement_id || (UUID_RE.test(ref) ? ref : null),
    evenementLabel: aff?.evenement_nom || aff?.evenement_label || ref
  };
}
