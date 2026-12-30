// Mon profil : ses coordonnées, son adresse de connexion, son mot de passe, ses appareils, ses données.

import { annoncer, api, el, lisible, tableau } from '../commun.js';
import { lierCodePostalVille } from '../communes.js';
import { avertir } from '../dialogues.js';
import { champ, formulaire } from '../formulaires.js';

const panneau = (id, titre, ...contenu) => el('section', { class: 'panneau', 'aria-labelledby': id }, el('h2', { id }, titre), ...contenu);
const actuel = () => champ('Mot de passe actuel', { name: 'actuel', type: 'password', required: true, autocomplete: 'current-password' });

const COORDONNEES = [
  ['E-mail de contact', { name: 'email', type: 'email', autocomplete: 'email' }],
  ['Téléphone mobile', { name: 'telephone_mobile', type: 'tel', autocomplete: 'tel' }],
  ['Téléphone fixe', { name: 'telephone_fixe', type: 'tel' }],
  ['Adresse', { name: 'adresse_ligne1', autocomplete: 'address-line1' }],
  ['Complément d’adresse', { name: 'adresse_ligne2', autocomplete: 'address-line2' }],
  ['Ville', { name: 'ville', autocomplete: 'address-level2' }],
  ['Code postal', { name: 'code_postal', autocomplete: 'postal-code', inputmode: 'numeric' }],
];

export async function afficherProfil(zone, _chemin, rafraichir) {
  const [p, appareils] = await Promise.all([api('GET', '/profil'), api('GET', '/profil/appareils')]);
  const identite = p.personne ? [p.personne.prenom, p.personne.nom].filter(Boolean).join(' ') : p.nom;

  zone.append(panneau('p-identite', 'Mon compte',
    el('dl', { class: 'fiche' },
      identite ? [el('dt', {}, 'Nom'), el('dd', {}, identite)] : '',
      el('dt', {}, 'Adresse de connexion'), el('dd', {}, p.email),
      p.etablissement ? [el('dt', {}, 'Établissement'), el('dd', {}, p.etablissement)] : '',
      el('dt', {}, 'Rôle'), el('dd', {}, p.roles.join(', ') || 'Espace personnel')),
    p.personne ? el('p', { class: 'aide' }, 'Une erreur dans votre nom ou votre date de naissance ? Demandez la correction au secrétariat.') : ''));

  if (p.type === 'super_admin') {
    zone.append(panneau('p-nom', 'Nom affiché', formulaire(
      [champ('Nom', { name: 'nom', required: true, maxlength: 200, value: p.nom, autocomplete: 'name' })], 'Enregistrer',
      async ({ nom }) => { await api('PATCH', '/profil/nom', { nom }); await rafraichir(); annoncer('Nom enregistré.'); })));
  }

  if (p.personne) {
    const coordonnees = formulaire(COORDONNEES.map(([libelle, a]) => champ(libelle, { ...a, value: p.personne[a.name] ?? undefined })), 'Enregistrer mes coordonnées',
      async (v) => {
        await api('PATCH', '/profil/coordonnees', Object.fromEntries(COORDONNEES.map(([, a]) => [a.name, v[a.name] ?? null])));
        return 'Coordonnées enregistrées.';
      });
    lierCodePostalVille(coordonnees);
    zone.append(panneau('p-coordonnees', 'Mes coordonnées',
      el('p', { class: 'aide' }, 'Visibles par le personnel autorisé de votre établissement. Tous ces champs sont facultatifs.'),
      coordonnees));
  }

  zone.append(panneau('p-mdp', 'Mot de passe', formulaire([
    actuel(),
    champ('Nouveau mot de passe', { name: 'nouveau', type: 'password', required: true, minlength: 12, autocomplete: 'new-password' }, '12 caractères au moins. Une phrase de plusieurs mots est facile à retenir.'),
    champ('Nouveau mot de passe, encore une fois', { name: 'confirmation', type: 'password', required: true, autocomplete: 'new-password' }),
  ], 'Changer le mot de passe', async (v, form) => {
    if (v.nouveau !== v.confirmation) throw new Error('Les deux saisies du nouveau mot de passe sont différentes.');
    await api('POST', '/profil/mot-de-passe', { actuel: v.actuel, nouveau: v.nouveau });
    form.reset();
    return 'Mot de passe changé. Vos autres appareils sont déconnectés.';
  })));

  if (p.type !== 'super_admin') {
    zone.append(panneau('p-email', 'Adresse de connexion', formulaire([
      champ('Nouvelle adresse e-mail', { name: 'email', type: 'email', required: true, autocomplete: 'email' }, 'Elle ne remplace l’actuelle qu’après un clic sur le lien que vous y recevrez.'),
      actuel(),
    ], 'Envoyer le lien de confirmation', async (v, form) => {
      const { message } = await api('POST', '/profil/email', { email: v.email, actuel: v.actuel });
      form.reset();
      return message;
    })));
  }

  const autres = appareils.filter((a) => !a.actuel).length;
  zone.append(
    panneau('p-appareils', 'Appareils connectés',
      tableau(appareils, [
        { titre: 'Appareil', rendu: (a) => [a.navigateur, a.actuel ? ' (celui-ci)' : ''].join('') },
        { titre: 'Connecté depuis', rendu: (a) => lisible(a.connexion) },
        { titre: 'Dernière activité', rendu: (a) => lisible(a.activite) },
      ], 'Aucun appareil.', 'Appareils connectés'),
      autres ? el('button', { type: 'button', class: 'secondaire', 'data-info': 'Ferme votre session partout, sauf ici.', onclick: async () => {
        try {
          await api('DELETE', '/profil/appareils');
          await rafraichir();
          annoncer('Autres appareils déconnectés.');
        } catch (erreur) { await avertir(erreur.message); }
      } }, 'Déconnecter les autres appareils') : ''),
    panneau('p-donnees', 'Mes données personnelles',
      el('p', {}, 'Vous pouvez récupérer une copie des données liées à votre compte. '),
      el('div', { class: 'actions' },
        el('a', { class: 'bouton secondaire', href: '/api/profil/export', download: 'mes-donnees.json' }, 'Télécharger mes données'),
        el('a', { href: '/confidentialite' }, 'Confidentialité et droits'))),
  );
}
