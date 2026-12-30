// Statistiques : nombre d'élèves selon un ou deux critères, en camembert, graphique ou tableau.

import { annoncer, api, el, message } from '../commun.js';
import { etat } from '../etat.js';
import { icone } from '../icones.js';
import { csv, eleves, NB_COULEURS, lireBornes, trier } from '../statistiques/calculs.js';
import { barres, camembert, grille } from '../statistiques/vues.js';

const VUES = { camembert: ['Camembert', 'camembert'], barres: ['Graphique', 'barres'], tableau: ['Tableau', 'tableau'] };
const DESSINS = { camembert, barres, tableau: grille };
const TRANCHES = { '6,11,15,18,26,60': 'Par tranches', 18: 'Mineurs et majeurs', annee: 'Année par année', perso: 'Personnalisées…' };
const FILTRES = { site: 'Site', discipline: 'Discipline', departement: 'Département', cursus: 'Cursus', sexe: 'Sexe' };
const DEFAUT = { critere: 'discipline', croisement: '', annee: '', vue: 'camembert', tri: 'naturel', valeurs: 'nombre', tranches: '6,11,15,18,26,60', bornes: '6, 11, 15, 18', filtres: {} };

/** Réglages gardés sur cet appareil, par établissement (les filtres désignent ses sites, ses cursus…). */
const cleMemoire = () => `statistiques:${etat.compte.organisation.id}`;
function lireReglages() {
  try {
    const lu = JSON.parse(localStorage.getItem(cleMemoire()) ?? '{}');
    return { ...DEFAUT, ...lu, filtres: { ...lu.filtres } };
  } catch {
    return { ...DEFAUT, filtres: {} };
  }
}
function garderReglages(r) {
  try {
    localStorage.setItem(cleMemoire(), JSON.stringify(r));
  } catch { /* stockage refusé par le navigateur : les réglages valent pour cette visite */ }
}

export async function afficherStatistiques(zone, _chemin, rafraichir) {
  const options = await api('GET', '/statistiques/options');
  if (!options.annees.length) {
    zone.append(el('p', { class: 'message info' }, el('span', {}, 'Créez d’abord une année scolaire dans ', el('a', { href: '#etablissement/socle.annee_scolaire' }, 'Mon établissement'), '.')));
    return;
  }
  const r = valider(lireReglages(), options);
  const titres = Object.fromEntries(options.criteres.map((c) => [c.code, c.titre]));
  let donnees = null;
  let demande = 0;

  const resultat = el('div', { class: 'stat-resultat' });
  const titre = el('h2', { id: 'titre-stat' });
  const resume = el('p', { class: 'aide' });
  const notes = el('div', { class: 'stat-notes' });

  const changer = (valeurs, recharger = true) => {
    Object.assign(r, valeurs);
    garderReglages(r);
    adapter();
    if (recharger) charger();
    else dessiner();
  };

  // --- Réglages ---------------------------------------------------------------------------
  const boutons = (nom, choix, actuel, surChoix, classe) => el('div', { class: classe }, Object.entries(choix).map(([valeur, contenu]) =>
    el('label', {}, el('input', { type: 'radio', class: 'visuellement-cache', name: nom, value: valeur, checked: valeur === actuel, onchange: () => surChoix(valeur) }), el('span', {}, contenu))));
  const liste = (nom, libelle, choix, actuel, surChoix) => el('label', {}, libelle,
    el('select', { name: nom, onchange: (e) => surChoix(e.target.value) }, choix.map(([v, t]) => el('option', { value: v, selected: v === actuel }, t))));

  const saisieBornes = el('input', { name: 'bornes', value: r.bornes, inputmode: 'numeric', 'aria-describedby': 'aide-bornes', onchange: (e) => {
    const valide = Boolean(lireBornes(e.target.value));
    e.target.toggleAttribute('aria-invalid', false);
    if (!valide) {
      e.target.setAttribute('aria-invalid', 'true');
      return annoncer('Tranches d’âge invalides : saisissez des âges croissants, par exemple 6, 11, 15, 18.');
    }
    changer({ bornes: e.target.value });
  } });
  const champBornes = el('label', {}, 'Âges de début', saisieBornes, el('small', { class: 'aide', id: 'aide-bornes' }, 'Croissants, ex. 6, 11, 15, 18'));
  const champTranches = liste('tranches', 'Tranches d’âge', Object.entries(TRANCHES), r.tranches, (v) => changer({ tranches: v }));
  const croisement = el('select', { name: 'croisement', onchange: (e) => changer({ croisement: e.target.value, ...(e.target.value && r.vue === 'camembert' ? { vue: 'barres' } : {}) }) });
  const filtres = Object.entries(FILTRES).filter(([code]) => options.filtres[code].length)
    .map(([code, libelle]) => liste(code, libelle, [['', 'Tous'], ...options.filtres[code].map((o) => [o.id, o.libelle])], r.filtres[code] ?? '', (v) => {
      const suivants = { ...r.filtres, [code]: v };
      if (!v) delete suivants[code];
      changer({ filtres: suivants });
    }));
  const compteFiltres = el('span', { class: 'badge' });

  zone.append(
    el('section', { class: 'panneau stat-reglages', 'aria-label': 'Réglages des statistiques' },
      el('fieldset', { class: 'stat-criteres' }, el('legend', {}, 'Répartir les élèves par'), boutons('critere', titres, r.critere, (v) => changer({ critere: v }), 'puces')),
      el('div', { class: 'stat-choix' },
        el('label', {}, 'Croiser avec', croisement),
        liste('annee', 'Année scolaire', options.annees.map((a) => [a.id, a.libelle]), r.annee, (v) => changer({ annee: v })),
        champTranches, champBornes),
      el('details', { open: Object.keys(r.filtres).length > 0 },
        el('summary', {}, 'Filtres et affichage ', compteFiltres),
        el('div', { class: 'stat-choix' },
          filtres,
          liste('tri', 'Ordre', [['naturel', 'Automatique'], ['effectif', 'Du plus grand au plus petit'], ['nom', 'Alphabétique']], r.tri, (v) => changer({ tri: v }, false)),
          liste('valeurs', 'Valeurs affichées', [['nombre', 'Nombre d’élèves'], ['pourcent', 'Pourcentage']], r.valeurs, (v) => changer({ valeurs: v }, false))),
        el('button', { type: 'button', class: 'secondaire', onclick: () => {
          garderReglages(DEFAUT);
          rafraichir();
        } }, 'Tout réinitialiser'))),
    el('section', { class: 'panneau', 'aria-labelledby': 'titre-stat' },
      el('div', { class: 'stat-entete' },
        el('div', {}, titre, resume),
        el('div', { class: 'actions' },
          el('fieldset', { class: 'stat-vues' }, el('legend', { class: 'visuellement-cache' }, 'Présentation'),
            boutons('vue', Object.fromEntries(Object.entries(VUES).map(([v, [nom, dessin]]) => [v, [icone(dessin), nom]])), r.vue, (v) => changer({ vue: v }, false), 'segments')),
          el('button', { type: 'button', class: 'secondaire', 'data-info': 'Télécharge ces chiffres dans un fichier CSV, à ouvrir avec Excel ou LibreOffice.', onclick: exporter }, icone('telecharger'), 'Exporter'))),
      resultat, notes),
  );

  /** Met les réglages à l'écran en accord avec les choix faits. */
  function adapter() {
    if (r.croisement === r.critere) r.croisement = '';
    croisement.replaceChildren(el('option', { value: '' }, 'Rien'), ...options.criteres.filter((c) => c.code !== r.critere).map((c) => el('option', { value: c.code, selected: c.code === r.croisement }, c.titre)));
    const parAge = r.critere === 'age' || r.croisement === 'age';
    champTranches.hidden = !parAge;
    champBornes.hidden = !parAge || r.tranches !== 'perso';
    const n = Object.keys(r.filtres).length;
    compteFiltres.hidden = !n;
    compteFiltres.textContent = `${n} filtre${n > 1 ? 's' : ''}`;
    const vue = zone.querySelector(`input[name="vue"][value="${r.vue}"]`);
    if (vue) vue.checked = true;
  }

  async function charger() {
    const numero = ++demande;
    resultat.setAttribute('aria-busy', 'true');
    const ages = r.tranches === 'perso' ? (lireBornes(r.bornes) ?? lireBornes(DEFAUT.bornes)).join(',') : r.tranches;
    const parametres = new URLSearchParams({ critere: r.critere, annee: r.annee, ages, ...r.filtres });
    if (r.croisement) parametres.set('croisement', r.croisement);
    try {
      const reponse = await api('GET', `/statistiques?${parametres}`);
      if (numero !== demande) return;
      donnees = { ...reponse, critere: r.critere, croisement: r.croisement };
      dessiner();
      annoncer(`${titre.textContent} : ${resume.textContent}`);
    } catch (erreur) {
      if (numero !== demande) return;
      donnees = null;
      notes.replaceChildren();
      message(resultat, erreur.message);
    } finally {
      if (numero === demande) resultat.removeAttribute('aria-busy');
    }
  }

  function preparer() {
    const croises = new Map((donnees.croisements ?? []).map((c) => [`${c.cle}|${c.serie}`, c.n]));
    return {
      critere: donnees.critere, critereSerie: donnees.croisement, titre: titres[donnees.critere], titreSerie: titres[donnees.croisement],
      categories: trier(donnees.categories, r.tri),
      series: donnees.series && trier(donnees.series, 'naturel'),
      croise: (cle, serie) => croises.get(`${cle}|${serie}`) ?? 0,
      total: donnees.total, multiple: donnees.multiple, valeurs: r.valeurs,
    };
  }

  function dessiner() {
    if (!donnees) return;
    const d = preparer();
    titre.textContent = `Élèves par ${d.titre.toLowerCase()}${d.series ? ` et ${d.titreSerie.toLowerCase()}` : ''}`;
    const choisis = Object.entries(r.filtres).map(([code, id]) => options.filtres[code].find((o) => o.id === id)?.libelle);
    resume.textContent = [`${eleves(d.total)} inscrit${d.total > 1 ? 's' : ''} en ${donnees.annee.libelle}`, ...choisis].join(' · ');
    if (!d.total) {
      notes.replaceChildren();
      return resultat.replaceChildren(el('p', { class: 'vide' }, choisis.length ? 'Aucun élève ne correspond à ces filtres.' : 'Aucun élève inscrit pour cette année.'));
    }
    resultat.replaceChildren(DESSINS[r.vue](d));
    const aPreciser = [...d.categories, ...(d.series ?? [])].some((c) => c.cle === 'a_preciser');
    const parAge = [d.critere, d.critereSerie].includes('age');
    notes.replaceChildren(...[
      r.vue === 'camembert' && d.series && `Le camembert ne montre qu’un critère. Choisissez Graphique ou Tableau pour voir aussi « ${d.titreSerie} ».`,
      donnees.multiple && 'Un élève peut suivre plusieurs cours ou avoir plusieurs tarifs : il est compté une fois dans chaque catégorie. La somme peut donc dépasser le nombre d’élèves, et 100 %.',
      r.vue === 'camembert' && d.categories.length > NB_COULEURS && `« Autres » réunit les plus petites catégories${donnees.multiple ? ' en les additionnant : un même élève peut y être compté plusieurs fois' : ''}. Le détail est dans Graphique et Tableau.`,
      parAge && 'Âge au premier jour de l’année scolaire.',
      aPreciser && el('span', {}, 'Des départements n’ont pas de discipline : ', el('a', { href: '#classes/pedagogie.departement' }, 'la préciser sur leur fiche'), '.'),
    ].filter(Boolean).map((n) => el('p', { class: 'aide' }, n)));
  }

  function exporter() {
    if (!donnees?.total) return annoncer('Aucun chiffre à exporter.');
    const d = preparer();
    const part = (n) => (100 * n / d.total).toFixed(1).replace('.', ',');
    const lignes = [
      [titre.textContent], [resume.textContent], [],
      [d.titre, ...(d.series ?? []).map((s) => s.libelle), 'Élèves', 'Part des élèves (%)'],
      ...d.categories.map((c) => [c.libelle, ...(d.series ?? []).map((s) => d.croise(c.cle, s.cle)), c.n, part(c.n)]),
      [], ['Nombre d’élèves (chacun compté une fois)', d.total],
    ];
    const url = URL.createObjectURL(new Blob([csv(lignes)], { type: 'text/csv;charset=utf-8' }));
    el('a', { href: url, download: `statistiques-${d.critere}${d.critereSerie ? `-${d.critereSerie}` : ''}-${donnees.annee.libelle.replace(/[^\w-]+/g, '-')}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    annoncer('Fichier CSV téléchargé.');
  }

  adapter();
  await charger();
}

/** Écarte les choix gardés qui n'existent plus (année supprimée, droit retiré…). */
function valider(r, options) {
  const codes = options.criteres.map((c) => c.code);
  if (!codes.includes(r.critere)) r.critere = codes[0];
  if (!codes.includes(r.croisement)) r.croisement = '';
  if (!options.annees.some((a) => a.id === r.annee)) r.annee = options.annees[0].id;
  if (!Object.hasOwn(VUES, r.vue)) r.vue = DEFAUT.vue;
  if (!Object.hasOwn(TRANCHES, r.tranches)) r.tranches = DEFAUT.tranches;
  r.filtres = Object.fromEntries(Object.entries(r.filtres).filter(([code, id]) => options.filtres[code]?.some((o) => o.id === id)));
  return r;
}
