// Réinscriptions : reconduire pour l'année suivante les élèves dont l'inscription est complétée.

import { api, el, tableau } from './commun.js';
import { avertir, confirmer } from './dialogues.js';
import { pour } from './formulaires.js';
import { libelleValeur } from './fiches/valeurs.js';

const ETATS = {
  a_reinscrire: { titre: 'À réinscrire', classe: 'badge neutre', info: 'Inscription complétée : l’élève peut être réinscrit.' },
  incomplete: { titre: 'Inscription à compléter', classe: 'badge inactif', info: 'Mettez « Dossier complet » à Oui sur son inscription de cette année.' },
  faite: { titre: 'Déjà inscrit', classe: 'badge', info: 'Une inscription existe déjà pour l’année suivante.' },
};
const s = (n) => (n > 1 ? 's' : '');

/** Réinscrit après confirmation ; `apres(texte)` annonce le résultat et redessine l'écran. */
async function reinscrire(lignes, vers, bouton, apres) {
  const qui = lignes.length === 1 ? lignes[0].eleve : `${lignes.length} élèves`;
  if (!(await confirmer(`Réinscrire ${qui} pour ${vers.libelle} ? Le foyer, le cursus et le site sont repris. Les cours seront à choisir pour la nouvelle année.`, 'Réinscrire'))) return;
  bouton.disabled = true;
  try {
    const { reinscrits, annee } = await api('POST', '/reinscriptions', { inscriptionIds: lignes.map((l) => l.id) });
    await apres(lignes.length === 1 ? `${qui} : réinscription faite pour ${annee}.` : `${reinscrits} élève${s(reinscrits)} réinscrit${s(reinscrits)} pour ${annee}.`);
  } catch (erreur) {
    bouton.disabled = false;
    await avertir(erreur.message);
  }
}

const absence = (d) => (!d.depuis
  ? 'Aucune année scolaire n’est en cours. Réglez-la dans Mon établissement › Années scolaires.'
  : `Pour réinscrire les élèves de ${d.depuis.libelle}, créez d’abord l’année scolaire suivante dans Mon établissement › Années scolaires.`);

/** Onglet « Réinscriptions ». `droits` : { modifier }. */
export async function afficherReinscriptions(zone, droits, apres) {
  const d = await api('GET', '/reinscriptions');
  if (!d.vers) return zone.append(el('p', { class: 'vide' }, absence(d)));
  const nombre = (etat) => d.lignes.filter((l) => l.etat === etat).length;
  const prets = d.lignes.filter((l) => l.etat === 'a_reinscrire');
  const liste = el('div');
  const dessiner = (etat) => liste.replaceChildren(tableau(d.lignes.filter((l) => !etat || l.etat === etat), [
    { cle: 'eleve', titre: 'Élève', tri: 'eleve' },
    { titre: 'Cursus', tri: 'cursus', valeurTri: (l) => l.cursus, rendu: (l) => l.cursus ?? '—' },
    { titre: 'Site', tri: 'site', valeurTri: (l) => l.site, rendu: (l) => l.site ?? '—' },
    { titre: `Situation pour ${d.vers.libelle}`, tri: 'etat', info: 'À réinscrire : l’inscription de cette année est complétée. À compléter : son dossier ne l’est pas encore.', rendu: (l) => el('span', { class: ETATS[l.etat].classe, 'data-info': ETATS[l.etat].info },
      l.etat === 'faite' ? libelleValeur('statut', l.suivante_statut) : ETATS[l.etat].titre) },
    { titre: '', rendu: (l) => {
      const lien = (id, texte) => el('a', { class: 'bouton secondaire', href: `#inscriptions/pedagogie.inscription/${id}` }, texte, pour(l.eleve));
      if (l.etat === 'faite') return el('div', { class: 'actions' }, lien(l.suivante_id, 'Ouvrir'));
      if (l.etat === 'incomplete') return el('div', { class: 'actions' }, lien(l.id, droits.modifier ? 'Compléter' : 'Ouvrir'));
      if (!droits.modifier) return '';
      const bouton = el('button', { type: 'button', class: 'secondaire' }, 'Réinscrire', pour(l.eleve));
      bouton.addEventListener('click', () => reinscrire([l], d.vers, bouton, apres));
      return el('div', { class: 'actions' }, bouton);
    } },
  ], 'Aucun élève dans cette situation.', 'Réinscriptions'));

  const tous = droits.modifier && prets.length > 1
    ? el('button', { type: 'button', class: 'accent' }, `Réinscrire les ${prets.length} élèves prêts`)
    : '';
  if (tous) tous.addEventListener('click', () => reinscrire(prets, d.vers, tous, apres));
  zone.append(
    el('p', { class: 'aide' }, `Élèves inscrits en ${d.depuis.libelle}, à reconduire pour ${d.vers.libelle}. Une réinscription est possible quand l’inscription ${d.depuis.libelle} est complétée (« Dossier complet » à Oui). Pour un nouvel élève, passez par l’onglet Inscriptions.`),
    el('div', { class: 'barre' },
      el('label', {}, 'Afficher', el('select', { onchange: (e) => dessiner(e.target.value) },
        el('option', { value: '' }, `Tous (${d.lignes.length})`),
        Object.entries(ETATS).map(([etat, { titre }]) => el('option', { value: etat }, `${titre} (${nombre(etat)})`)))),
      el('span', { class: 'espace-flexible' }), tous),
    liste);
  dessiner('');
}

/** Sur une inscription de l'année en cours : sa réinscription. Null si elle n'est pas concernée. */
export async function panneauReinscription(inscriptionId, droits, apres) {
  const d = await api('GET', '/reinscriptions');
  const l = d.lignes.find((x) => x.id === inscriptionId);
  if (!l) return null;
  const contenu = [];
  if (l.etat === 'faite') {
    contenu.push(el('p', {}, `Inscription ${d.vers.libelle} : ${libelleValeur('statut', l.suivante_statut)}. `,
      el('a', { href: `#inscriptions/pedagogie.inscription/${l.suivante_id}` }, `Ouvrir l’inscription ${d.vers.libelle}`)));
  } else if (l.etat === 'incomplete') {
    contenu.push(el('p', { class: 'aide' }, 'Pour réinscrire cet élève, complétez d’abord cette inscription : mettez « Dossier complet » à Oui, puis enregistrez.'));
  } else {
    contenu.push(el('p', { class: 'aide' }, 'Cette inscription est complétée. Le foyer, le cursus et le site seront repris ; les cours seront à choisir.'));
    if (droits.modifier) {
      const bouton = el('button', { type: 'button', class: 'accent' }, `Réinscrire pour ${d.vers.libelle}`);
      bouton.addEventListener('click', () => reinscrire([l], d.vers, bouton, apres));
      contenu.push(bouton);
    }
  }
  return el('section', { class: 'panneau', 'aria-labelledby': 'titre-reinscription' }, el('h3', { id: 'titre-reinscription' }, `Réinscription pour ${d.vers.libelle}`), contenu);
}
