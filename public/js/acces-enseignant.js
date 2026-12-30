// Fiche enseignant : accès au logiciel pour faire l'appel. Affiché seulement à qui gère les comptes.

import { api, el, ErreurApi } from './commun.js';
import { champ, formulaire } from './formulaires.js';

/** `apres(texte)` : annonce le résultat et redessine la fiche. Null sans le droit. */
export async function panneauAccesEnseignant(personneId, apres) {
  let compte;
  try {
    ({ compte } = await api('GET', `/utilisateurs/personne/${encodeURIComponent(personneId)}`));
  } catch (erreur) {
    if (erreur instanceof ErreurApi && erreur.statut === 403) return null;
    throw erreur;
  }
  const panneau = (...contenu) => el('section', { class: 'panneau', 'aria-labelledby': 'titre-acces-prof' }, el('h3', { id: 'titre-acces-prof' }, 'Accès pour faire l’appel'), ...contenu);
  if (compte?.enseignant) {
    const etat = !compte.actif ? 'Désactivé' : compte.en_attente ? 'Invitation envoyée' : 'Actif';
    return panneau(
      el('p', {}, 'Compte : ', el('strong', {}, compte.email), ' ', el('span', { class: compte.actif ? 'badge' : 'badge inactif' }, etat)),
      el('p', { class: 'aide' }, 'Pour le désactiver ou renvoyer un lien : ', el('a', { href: '#utilisateurs' }, 'Utilisateurs et rôles'), '.'));
  }
  const personne = compte ? {} : await api('GET', `/fiches/personnes.personne?filtre=id&valeur=${encodeURIComponent(personneId)}&limite=1`).then((r) => r.lignes[0] ?? {}, () => ({}));
  const creer = async (email) => {
    const { invitation } = await api('POST', '/utilisateurs/enseignant', { personneId, email });
    await apres(compte ? `${compte.email} peut maintenant faire l’appel.`
      : invitation === 'envoyee' ? `Accès créé : ${email} a reçu un lien pour choisir son mot de passe (valable 3 jours).`
        : `Accès créé, mais l’e-mail à ${email} n’est pas parti. Renvoyez le lien depuis Utilisateurs et rôles.`);
  };
  return panneau(
    el('p', { class: 'aide' }, 'L’enseignant verra ses séances et la liste de ses élèves. Il n’aura accès ni aux coordonnées des familles, ni à la facturation.'),
    compte
      ? formulaire([el('p', {}, 'Cette personne a déjà un compte : ', el('strong', {}, compte.email), '.')], 'Lui donner accès à l’appel', () => creer(compte.email))
      : formulaire([champ('E-mail de connexion', { name: 'email', type: 'email', required: true, autocomplete: 'off', value: personne.email ?? '' })], 'Envoyer l’invitation', ({ email }) => creer(email)));
}
