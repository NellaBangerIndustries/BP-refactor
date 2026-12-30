// Confirmations et alertes : <dialog> natif (focus retenu dedans, Échap pour annuler, focus rendu à la fermeture).

import { el } from './commun.js';

let numero = 0;

function ouvrir(texte, boutons) {
  return new Promise((resoudre) => {
    const id = `dialogue-${++numero}`;
    const dialogue = el('dialog', { class: 'dialogue', 'aria-labelledby': id },
      el('form', { method: 'dialog' },
        el('p', { id }, texte),
        el('div', { class: 'actions' }, boutons.map((b) => el('button', { value: b.valeur, class: b.classe, autofocus: b.focus }, b.texte)))));
    dialogue.addEventListener('close', () => {
      dialogue.remove();
      resoudre(dialogue.returnValue === 'oui');
    });
    document.body.append(dialogue);
    dialogue.showModal();
  });
}

/** Vrai si la personne confirme. « Annuler » a le focus : Entrée par réflexe ne supprime rien. */
export const confirmer = (texte, action = 'Confirmer', classe = 'danger') =>
  ouvrir(texte, [{ texte: 'Annuler', valeur: 'non', classe: 'secondaire', focus: true }, { texte: action, valeur: 'oui', classe }]);

export const avertir = (texte) => ouvrir(texte, [{ texte: 'Fermer', valeur: 'non', focus: true }]);
