// Paramètres d'affichage de ce navigateur.

import { annoncer, el } from '../commun.js';
import { changerReglage, reglage } from '../reglages.js';

function choix(nom, legende, options, aide) {
  return el('fieldset', { class: 'choix-reglage' },
    el('legend', {}, legende),
    aide ? el('p', { class: 'aide' }, aide) : '',
    options.map(([valeur, titre, description]) => el('label', { class: 'choix' },
      el('input', { type: 'radio', name: nom, value: valeur, checked: reglage(nom) === valeur, onchange: () => {
        changerReglage(nom, valeur);
        annoncer(`${legende} : ${titre}.`);
      } }),
      el('span', {}, el('strong', {}, titre), description ? el('small', { class: 'aide' }, ` ${description}`) : ''))));
}

export function afficherParametres(zone) {
  const moderne = reglage('interface') === 'moderne';
  zone.append(
    el('p', { class: 'aide' }, 'Ces réglages concernent seulement ce navigateur.'),
    el('section', { class: 'panneau', 'aria-labelledby': 'titre-interface' },
      el('h2', { id: 'titre-interface' }, 'Interface'),
      el('p', {}, moderne ? 'Vous utilisez la nouvelle interface.' : 'Vous utilisez l’interface classique.', ' Vos données et vos droits sont les mêmes dans les deux.'),
      el('button', { type: 'button', onclick: () => changerReglage('interface', moderne ? 'classique' : 'moderne') },
        moderne ? 'Revenir à l’interface classique' : 'Passer à la nouvelle interface')),
    el('section', { class: 'panneau', 'aria-labelledby': 'titre-affichage' },
      el('h2', { id: 'titre-affichage' }, 'Affichage'),
      moderne
        ? choix('theme', 'Thème', [['auto', 'Automatique', 'comme votre appareil'], ['clair', 'Clair'], ['sombre', 'Sombre']])
        : el('p', { class: 'aide' }, 'L’interface classique suit le thème clair ou sombre de votre appareil.'),
      choix('taille', 'Taille du texte', [['normale', 'Normale'], ['grande', 'Grande']])),
  );
}
