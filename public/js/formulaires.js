// Briques de formulaire communes aux écrans.

import { annoncer, el, lireFormulaire, message } from './commun.js';

export const champ = (libelle, attributs, aide) => {
  const id = `f-${attributs.name}-${Math.random().toString(36).slice(2, 7)}`;
  return el('div', { class: 'champ' },
    el('label', { for: id }, libelle),
    el('input', { id, 'aria-describedby': aide ? `${id}-aide` : undefined, 'aria-required': attributs.required ? 'true' : undefined, ...attributs }),
    aide ? el('small', { class: 'aide', id: `${id}-aide` }, aide) : '');
};

export const liste = (libelle, nom, options, choisie) =>
  el('label', {}, libelle, el('select', { name: nom },
    options.map(([valeur, texte]) => el('option', { value: valeur, selected: valeur === (choisie ?? '') }, texte))));

/** Texte lu par les lecteurs d'écran pour distinguer des boutons identiques d'un tableau. */
export const pour = (texte) => el('span', { class: 'visuellement-cache' }, ` : ${texte}`);

/** Les valeurs affichées deviennent celles que « Annuler » (reset) rétablit. */
function retenirValeurs(form) {
  for (const c of form.elements) {
    if (c instanceof HTMLSelectElement) for (const o of c.options) o.defaultSelected = o.selected;
    else if (c.type === 'checkbox' || c.type === 'radio') c.defaultChecked = c.checked;
    else if ('defaultValue' in c) c.defaultValue = c.value;
  }
}

/**
 * Formulaire qui appelle `action(valeurs)`. L'action renvoie le message de succès à afficher sur
 * place, ou rien si elle redessine l'écran elle-même. « Annuler » rétablit les dernières valeurs enregistrées.
 */
export function formulaire(champs, libelleBouton, action) {
  const zoneMessage = el('div', { class: 'pleine' });
  const bouton = el('button', { type: 'submit' }, libelleBouton);
  const annuler = el('button', { type: 'reset', class: 'secondaire' }, 'Annuler');
  const form = el('form', { class: 'formulaire', novalidate: true }, champs, zoneMessage, el('div', { class: 'actions pleine' }, bouton, annuler));
  form.addEventListener('reset', () => {
    message(zoneMessage, '');
    form.querySelectorAll('[aria-invalid]').forEach((c) => c.removeAttribute('aria-invalid'));
  });
  annuler.addEventListener('click', () => annoncer('Saisie annulée.'));
  form.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    message(zoneMessage, '');
    form.querySelectorAll('[aria-invalid]').forEach((c) => c.removeAttribute('aria-invalid'));
    const invalides = [...form.elements].filter((c) => c.willValidate && !c.validity.valid);
    if (invalides.length) {
      invalides.forEach((c) => c.setAttribute('aria-invalid', 'true'));
      invalides[0].focus();
      const nom = invalides[0].labels?.[0]?.firstChild?.textContent.trim();
      return message(zoneMessage, `${nom ? `${nom} : ` : ''}${invalides[0].validationMessage}`);
    }
    bouton.disabled = true;
    annuler.disabled = true;
    try {
      const succes = await action(lireFormulaire(form), form);
      if (succes) {
        retenirValeurs(form);
        message(zoneMessage, succes, 'succes');
      }
    } catch (erreur) {
      message(zoneMessage, erreur.message);
    } finally {
      bouton.disabled = false;
      annuler.disabled = false;
    }
  });
  return form;
}
