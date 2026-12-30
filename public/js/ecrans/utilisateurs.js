// Comptes de l'établissement et leurs rôles.

import { annoncer, api, el, lisible, tableau } from '../commun.js';
import { avertir, confirmer } from '../dialogues.js';
import { etat } from '../etat.js';
import { champ, formulaire, liste, pour } from '../formulaires.js';

/** Rôles d'un compte ; sans rôle, c'est un espace personnel (élève) lié à une personne. */
const rolesLisibles = (u, libelles) =>
  u.roles.length ? lisible(u.roles.map((r) => libelles.get(r) ?? r)) : u.eleve ? `Espace élève (${u.personne})` : u.personne ? `Sans rôle (${u.personne})` : 'Aucun rôle';
const INFOS_ETAT = {
  Actif: 'Peut se connecter.',
  Invité: 'N’a pas encore choisi son mot de passe.',
  Désactivé: 'Ne peut plus se connecter. Le compte peut être réactivé.',
};
const situation = (u) => (!u.actif ? 'Désactivé' : u.en_attente ? 'Invité' : 'Actif');

export async function afficherUtilisateurs(zone, _chemin, rafraichir) {
  const [utilisateurs, roles] = await Promise.all([api('GET', '/utilisateurs'), api('GET', '/utilisateurs/roles')]);
  const libelles = new Map(roles.map((r) => [r.code, r.libelle]));
  const agir = async (action, annonce) => {
    try {
      await action();
      await rafraichir();
      annoncer(annonce);
    } catch (erreur) {
      await avertir(erreur.message);
    }
  };
  const basculer = async (u) => {
    if (u.actif && !(await confirmer(`Désactiver le compte ${u.email} ? Il sera déconnecté tout de suite.`, 'Désactiver'))) return;
    await agir(() => api('PATCH', `/utilisateurs/${u.id}/actif`, { actif: !u.actif }), u.actif ? 'Compte désactivé.' : 'Compte réactivé.');
  };
  const inviter = (u) => agir(async () => {
    await api('POST', `/utilisateurs/${u.id}/invitation`);
    await avertir(`Un lien pour choisir un mot de passe a été envoyé à ${u.email}. Il est valable 3 jours.`);
  }, 'Lien envoyé.');

  zone.append(
    tableau(utilisateurs, [
      { cle: 'email', titre: 'E-mail', tri: 'email' },
      { titre: 'Rôles', rendu: (u) => rolesLisibles(u, libelles), tri: 'roles', valeurTri: (u) => rolesLisibles(u, libelles) },
      { cle: 'derniere_connexion', titre: 'Dernière connexion', tri: 'derniere_connexion' },
      { titre: 'État', info: 'Actif : peut se connecter. Invité : n’a pas encore choisi son mot de passe. Désactivé : ne peut plus se connecter.', rendu: (u) => el('span', { 'data-info': INFOS_ETAT[situation(u)], class: u.actif ? (u.en_attente ? 'badge neutre' : 'badge') : 'badge inactif' }, situation(u)), tri: 'actif', valeurTri: situation },
      { titre: '', rendu: (u) => el('div', { class: 'actions' },
        u.actif ? el('button', { type: 'button', class: 'secondaire', 'data-info': 'Envoie un e-mail pour choisir un nouveau mot de passe. Le lien est valable 3 jours.', onclick: () => inviter(u) }, 'Envoyer un lien', pour('choisir un mot de passe, ' + u.email)) : '',
        u.id === etat.compte.id ? '' : el('button', { type: 'button', class: 'secondaire', 'data-info': u.actif ? 'Déconnecte la personne et bloque sa connexion. Rien n’est effacé.' : 'La personne pourra se connecter à nouveau.', onclick: () => basculer(u) }, u.actif ? 'Désactiver' : 'Réactiver', pour(u.email))) },
    ], 'Aucun utilisateur dans cet établissement.', 'Utilisateurs'),
    el('section', { class: 'panneau', 'aria-labelledby': 'titre-nouveau' },
      el('h2', { id: 'titre-nouveau' }, 'Nouvel utilisateur'),
      el('p', { class: 'aide' }, 'Compte du personnel. La personne reçoit un e-mail pour choisir son mot de passe. L’accès d’un élève ou d’un enseignant se crée depuis sa fiche (Personnes) : c’est ce qui relie le compte à ses cours.'),
      formulaire([
        champ('E-mail', { name: 'email', type: 'email', required: true, autocomplete: 'off' }),
        liste('Rôle', 'role', roles.filter((r) => r.code !== 'enseignant').map((r) => [r.code, r.libelle])),
      ], 'Inviter', async (v) => {
        const { invitation } = await api('POST', '/utilisateurs', { email: v.email, role: v.role });
        if (invitation !== 'envoyee') await avertir('Le compte est créé, mais l’e-mail n’est pas parti. Utilisez « Envoyer un lien » pour réessayer.');
        await rafraichir();
        annoncer('Compte créé.');
      })),
    el('h2', {}, 'Rôles de l’établissement'),
    tableau(roles, [{ cle: 'libelle', titre: 'Rôle', tri: 'libelle' }, { cle: 'permissions', titre: 'Permissions' }], 'Aucun rôle.', 'Rôles de l’établissement'),
  );
}
