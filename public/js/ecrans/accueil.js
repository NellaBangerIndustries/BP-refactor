// Accueil : chiffres et séances du jour (nouvelle interface), raccourcis, compte.

import { api, el } from '../commun.js';
import { aUnEspace, aUnEtablissement, estPersonnel, estSuperAdmin, etat } from '../etat.js';
import { icone } from '../icones.js';
import { panneauRecherche } from '../recherche.js';
import { reglage } from '../reglages.js';

const TUILES = [
  ['eleves', 'Élèves', 'personnes/personnes.eleve', 'Tous les élèves enregistrés, archivés compris.'],
  ['enseignants', 'Enseignants', 'personnes/personnes.enseignant', 'Tous les enseignants enregistrés.'],
  ['cours', 'Cours cette année', 'cours/pedagogie.cours', 'Les créneaux de l’année scolaire à la date du jour.'],
  ['rappels', 'Rappels matériel', 'materiel/rappels-materiel', 'Entretiens, interventions, prêts et locations proches de l’échéance ou en retard.', true],
  ['prets', 'Prêts en retard', 'materiel/ressources.pret', 'Matériel ou salles dont la date de retour prévue est passée.', true],
  ['emprunts', 'Emprunts en retard', 'mediatheque/ressources.emprunt_media', 'Partitions, livres ou disques qui auraient dû être rendus.', true],
];

/** Ce que la liste du jour ne montre pas : le professeur et le nombre d'élèves. */
const detailSeance = (s) => [
  s.enseignant && `Avec ${s.enseignant}`,
  s.inscrits !== null && `${s.inscrits} élève${s.inscrits > 1 ? 's' : ''} inscrit${s.inscrits > 1 ? 's' : ''}`,
].filter(Boolean).join(' · ') || undefined;

async function tableauDeBord() {
  const { chiffres, seances } = await api('GET', '/tableau-de-bord');
  const date = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  return [
    el('ul', { class: 'tuiles', 'aria-label': 'Chiffres clés' }, TUILES.filter(([cle]) => chiffres[cle] !== null).map(([cle, titre, lien, info, retard]) =>
      el('li', {}, el('a', { class: retard && chiffres[cle] ? 'tuile alerte' : 'tuile', href: `#${lien}`, 'data-info': info },
        el('span', { class: 'tuile-titre' }, titre), el('strong', {}, chiffres[cle].toLocaleString('fr-FR')))))),
    el('section', { class: 'panneau', 'aria-labelledby': 'titre-jour' },
      el('h2', { id: 'titre-jour' }, `Aujourd’hui, ${date}`),
      seances.length
        ? el('ol', { class: 'journee' }, seances.map((s) => el('li', {},
            el('time', {}, `${s.debut} – ${s.fin}`),
            el('a', { href: `#cours/pedagogie.seance/${s.id}`, 'data-info': detailSeance(s) }, s.titre),
            el('span', { class: 'aide' }, s.salle ?? 'Salle non précisée'),
            s.statut === 'annulee' ? el('span', { class: 'badge inactif' }, 'Annulée') : '')))
        : el('p', { class: 'vide' }, 'Aucune séance aujourd’hui.'),
      el('a', { href: '#cours/pedagogie.seance' }, 'Voir toutes les séances')),
  ];
}

export async function afficherAccueil(zone, _chemin, _rafraichir, sections) {
  const { compte } = etat;
  const moderne = reglage('interface') === 'moderne';
  const raccourcis = sections.filter((s) => !['accueil', 'profil', 'parametres'].includes(s.id));
  zone.append(el('p', { class: 'aide' }, `Bonjour ${compte.nom ?? compte.email}. Que souhaitez-vous faire ?`));
  // Sans établissement choisi, seules les sections qui n'en dépendent pas s'ouvrent.
  if (estPersonnel()) zone.append(panneauRecherche(sections.filter((s) => aUnEtablissement() || !s.etablissement), { fiches: aUnEtablissement() }));
  if (moderne && estPersonnel() && aUnEtablissement()) zone.append(...(await tableauDeBord()));
  if (estSuperAdmin() && !aUnEtablissement()) {
    zone.append(el('p', { class: 'message info' }, el('span', {}, 'Commencez par ', el('a', { href: '#etablissements' }, 'choisir un établissement'), '.')));
  }
  if (!estPersonnel() && !aUnEspace()) zone.append(el('p', { class: 'message info' }, 'Ce compte n’a pas encore d’espace : rapprochez-vous de l’établissement.'));
  if (raccourcis.length) {
    zone.append(
      el('h2', { class: moderne ? 'titre-raccourcis' : 'visuellement-cache' }, 'Raccourcis'),
      el('ul', { class: 'cartes' }, raccourcis.map((s) =>
        el('li', {}, el('a', { class: 'carte-lien', href: `#${s.id}` }, el('strong', {}, icone(s.id), s.titre), el('span', {}, s.description))))));
  }
}
