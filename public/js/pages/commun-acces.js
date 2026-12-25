// Outils des pages sans connexion : envoi d'un formulaire, boutons « Afficher le mot de passe ».

import { api, lireFormulaire, message } from '../commun.js';

export const zoneMessage = document.getElementById('message');

/** Jeton du lien reçu par e-mail (après le #), retiré aussitôt de l'adresse et de l'historique. */
export function lireJeton() {
  const jeton = new URLSearchParams(location.hash.slice(1)).get('jeton');
  history.replaceState(null, '', location.pathname);
  return jeton;
}

for (const bouton of document.querySelectorAll('button[data-voir]')) {
  const champ = document.getElementById(bouton.dataset.voir);
  // Le texte du bouton dit ce qu'il va faire.
  bouton.addEventListener('click', () => {
    const visible = champ.type === 'text';
    champ.type = visible ? 'password' : 'text';
    bouton.firstElementChild.textContent = visible ? 'Afficher' : 'Masquer';
  });
}

export function surEnvoi(formulaire, action) {
  const bouton = formulaire.querySelector('button[type=submit]');
  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    message(zoneMessage, '');
    const invalide = [...formulaire.elements].find((c) => c.willValidate && !c.validity.valid);
    formulaire.querySelectorAll('[aria-invalid]').forEach((c) => c.removeAttribute('aria-invalid'));
    if (invalide) {
      invalide.setAttribute('aria-invalid', 'true');
      invalide.focus();
      return message(zoneMessage, invalide.validationMessage);
    }
    bouton.disabled = true;
    try {
      await action(lireFormulaire(formulaire));
    } catch (erreur) {
      message(zoneMessage, erreur.message);
    } finally {
      bouton.disabled = false;
    }
  });
}

export { api, message };
