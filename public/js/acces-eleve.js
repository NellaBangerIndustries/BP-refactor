// Fiche élève : accès de l'élève à son espace (compte sans rôle, lié à sa personne).
// Réservé à l'administration : sans ce droit, l'API répond 403 et le panneau ne s'affiche pas.

import { api, el, ErreurApi } from './commun.js';
import { champ, formulaire } from './formulaires.js';

const dateHeure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Panneau « Accès à l'espace élève » pour la personne `personneId`.
 * `apres(texte)` : appelé après la création, pour annoncer le résultat et redessiner la fiche.
 * Renvoie null si le compte connecté n'a pas le droit de gérer les comptes.
 */
export async function panneauAccesEleve(personneId, apres) {
  let compte;
  try {
    ({ compte } = await api('GET', `/utilisateurs/personne/${encodeURIComponent(personneId)}`));
  } catch (erreur) {
    if (erreur instanceof ErreurApi && erreur.statut === 403) return null;
    throw erreur;
  }
  const titre = el('h3', { id: 'titre-acces-eleve' }, 'Accès à l’espace élève');
  const panneau = (...contenu) => el('section', { class: 'panneau', 'aria-labelledby': 'titre-acces-eleve' }, titre, ...contenu);

  if (compte) {
    return panneau(
      el('p', {}, 'Compte : ', el('strong', {}, compte.email), ' ',
        el('span', { class: compte.actif ? 'badge' : 'badge inactif', 'data-info': !compte.actif ? 'L’élève ne peut plus se connecter.' : compte.en_attente ? 'L’élève n’a pas encore choisi son mot de passe.' : 'L’élève peut se connecter à son espace.' }, !compte.actif ? 'Désactivé' : compte.en_attente ? 'Invitation envoyée' : 'Actif')),
      el('p', { class: 'aide' },
        compte.derniere_connexion ? `Dernière connexion : ${dateHeure.format(new Date(compte.derniere_connexion))}. ` : 'Jamais connecté. ',
        compte.personnel
          ? 'Ce compte a aussi des rôles dans l’établissement (personnel). '
          : 'L’élève ne voit que ses cours, ses séances, ses absences et ses prêts. ',
        'Pour le désactiver : ', el('a', { href: '#utilisateurs' }, 'Utilisateurs et rôles'), '.'));
  }

  // E-mail de la fiche personne, proposé par défaut.
  const personne = await api('GET', `/fiches/personnes.personne?filtre=id&valeur=${encodeURIComponent(personneId)}&limite=1`)
    .then((r) => r.lignes[0] ?? {}, () => ({}));
  const form = formulaire([
    champ('E-mail de connexion', { name: 'email', type: 'email', required: true, autocomplete: 'off', value: personne.email ?? '' }),
  ], 'Envoyer l’invitation', async ({ email }) => {
    const { invitation } = await api('POST', '/utilisateurs/eleve', { personneId, email });
    await apres(invitation === 'envoyee'
      ? `Accès créé : ${email} a reçu un lien pour choisir son mot de passe (valable 3 jours).`
      : `Accès créé, mais l’e-mail à ${email} n’est pas parti. Renvoyez l’invitation depuis Utilisateurs et rôles.`);
  });
  return panneau(
    el('p', { class: 'aide' }, 'L’élève n’a pas encore d’accès. Il pourra se connecter pour voir uniquement ses cours, ses prochaines séances, ses absences et ses prêts.'),
    form);
}
