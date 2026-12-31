// Menus déroulants d'une fiche : rubriques fermées au départ, pour ne voir que l'essentiel.

import { el } from './commun.js';

/** Rubriques laissées ouvertes : la page est redessinée après chaque enregistrement, et au retour d'une autre fiche. */
const ouvertes = new Set();

/**
 * Rubrique repliable. `cle` l'identifie pour la retrouver ouverte (fiche + rubrique) ;
 * `resume` est le petit texte à côté du titre, lisible sans ouvrir (ex. un nombre).
 */
export function repli(cle, titre, resume, attributs, ...contenu) {
  const bloc = el('details', { ...attributs, open: ouvertes.has(cle) },
    el('summary', {}, el('h3', {}, titre), el('span', { class: 'resume' }, resume)),
    ...contenu);
  bloc.addEventListener('toggle', () => (bloc.open ? ouvertes.add(cle) : ouvertes.delete(cle)));
  return bloc;
}

/** Les plus proches à venir d'abord, puis les passées de la plus récente à la plus ancienne. */
export function prochainesDabord(lignes, date, maintenant = new Date()) {
  const ecart = (l) => (date(l)?.getTime() ?? -Infinity) - maintenant.getTime();
  return [...lignes].sort((a, b) => {
    const [ea, eb] = [ecart(a), ecart(b)];
    if (ea >= 0 !== eb >= 0) return ea >= 0 ? -1 : 1;
    return ea === eb ? 0 : ea >= 0 ? ea - eb : eb - ea;
  });
}
