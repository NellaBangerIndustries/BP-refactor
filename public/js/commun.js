// Outils partagés par les pages. Aucune donnée n'est insérée en HTML brut : tout passe
// par textContent (pas d'injection de script possible depuis la base).

export class ErreurApi extends Error {
  constructor(statut, message, corps) {
    super(message);
    this.statut = statut;
    this.corps = corps;
  }
}

/** Appel JSON à l'API, avec le cookie de session (même origine). */
export async function api(methode, chemin, corps) {
  let reponse;
  try {
    reponse = await fetch(`/api${chemin}`, {
      method: methode,
      credentials: 'same-origin',
      headers: corps === undefined ? {} : { 'Content-Type': 'application/json' },
      body: corps === undefined ? undefined : JSON.stringify(corps),
    });
  } catch {
    throw new ErreurApi(0, 'Connexion au serveur impossible. Vérifiez votre accès à Internet puis réessayez.', null);
  }
  if (reponse.status === 204) return null;
  // Un proxy peut répondre en texte (serveur qui se réveille) : ne pas supposer du JSON.
  const texte = await reponse.text();
  let donnees = null;
  try {
    donnees = texte ? JSON.parse(texte) : null;
  } catch {
    throw new ErreurApi(reponse.status, 'Le serveur ne répond pas correctement. Réessayez dans une minute.', null);
  }
  if (!reponse.ok) throw new ErreurApi(reponse.status, texteErreur(reponse.status, donnees), donnees);
  return donnees;
}

function texteErreur(statut, donnees) {
  if (statut === 429) return typeof donnees?.message === 'string' && !/throttler/i.test(donnees.message) ? donnees.message : 'Trop de demandes. Réessayez dans quelques minutes.';
  const messages = [donnees?.message ?? []].flat().map((m) => (typeof m === 'string' ? m : m?.message)).filter(Boolean);
  return messages.join(' ; ') || `Erreur ${statut}`;
}

/** Crée un élément : el('td', { class: 'x', onclick: f }, 'texte', autreElement). */
export function el(balise, attributs = {}, ...enfants) {
  const noeud = document.createElement(balise);
  for (const [nom, valeur] of Object.entries(attributs)) {
    if (valeur === undefined || valeur === null || valeur === false) continue;
    if (nom.startsWith('on')) noeud.addEventListener(nom.slice(2), valeur);
    else if (valeur === true) noeud.setAttribute(nom, '');
    else noeud.setAttribute(nom, String(valeur));
  }
  for (const enfant of enfants.flat()) {
    if (enfant === undefined || enfant === null || enfant === false) continue;
    noeud.append(enfant instanceof Node ? enfant : document.createTextNode(String(enfant)));
  }
  return noeud;
}

/** Affiche un message (erreur ou succès) dans une zone dédiée. */
export function message(zone, texte, type = 'erreur') {
  zone.replaceChildren(texte ? el('p', { class: `message ${type}`, role: type === 'erreur' ? 'alert' : 'status' }, texte) : '');
}

/** Valeur lisible d'une cellule (dates, listes, objets JSON, valeurs nulles). */
export function lisible(valeur) {
  if (valeur === null || valeur === undefined) return '—';
  if (Array.isArray(valeur)) return valeur.join(', ') || '—';
  if (typeof valeur === 'object') return JSON.stringify(valeur);
  if (typeof valeur === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(valeur)) return new Date(valeur).toLocaleString('fr-FR');
  return String(valeur);
}

/**
 * Annonce un texte aux lecteurs d'écran (zone « status » permanente, invisible à l'écran).
 * Une zone créée en même temps que son texte n'est pas toujours lue : celle-ci existe une fois pour toutes.
 */
export function annoncer(texte) {
  let zone = document.getElementById('annonces');
  if (!zone) {
    zone = el('div', { id: 'annonces', class: 'visuellement-cache', role: 'status', 'aria-live': 'polite' });
    document.body.append(zone);
  }
  zone.textContent = '';
  setTimeout(() => { zone.textContent = texte; }, 50);
}

const collateur = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

/** Ordre « naturel » à la française : accents et casse ignorés, nombres par valeur, vides en dernier. */
function comparer(a, b) {
  const videA = a === null || a === undefined || a === '';
  const videB = b === null || b === undefined || b === '';
  if (videA || videB) return videA === videB ? 0 : videA ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collateur.compare(String(a), String(b));
}

/** Tri choisi pour chaque tableau trié dans le navigateur (conservé quand l'écran est redessiné). */
const trisMemorises = new Map();

/** Remet le focus sur le bouton de tri d'une colonne (après un rafraîchissement de l'écran). */
export function focaliserTri(cle) {
  document.querySelector(`button.tri[data-tri="${CSS.escape(cle)}"]`)?.focus();
}

/**
 * Tableau à partir d'une liste d'objets ; `colonnes` : [{ cle, titre, rendu?, tri?, valeurTri?, info? }].
 * `legende` nomme le tableau pour les lecteurs d'écran (caption) ; la zone qui défile
 * horizontalement est alors atteignable au clavier (tabindex) et nommée.
 *
 * Tri : une colonne avec `tri` (sa clé) a un bouton dans son en-tête ; l'état est porté par
 * aria-sort. Deux modes :
 *  - `options.trier(tri)` fourni : le tri est fait par l'appelant (serveur, liste paginée),
 *    `options.tri` = { cle, sens } décrit l'ordre actuel ;
 *  - sinon, tri dans le navigateur sur `valeurTri(ligne)` (ou la valeur brute `ligne[cle]`),
 *    mémorisé sous `options.memoire` (ou la légende).
 *
 * `options.visibles` : nombre de lignes montrées au départ, les autres derrière un bouton.
 */
export function tableau(lignes, colonnes, vide = 'Aucune donnée.', legende, options = {}) {
  if (!lignes.length) return el('p', { class: 'vide' }, vide);
  const serveur = typeof options.trier === 'function';
  const memoire = options.memoire ?? legende;
  let etat = serveur ? (options.tri ?? null) : (trisMemorises.get(memoire) ?? null);
  const entetes = el('tr');
  const corps = el('tbody');
  let visibles = options.visibles ?? Infinity;
  const pied = lignes.length > visibles
    ? el('tfoot', {}, el('tr', {}, el('td', { colspan: colonnes.length },
        el('button', { type: 'button', class: 'secondaire', onclick: () => {
          const premiere = corps.rows[visibles];
          visibles = Infinity;
          for (const r of corps.rows) r.hidden = false;
          pied.remove();
          premiere.querySelector('a, button')?.focus(); // le bouton cliqué a disparu
        } }, `Afficher les ${lignes.length - visibles} suivantes`))))
    : '';

  const valeur = (c, ligne) => {
    if (c.valeurTri) return c.valeurTri(ligne);
    if (c.cle) return ligne[c.cle];
    const rendu = c.rendu?.(ligne);
    return rendu instanceof Node ? rendu.textContent : rendu;
  };
  const enTete = (c) => {
    const titre = c.titre || el('span', { class: 'visuellement-cache' }, 'Actions');
    if (!c.tri) return el('th', { scope: 'col' }, c.info ? el('span', { 'data-info': c.info, tabindex: '0' }, titre) : titre);
    const sens = etat?.cle === c.tri ? etat.sens : null;
    return el('th', { scope: 'col', 'aria-sort': sens ? (sens === 'asc' ? 'ascending' : 'descending') : undefined },
      el('button', { type: 'button', class: 'tri', 'data-tri': c.tri, 'data-info': c.info, onclick: () => trier(c) },
        c.titre,
        el('span', { class: 'fleche', 'aria-hidden': 'true' }, sens === 'asc' ? '▲' : sens === 'desc' ? '▼' : '↕')));
  };
  const dessiner = () => {
    let ordre = lignes;
    const colonne = etat && colonnes.find((c) => c.tri === etat.cle);
    if (!serveur && colonne) {
      const signe = etat.sens === 'desc' ? -1 : 1;
      ordre = [...lignes].sort((a, b) => {
        const va = valeur(colonne, a);
        const vb = valeur(colonne, b);
        // Les vides restent en dernier quel que soit le sens.
        const vide = (v) => v === null || v === undefined || v === '';
        return vide(va) || vide(vb) ? comparer(va, vb) : signe * comparer(va, vb);
      });
    }
    entetes.replaceChildren(...colonnes.map(enTete));
    corps.replaceChildren(...ordre.map((ligne, i) => el('tr', { hidden: i >= visibles }, colonnes.map((c) => el('td', {}, c.rendu ? c.rendu(ligne) : lisible(ligne[c.cle]))))));
  };
  // Un clic trie en ordre croissant ; un second clic sur la même colonne inverse l'ordre.
  const trier = (c) => {
    const nouveau = { cle: c.tri, sens: etat?.cle === c.tri && etat.sens === 'asc' ? 'desc' : 'asc' };
    const texte = `Tableau trié par ${c.titre}, ordre ${nouveau.sens === 'asc' ? 'croissant' : 'décroissant'}.`;
    if (serveur) {
      Promise.resolve(options.trier(nouveau)).then(() => {
        focaliserTri(nouveau.cle);
        annoncer(texte);
      });
      return;
    }
    etat = nouveau;
    trisMemorises.set(memoire, etat);
    dessiner();
    // Le bouton de ce tableau-ci : une autre sous-liste de la page peut avoir une colonne du même nom.
    entetes.querySelector(`button.tri[data-tri="${CSS.escape(nouveau.cle)}"]`)?.focus();
    annoncer(texte);
  };
  dessiner();

  return el(
    'div',
    { class: 'tableau', role: legende ? 'region' : undefined, 'aria-label': legende && `Tableau : ${legende}`, tabindex: legende ? '0' : undefined },
    el('table', {},
      legende ? el('caption', { class: 'visuellement-cache' }, legende) : '',
      el('thead', {}, entetes),
      corps,
      pied),
  );
}

/** Lit un formulaire en objet ; les champs vides sont omis. Un mot de passe n'est jamais rogné. */
export function lireFormulaire(formulaire) {
  const valeurs = {};
  for (const [nom, valeur] of new FormData(formulaire)) {
    if (typeof valeur !== 'string') continue;
    const v = formulaire.elements.namedItem(nom)?.autocomplete?.endsWith('-password') ? valeur : valeur.trim();
    if (v !== '') valeurs[nom] = v;
  }
  return valeurs;
}
