import { el, ErreurApi } from '../commun.js';
import { api, message, surEnvoi, zoneMessage } from './commun-acces.js';

// Déjà connecté : directement à l'accueil.
api('GET', '/auth/moi').then(() => location.replace('/'), () => undefined);

const zoneEspaces = document.getElementById('espaces');

function proposerEspaces(espaces) {
  document.getElementById('choix-espaces').replaceChildren(...espaces.map((espace, i) =>
    el('label', { class: 'choix' }, el('input', { type: 'radio', name: 'espace', value: espace.cle, checked: i === 0 }), espace.libelle)));
  zoneEspaces.hidden = false;
  zoneEspaces.querySelector('input').focus();
}

surEnvoi(document.getElementById('formulaire'), async ({ email, motDePasse, espace }) => {
  try {
    await api('POST', '/auth/connexion', { email, motDePasse, espace });
    location.replace('/');
  } catch (erreur) {
    if (!(erreur instanceof ErreurApi && erreur.statut === 409 && erreur.corps?.espaces)) throw erreur;
    proposerEspaces(erreur.corps.espaces);
    message(zoneMessage, erreur.message, 'info');
  }
});
// Autre e-mail : la liste d'espaces du précédent ne vaut plus.
document.getElementById('email').addEventListener('input', () => {
  zoneEspaces.hidden = true;
  document.getElementById('choix-espaces').replaceChildren();
});
