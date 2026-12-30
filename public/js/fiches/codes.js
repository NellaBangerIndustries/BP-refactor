// Code d'une nouvelle fiche, déduit de son libellé (« Formation musicale » → FM) et toujours modifiable.

const MOTS_VIDES = new Set(['a', 'au', 'aux', 'd', 'de', 'des', 'du', 'en', 'et', 'l', 'la', 'le', 'les', 'pour']);
const ORDINAUX = {
  premier: '1', premiere: '1', deuxieme: '2', second: '2', seconde: '2', troisieme: '3', quatrieme: '4', cinquieme: '5',
};

/** Mots utiles, sans accents, en majuscules ; les ordinaux deviennent des chiffres (« 1re », « premier » → 1). */
function motsUtiles(libelle) {
  return (libelle.normalize('NFD').replace(/\p{M}/gu, '').replace(/œ/gi, 'oe').match(/[a-z0-9]+/gi) ?? [])
    .filter((mot) => !MOTS_VIDES.has(mot.toLowerCase()))
    .map((mot) => ORDINAUX[mot.toLowerCase()] ?? mot.replace(/^(\d+)(?:er|re|ere|e|eme|nd|nde)$/i, '$1').toUpperCase());
}

/**
 * Un seul mot : ses trois premières lettres (Violon → VIO). Plusieurs : leurs initiales, chiffres gardés
 * (« Premier cycle, 2e année » → 1C2). Code déjà pris : lettres suivantes du mot, sinon un numéro.
 */
export function proposerCode(libelle, pris = []) {
  let mots = motsUtiles(libelle);
  if (!mots.length) return '';
  // « 1er cycle, 2e année » : le numéro de l'année suffit.
  if (mots.length > 2) mots = mots.filter((mot, i) => !(mot === 'ANNEE' && /^\d+$/.test(mots[i - 1] ?? '')));

  const occupes = new Set(pris.filter(Boolean).map((code) => code.toUpperCase()));
  const candidats = mots.length === 1
    ? Array.from({ length: Math.max(1, mots[0].length - 2) }, (_, i) => mots[0].slice(0, i + 3))
    : [mots.map((mot) => (/^\d/.test(mot) ? mot : mot[0])).join('')];
  const libre = candidats.find((code) => !occupes.has(code));
  if (libre) return libre;
  // Tiret après un chiffre : 1C1-2, et non 1C12 qui se lirait « 12 ».
  const base = /\d$/.test(candidats[0]) ? `${candidats[0]}-` : candidats[0];
  let numero = 2;
  while (occupes.has(`${base}${numero}`)) numero++;
  return `${base}${numero}`;
}

/**
 * Le code suit le libellé tant qu'il n'a pas été saisi à la main ; le vider relance la proposition
 * au prochain changement du libellé. `codesPris` : promesse des codes existants.
 */
export function suivreLibelle(libelle, code, codesPris) {
  if (!libelle || !code) return;
  let pris = [];
  let manuel = false;
  const proposer = () => {
    if (manuel) return;
    code.value = proposerCode(libelle.value, pris);
    if (code.value) code.removeAttribute('aria-invalid');
  };
  libelle.addEventListener('input', proposer);
  code.addEventListener('input', () => { manuel = code.value.trim() !== ''; });
  codesPris.then((codes) => {
    pris = codes;
    if (libelle.value) proposer();
  });
}
