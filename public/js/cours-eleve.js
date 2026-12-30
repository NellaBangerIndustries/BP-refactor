// Fiche élève : ses cours de l'année, avec ajout et retrait directs.

import { api, el, ErreurApi, message, tableau } from './commun.js';
import { avertir, confirmer } from './dialogues.js';
import { pour } from './formulaires.js';
import { JOURS } from './fiches/valeurs.js';

const dateFr = (d) => d.split('-').reverse().join('/');
export const horaire = (c) => {
  if (!c.jour) return 'Horaire à définir';
  return `${JOURS[c.jour - 1]} ${c.passage ? `à ${c.passage}` : `${c.debut}-${c.fin}`}`;
};

/** Inscrit l'élève ; un cours complet demande confirmation. Renvoie null si la personne renonce. */
async function inscrire(eleveId, coursId) {
  const chemin = `/eleves/${eleveId}/cours`;
  try {
    return await api('POST', chemin, { coursId });
  } catch (erreur) {
    if (!(erreur instanceof ErreurApi && erreur.corps?.code === 'cours_complet')) throw erreur;
    if (!(await confirmer(`${erreur.message} Ajouter quand même ?`, 'Ajouter quand même'))) return null;
    return api('POST', chemin, { coursId, depasser: true });
  }
}

/**
 * Département puis cours. `disponibles()` : cours encore proposés ; `departement` : choisi d'abord,
 * les autres restent possibles. `rafraichir()` relit la liste.
 */
export function choixCours(disponibles, departement) {
  const cours = el('select', { name: 'cours' });
  const departements = [...new Map(disponibles().map((c) => [c.departement_id, c.departement]))];
  const parDefaut = departements.some(([id]) => id === departement) ? departement : '';
  const filtre = el('select', { onchange: () => rafraichir() },
    el('option', { value: '' }, 'Tous les départements'),
    departements.map(([id, libelle]) => el('option', { value: id, selected: id === parDefaut }, libelle)));
  const rafraichir = () => cours.replaceChildren(
    el('option', { value: '' }, '— choisir —'),
    ...disponibles().filter((c) => !filtre.value || c.departement_id === filtre.value).map((c) =>
      el('option', { value: c.id },
        `${c.nom} — ${horaire(c)}${c.capacite ? ` — ${c.inscrits}/${c.capacite} inscrits${c.complet ? ', complet' : ''}` : ''}`)));
  rafraichir();
  return { champs: [el('label', {}, 'Département', filtre), el('label', {}, 'Cours à ajouter', cours)], select: cours, rafraichir };
}

/** `droits` : { modifier } ; `apres()` : redessine la fiche (l'inscription à l'année a pu être créée). */
export async function panneauCoursEleve(eleveId, droits, apres) {
  const zone = el('div');
  const panneau = el('section', { class: 'panneau', 'aria-labelledby': 'titre-cours-eleve' }, el('h3', { id: 'titre-cours-eleve' }, 'Cours de l’élève'), zone);

  const afficher = async (annee) => {
    const d = await api('GET', `/eleves/${eleveId}/cours${annee ? `?annee=${annee}` : ''}`);
    if (!d.annee) return zone.replaceChildren(el('p', { class: 'vide' }, 'Créez d’abord une année scolaire dans Mon établissement.'));
    const choixAnnee = d.annees.length > 1
      ? el('label', { class: 'champ-annee' }, 'Année scolaire',
          el('select', { onchange: (e) => {
            const valeur = e.target.value;
            afficher(valeur).then(() => zone.querySelector('.champ-annee select')?.focus(), (erreur) => avertir(erreur.message));
          } }, d.annees.map((a) => el('option', { value: a.id, selected: a.id === d.annee }, a.libelle))))
      : '';
    const retirer = async (c) => {
      if (!(await confirmer(`Retirer « ${c.nom} » (${horaire(c)}) à cet élève ? S’il l’a déjà suivi, ses absences et évaluations sont gardées.`, 'Retirer'))) return;
      try {
        const { efface } = await api('DELETE', `/eleves/${eleveId}/cours/${c.id}`);
        await apres(efface ? `« ${c.nom} » retiré.` : `« ${c.nom} » arrêté à la date du jour.`);
      } catch (erreur) {
        await avertir(erreur.message);
      }
    };
    zone.replaceChildren(
      choixAnnee,
      tableau(d.cours, [
        { cle: 'nom', titre: 'Cours' },
        { cle: 'departement', titre: 'Département' },
        { titre: 'Horaire', rendu: horaire },
        { titre: 'Enseignant', rendu: (c) => c.enseignant ?? '—' },
        { titre: 'Depuis', rendu: (c) => (c.actif ? dateFr(c.entree) : `Arrêté le ${dateFr(c.sortie)}`) },
        { titre: '', rendu: (c) => (droits.modifier && c.actif
          ? el('div', { class: 'actions' }, el('button', { type: 'button', class: 'danger', 'data-info': 'Un cours déjà suivi est arrêté à la date du jour : ses absences et évaluations sont gardées.', onclick: () => retirer(c) }, 'Retirer', pour(`${c.nom}, ${horaire(c)}`)))
          : '') },
      ], 'Aucun cours pour cette année.', 'Cours de l’élève'),
      droits.modifier && d.annees.find((a) => a.id === d.annee).ouverte ? formulaireAjout(d) : '');
  };

  /** Département puis cours : le département de l'élève est proposé d'abord, les autres restent possibles. */
  function formulaireAjout(d) {
    if (!d.disponibles.length) return el('p', { class: 'aide' }, 'Aucun autre cours à proposer pour cette année.');
    const { champs, select: cours } = choixCours(() => d.disponibles, d.departement);
    const zoneMessage = el('div', { class: 'pleine' });
    const bouton = el('button', { type: 'submit' }, 'Ajouter le cours');
    const form = el('form', { class: 'formulaire grille', novalidate: true },
      champs,
      zoneMessage,
      el('div', { class: 'actions pleine' }, bouton,
        el('button', { type: 'button', class: 'secondaire', onclick: () => {
          if (bouton.disabled) return; // ajout en cours
          const neuf = formulaireAjout(d);
          form.replaceWith(neuf);
          neuf.querySelector('select').focus();
        } }, 'Annuler')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!cours.value) {
        cours.focus();
        return message(zoneMessage, 'Choisissez un cours.');
      }
      const choisi = d.disponibles.find((c) => c.id === cours.value);
      bouton.disabled = true;
      try {
        const resultat = await inscrire(eleveId, choisi.id);
        if (!resultat) return void (bouton.disabled = false);
        const { conflits } = resultat;
        if (conflits.length) await avertir(`Cours ajouté, mais il tombe en même temps que : ${conflits.join(', ')}. Vérifiez l’emploi du temps de l’élève.`);
        await apres(`« ${choisi.nom} » ajouté.`);
      } catch (erreur) {
        message(zoneMessage, erreur.message);
        bouton.disabled = false;
      }
    });
    return form;
  }

  await afficher();
  return panneau;
}
