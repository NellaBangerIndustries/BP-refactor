// Rappels du matériel : entretiens, interventions, prêts et locations qui arrivent à échéance.

import { api, el, tableau } from './commun.js';
import { formulaire, liste, pour } from './formulaires.js';

const TYPES = {
  entretien: { titre: 'Entretien', reglage: 'Entretiens prévus', entite: 'ressources.maintenance' },
  intervention: { titre: 'Intervention', reglage: 'Interventions à venir', entite: 'ressources.prestation' },
  pret: { titre: 'Prêt', reglage: 'Fin d’un prêt', entite: 'ressources.pret' },
  location: { titre: 'Location', reglage: 'Fin d’une location', entite: 'ressources.pret' },
};
const DELAIS = [
  ['1_semaine', '1 semaine avant'], ['2_semaines', '2 semaines avant'], ['1_mois', '1 mois avant'],
  ['2_mois', '2 mois avant'], ['3_mois', '3 mois avant'], ['jamais', 'Pas de rappel'],
];
const OUI_NON = [['oui', 'Oui'], ['non', 'Non']];
const s = (n) => (n > 1 ? 's' : '');

/** « Dans 12 jours », « Aujourd’hui », « En retard de 3 jours ». */
export function delaiRestant(jours) {
  if (jours === 0) return 'Aujourd’hui';
  if (jours === 1) return 'Demain';
  return jours > 0 ? `Dans ${jours} jours` : `En retard de ${-jours} jour${s(-jours)}`;
}

/** « 5 rappels, dont 2 en retard » */
export function resume(rappels) {
  const retards = rappels.filter((r) => r.jours < 0).length;
  return `${rappels.length} rappel${s(rappels.length)}${retards ? `, dont ${retards} en retard` : ''}`;
}

/** En tête de l'inventaire ; rien s'il n'y a pas de rappel. */
export async function bandeauRappels() {
  const { rappels } = await api('GET', '/materiel/rappels');
  if (!rappels.length) return '';
  return el('p', { class: 'message info' },
    el('span', {}, `${resume(rappels)}. `, el('a', { href: '#materiel/rappels-materiel' }, 'Voir les rappels')));
}

/** Onglet « Rappels » : les échéances, puis le réglage des délais. */
export async function afficherRappels(zone, _droits, apres) {
  const { reglages, rappels } = await api('GET', '/materiel/rappels');
  const form = formulaire(
    [
      ...Object.entries(TYPES).map(([type, { reglage }]) => liste(reglage, type, DELAIS, reglages[type])),
      liste('E-mail au secrétariat', 'email_secretariat', OUI_NON, reglages.email_secretariat),
      liste('E-mail à l’emprunteur', 'email_emprunteur', OUI_NON, reglages.email_emprunteur),
    ],
    'Enregistrer les réglages',
    async (valeurs) => {
      await api('POST', '/materiel/rappels/reglages', valeurs);
      await apres('Réglages des rappels enregistrés.');
    });
  form.classList.add('grille');
  zone.append(
    el('p', { class: 'aide' }, rappels.length ? `${resume(rappels)}. ` : '', 'Un rappel disparaît quand l’entretien est marqué réalisé, le retour enregistré ou la date de l’intervention passée.'),
    tableau(rappels, [
      { titre: 'Type', tri: 'type', valeurTri: (r) => TYPES[r.type].titre, rendu: (r) => TYPES[r.type].titre },
      { titre: 'Matériel ou salle', tri: 'objet', valeurTri: (r) => r.objet, rendu: (r) => r.objet },
      { titre: 'Détail', info: 'Ce qui est à faire, ou la personne qui a emprunté.', tri: 'detail', valeurTri: (r) => r.detail, rendu: (r) => r.detail ?? '—' },
      { titre: 'Échéance', tri: 'echeance', valeurTri: (r) => r.echeance, rendu: (r) => r.echeance.split('-').reverse().join('/') },
      { titre: 'Situation', tri: 'jours', valeurTri: (r) => r.jours, rendu: (r) => el('span', { class: r.jours < 0 ? 'badge inactif' : 'badge neutre' }, delaiRestant(r.jours)) },
      { titre: '', rendu: (r) => el('div', { class: 'actions' }, el('a', { class: 'bouton secondaire', href: `#materiel/${TYPES[r.type].entite}/${r.id}` }, 'Ouvrir', pour(`${TYPES[r.type].titre}, ${r.objet}`))) },
    ], 'Aucune échéance proche.', 'Rappels'),
    el('section', { class: 'panneau', 'aria-labelledby': 'titre-delais' },
      el('h2', { id: 'titre-delais' }, 'Quand prévenir ?'),
      el('p', { class: 'aide' }, 'Réglage commun à tout l’établissement. Chaque rappel part une seule fois par e-mail. L’emprunteur est prévenu avant la fin du prêt, jamais après ; pour un élève mineur, ce sont ses responsables.'),
      form),
  );
}
