// Fiches commencées puis laissées : personnes sans famille ni catégorie, familles vides, élèves jamais inscrits.

import { api, el, tableau } from './commun.js';
import { avertir, confirmer } from './dialogues.js';
import { peut } from './etat.js';
import { pour } from './formulaires.js';

const dateFr = (d) => d.split('-').reverse().join('/');
const TYPES = {
  personne: { titre: 'Personne', entite: 'personnes.personne', manque: 'Ni famille, ni catégorie (élève, enseignant…)', effet: 'La personne est retirée.' },
  eleve: { titre: 'Élève', entite: 'personnes.eleve', manque: 'Jamais inscrit à une année scolaire', effet: 'Seule la fiche élève est retirée, pas la personne ni sa famille.' },
  foyer: { titre: 'Famille', entite: 'personnes.foyer', manque: 'Aucun membre', effet: 'La famille est retirée.' },
};

/** Onglet « Fiches abandonnées ». `droits` : { modifier } ; `apres(texte)` annonce et redessine l'écran. */
export async function afficherFichesAbandonnees(zone, droits, apres) {
  const lignes = await api('GET', '/fiches-abandonnees');
  const inscrire = peut('inscriptions.gerer') && peut('personnes.modifier');
  const supprimer = async (l, bouton) => {
    const t = TYPES[l.type];
    if (!(await confirmer(`Supprimer « ${l.nom} » (${t.titre.toLowerCase()}) ? ${t.effet}`, 'Supprimer'))) return;
    bouton.disabled = true;
    try {
      await api('DELETE', `/fiches/${t.entite}`, { cle: { id: l.id } });
      await apres(`« ${l.nom} » supprimée des fiches abandonnées.`);
    } catch (erreur) {
      bouton.disabled = false;
      await avertir(erreur.message);
    }
  };
  zone.append(
    el('p', { class: 'aide' }, 'Des fiches commencées puis laissées. Terminez-les, ou supprimez-les si elles ne servent à rien. Dès qu’une fiche est complétée, elle quitte cette liste.'),
    tableau(lignes, [
      { cle: 'nom', titre: 'Nom', tri: 'nom' },
      { titre: 'Type', tri: 'type', valeurTri: (l) => TYPES[l.type].titre, rendu: (l) => TYPES[l.type].titre },
      { titre: 'Né(e) le', tri: 'naissance', valeurTri: (l) => l.naissance, rendu: (l) => (l.naissance ? dateFr(l.naissance) : '—') },
      { titre: 'Ce qui manque', rendu: (l) => TYPES[l.type].manque },
      { titre: 'Créée le', tri: 'creation', valeurTri: (l) => l.creation, rendu: (l) => dateFr(l.creation) },
      { titre: '', rendu: (l) => {
        const bouton = droits.modifier ? el('button', { type: 'button', class: 'danger' }, 'Supprimer', pour(l.nom)) : '';
        if (bouton) bouton.addEventListener('click', () => supprimer(l, bouton));
        return el('div', { class: 'actions' },
          inscrire && l.personne_id ? el('a', { class: 'bouton secondaire', href: `#inscriptions/nouvelle-inscription/${l.personne_id}` }, 'Inscrire', pour(l.nom)) : '',
          el('a', { class: 'bouton secondaire', href: `#personnes/${TYPES[l.type].entite}/${l.id}` }, 'Ouvrir', pour(l.nom)), bouton);
      } },
    ], 'Aucune fiche abandonnée.', 'Fiches abandonnées'),
    lignes.length ? el('p', { class: 'aide pagination' }, lignes.length === 500 ? 'Les 500 plus récentes.' : `${lignes.length} fiche${lignes.length > 1 ? 's' : ''}`) : '');
}
