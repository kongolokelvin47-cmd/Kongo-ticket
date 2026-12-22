const STORAGE_SOLLICITATIONS_LOCAL = 'kt_sollicitations_local';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function estUuidValide(val) {
  return UUID_REGEX.test(String(val || '').trim());
}

export function lireSollicitationsLocales() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_SOLLICITATIONS_LOCAL) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}

export function sauvegarderSollicitationLocale(item) {
  const list = lireSollicitationsLocales();
  list.unshift({ ...item, _localId: item._localId || `SOL-LOC-${Date.now()}`, savedAt: new Date().toISOString() });
  localStorage.setItem(STORAGE_SOLLICITATIONS_LOCAL, JSON.stringify(list.slice(0, 50)));
}

export async function compresserPhotoEvenement(file, maxWidth = 1080, quality = 0.76) {
  if (!file) return '';
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = String(reader.result || '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function envoyerPhotoStorage(supabase, file, compressedDataUrl, bucket = 'evenements-photos') {
  if (!supabase || !file || !compressedDataUrl) return { photoUrl: null, photoDataUrl: compressedDataUrl || null };
  try {
    const res = await fetch(compressedDataUrl);
    const blob = await res.blob();
    const path = `public/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await supabase.storage.from(bucket).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    const { data } = supabase.storage.from(bucket).getPublicUrl(path);
    return { photoUrl: data?.publicUrl || null, photoDataUrl: null };
  } catch (_) {
    // Repli gracieux : conserve la version compressée si le bucket n'est pas encore créé
    return { photoUrl: null, photoDataUrl: compressedDataUrl };
  }
}

export async function soumettreSollicitationPublicAvecSecours({ supabase, payload, file, compressedDataUrl }) {
  const media = await envoyerPhotoStorage(supabase, file, compressedDataUrl);
  const row = {
    nom: payload.nom,
    type: 'public',
    statut: 'en_attente',
    categorie: payload.categorie,
    intitule: payload.intitule,
    reference_externe: payload.reference_externe,
    message: payload.message || null,
    infos_complementaires: payload.infos_complementaires || null,
    date: payload.date,
    heure: payload.heure || null,
    lieu: payload.lieu,
    prix_standard: Number(payload.prix_standard || 0),
    qte_standard: Number(payload.qte_standard || 0),
    prix_vip: Number(payload.prix_vip || 0),
    qte_vip: Number(payload.qte_vip || 0),
    photo_url: media.photoUrl,
    photo_data_url: media.photoDataUrl,
    organisateur_id: payload.organisateur_id || null,
    organisateur_nom: payload.organisateur_nom || null,
    organisateur_tel: payload.organisateur_tel || null,
    organisateur_gmail: payload.organisateur_gmail || null
  };

  if (!supabase) {
    sauvegarderSollicitationLocale(row);
    return { ok: true, mode: 'local', row };
  }

  try {
    const { data, error } = await supabase.from('evenements').insert([row]).select().single();
    if (error) throw error;
    return { ok: true, mode: 'remote', row: data };
  } catch (err) {
    sauvegarderSollicitationLocale(row);
    return { ok: false, mode: 'local_fallback', error: err?.message || 'Erreur réseau', row };
  }
}

export async function resynchroniserSollicitationsLocales(supabase) {
  if (!supabase) return { synchronisees: 0, restantes: lireSollicitationsLocales().length };
  const list = lireSollicitationsLocales();
  if (!list.length) return { synchronisees: 0, restantes: 0 };

  const restantes = [];
  let synchronisees = 0;

  for (const item of list) {
    const { _localId, savedAt, ...cleanRow } = item;
    cleanRow.type = 'public';
    cleanRow.statut = 'en_attente';
    const { error } = await supabase.from('evenements').insert([cleanRow]);
    if (error) restantes.push(item);
    else synchronisees++;
  }

  localStorage.setItem(STORAGE_SOLLICITATIONS_LOCAL, JSON.stringify(restantes));
  return { synchronisees, restantes: restantes.length };
}

export async function acheterBilletPublicAtomique({
  supabase,
  evenementId,
  categorie,
  nomClient,
  telephone,
  operateur,
  signerQR,
  getSecretDemo
}) {
  if (!supabase) {
    return { ok: false, error: 'Connexion Supabase requise pour émettre un billet public officiel.' };
  }
  if (!estUuidValide(evenementId)) {
    return { ok: false, error: 'Cet événement est une démo : sélectionnez un événement public validé en base.' };
  }

  const cat = String(categorie || 'standard').toLowerCase();
  const numero = `KTG-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
  const codeSecours = String(Math.floor(1000 + Math.random() * 9000));
  let signature = 'KTG-SIG';
  if (typeof signerQR === 'function') {
    try { signature = await signerQR(numero, typeof getSecretDemo === 'function' ? getSecretDemo() : ''); } catch (_) {}
  }

  const { data, error } = await supabase.rpc('acheter_billet_public', {
    p_evenement_id: evenementId,
    p_categorie: cat,
    p_nom_client: nomClient,
    p_telephone: telephone || '',
    p_operateur: operateur || 'mpesa',
    p_numero: numero,
    p_signature: signature,
    p_code_secours: codeSecours
  });

  if (error) return { ok: false, error: error.message };
  if (!data?.ok) return { ok: false, error: data?.error || 'Achat refusé.' };

  return {
    ok: true,
    numero: data.numero || numero,
    signature: data.signature || signature,
    codeSecours: data.code_secours || codeSecours,
    categorie: data.categorie || cat
  };
}
