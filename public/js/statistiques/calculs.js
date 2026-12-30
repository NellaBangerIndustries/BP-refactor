// Calculs des statistiques, sans affichage (testés dans test/statistiques.test.ts).

/** Couleurs distinctes disponibles (--serie-1 à --serie-8) ; au-delà, on regroupe dans « Autres ». */
export const NB_COULEURS = 8;
export const AUTRES = '__autres';

const collateur = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

/** `tri` : naturel (âges, tranches ; sinon effectif), effectif, nom. Les élèves sans valeur sont en dernier. */
export function trier(categories, tri) {
  const naturel = tri === 'naturel' && categories.some((c) => c.ordre !== null);
  return [...categories].sort((a, b) =>
    (a.cle === '') - (b.cle === '')
    || (naturel ? a.ordre - b.ordre : tri === 'nom' ? 0 : b.n - a.n)
    || collateur.compare(a.libelle, b.libelle));
}

/** Garde les plus grandes catégories (dans l'ordre reçu) et réunit les autres en une seule. */
export function regrouper(categories, max = NB_COULEURS) {
  if (categories.length <= max) return { visibles: categories, reunies: [] };
  const gardees = new Set([...categories].sort((a, b) => b.n - a.n).slice(0, max - 1).map((c) => c.cle));
  const reunies = categories.filter((c) => !gardees.has(c.cle));
  const autres = { cle: AUTRES, libelle: `Autres (${reunies.length})`, ordre: null, n: reunies.reduce((s, c) => s + c.n, 0) };
  return { visibles: [...categories.filter((c) => gardees.has(c.cle)), autres], reunies };
}

/**
 * Numéro de couleur de chaque catégorie. `memoire` (Map) garde celui déjà donné : filtrer ne change
 * pas la couleur de ce qui reste affiché. 0 = gris (« Autres », ou sans valeur).
 */
export function couleurs(categories, memoire) {
  const pris = new Set();
  const resultat = new Map();
  const nommees = categories.filter((c) => c.cle !== '' && c.cle !== AUTRES);
  for (const { cle } of nommees) {
    const n = memoire.get(cle);
    if (n && !pris.has(n)) { pris.add(n); resultat.set(cle, n); }
  }
  for (const { cle } of nommees) {
    if (resultat.has(cle)) continue;
    let n = 1;
    while (pris.has(n) && n < NB_COULEURS) n++;
    pris.add(n);
    resultat.set(cle, n);
    memoire.set(cle, n);
  }
  return (cle) => resultat.get(cle) ?? 0;
}

const nombres = new Intl.NumberFormat('fr-FR');
const pourcents = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });
export const nombre = (n) => nombres.format(n);
export const pourcent = (n, total) => pourcents.format(total ? n / total : 0);
export const eleves = (n) => `${nombre(n)} élève${n > 1 ? 's' : ''}`;

/** Tracé d'une part de camembert (anneau), angles en fraction de tour depuis midi. */
export function arc(debut, fin, rayon, trou, centre) {
  // Un arc de tour complet a le même point de départ et d'arrivée : il ne se dessine pas.
  const arrivee = Math.min(fin, debut + 0.99999);
  const point = (t, r) => `${(centre + r * Math.sin(2 * Math.PI * t)).toFixed(3)} ${(centre - r * Math.cos(2 * Math.PI * t)).toFixed(3)}`;
  const grand = arrivee - debut > 0.5 ? 1 : 0;
  return `M${point(debut, rayon)}A${rayon} ${rayon} 0 ${grand} 1 ${point(arrivee, rayon)}L${point(arrivee, trou)}A${trou} ${trou} 0 ${grand} 0 ${point(debut, trou)}Z`;
}

/** Fichier CSV pour Excel en français : point-virgule, UTF-8 avec BOM. */
export function csv(lignes) {
  const cellule = (v) => {
    let texte = String(v ?? '');
    // Un nom qui commence par = + - @ serait exécuté comme une formule par le tableur.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(texte)) texte = `'${texte}`;
    return /[";\r\n]/.test(texte) ? `"${texte.replaceAll('"', '""')}"` : texte;
  };
  return `\ufeff${lignes.map((l) => l.map(cellule).join(';')).join('\r\n')}\r\n`;
}

/** « 6, 11 15 » → [6, 11, 15] ; null si la saisie n'est pas une suite croissante d'âges. */
export function lireBornes(texte) {
  const bornes = texte.split(/[\s,;]+/).filter(Boolean).map(Number);
  const valide = bornes.length >= 1 && bornes.length <= 15 && bornes.every((n, i) => Number.isInteger(n) && n > (i ? bornes[i - 1] : 0) && n <= 120);
  return valide ? bornes : null;
}
