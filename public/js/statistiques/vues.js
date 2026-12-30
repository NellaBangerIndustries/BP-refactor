// Les trois présentations d'une répartition : camembert, graphique en barres, tableau.

import { el, tableau } from '../commun.js';
import { arc, AUTRES, couleurs, eleves, nombre, pourcent, regrouper } from './calculs.js';

const SVG = 'http://www.w3.org/2000/svg';
const svg = (balise, attributs, ...enfants) => {
  const noeud = document.createElementNS(SVG, balise);
  for (const [a, v] of Object.entries(attributs)) noeud.setAttribute(a, v);
  noeud.append(...enfants);
  return noeud;
};
const BARRES_VISIBLES = 20;
/** Couleurs déjà données, par critère. */
const memoires = {};
const memoire = (critere) => (memoires[critere] ??= new Map());

const pastille = (n) => el('span', { class: `pastille serie-${n}`, 'aria-hidden': 'true' });
/** « Autres » additionne ses catégories : si un élève peut être dans plusieurs, ce n'est plus un nombre d'élèves. */
const cumul = (c, d) => c.cle === AUTRES && d.multiple;
const detail = (libelle, n, total) => `${libelle} : ${eleves(n)} (${pourcent(n, total)})`;

/** `d` : { critere, titre, titreSerie, categories, series, croise(cle, serie), total, multiple, valeurs }. */
export function camembert(d) {
  const { visibles } = regrouper(d.categories);
  const couleur = couleurs(visibles, memoire(d.critere));
  const somme = visibles.reduce((s, c) => s + c.n, 0);
  let debut = 0;
  const parts = visibles.map((c) => {
    const fin = debut + c.n / somme;
    const part = svg('path', { d: arc(debut, fin, 118, 66, 120), class: `part serie-${couleur(c.cle)}`, 'data-info': cumul(c, d) ? `${c.libelle} : ${nombre(c.n)} au total, détail dans Graphique` : detail(c.libelle, c.n, d.total) });
    debut = fin;
    return part;
  });
  return el('div', { class: 'camembert' },
    el('div', { class: 'camembert-dessin' },
      svg('svg', { viewBox: '0 0 240 240', role: 'img', 'aria-label': `Camembert : élèves par ${d.titre.toLowerCase()}. Les valeurs sont dans la légende.` }, ...parts),
      el('p', { class: 'camembert-centre', 'aria-hidden': 'true' }, el('strong', {}, nombre(d.total)), d.total > 1 ? 'élèves' : 'élève')),
    el('ul', { class: 'legende-parts' }, visibles.map((c) => el('li', {},
      pastille(couleur(c.cle)), el('span', {}, c.libelle),
      el('strong', {}, nombre(c.n)), el('span', { class: 'part-pourcent' }, cumul(c, d) ? '' : pourcent(c.n, d.total))))));
}

export function barres(d) {
  const series = d.series ? regrouper(d.series) : null;
  const couleur = series ? couleurs(series.visibles, memoire(d.critereSerie)) : null;
  // Rangées par couleur : deux voisines sont toujours faciles à distinguer, le gris vient à la fin.
  const rangees = series ? [...series.visibles].sort((a, b) => (couleur(a.cle) || 99) - (couleur(b.cle) || 99)) : null;
  const segments = (c) => {
    if (!rangees) return [{ libelle: c.libelle, n: c.n, serie: 1 }];
    return rangees
      .map((s) => ({
        libelle: `${c.libelle} · ${s.libelle}`, serie: couleur(s.cle),
        n: s.cle === AUTRES ? series.reunies.reduce((t, r) => t + d.croise(c.cle, r.cle), 0) : d.croise(c.cle, s.cle),
      }))
      .filter((s) => s.n);
  };
  const lignes = d.categories.map((c) => ({ c, segments: segments(c) }));
  const max = Math.max(...lignes.map((l) => l.segments.reduce((t, s) => t + s.n, 0)));

  const ligne = ({ c, segments: parts }) => {
    const barre = el('span', { class: 'barre-valeur' }, parts.map((s) => {
      const segment = el('span', { class: `segment serie-${s.serie}`, 'data-info': detail(s.libelle, s.n, d.total) });
      segment.style.setProperty('flex-grow', s.n);
      return segment;
    }));
    // Par le CSSOM : la politique de sécurité des pages peut refuser un attribut style.
    barre.style.setProperty('--part', parts.reduce((t, s) => t + s.n, 0) / max);
    return el('li', {},
      el('span', { class: 'barre-nom' }, c.libelle),
      el('span', { class: 'barre-piste' }, barre, el('strong', { 'data-info': detail(c.libelle, c.n, d.total) }, d.valeurs === 'pourcent' ? pourcent(c.n, d.total) : nombre(c.n))));
  };
  const liste = el('ul', { class: 'graphique-barres', 'aria-label': `Élèves par ${d.titre.toLowerCase()}` }, lignes.slice(0, BARRES_VISIBLES).map(ligne));
  const reste = lignes.slice(BARRES_VISIBLES);
  const suite = reste.length
    ? el('button', { type: 'button', class: 'secondaire', onclick: () => {
        const ajoutees = reste.map(ligne);
        liste.append(...ajoutees);
        suite.remove();
        ajoutees[0].tabIndex = -1;
        ajoutees[0].focus();
      } }, `Afficher les ${reste.length} suivantes`)
    : '';
  return el('div', {},
    rangees ? el('ul', { class: 'legende-series', 'aria-label': `Couleurs : ${d.titreSerie.toLowerCase()}` }, rangees.map((s) => el('li', {}, pastille(couleur(s.cle)), s.libelle))) : '',
    liste, suite);
}

export function grille(d) {
  const enPourcent = d.valeurs === 'pourcent';
  const valeur = (n) => (enPourcent ? pourcent(n, d.total) : nombre(n));
  return tableau(d.categories, [
    { cle: 'libelle', titre: d.titre, tri: 'libelle', valeurTri: (c) => c.ordre ?? c.libelle },
    ...(d.series ?? []).map((s) => ({ titre: s.libelle, tri: `s-${s.cle}`, valeurTri: (c) => d.croise(c.cle, s.cle), rendu: (c) => valeur(d.croise(c.cle, s.cle)) })),
    { titre: d.series ? 'Élèves (total)' : 'Élèves', tri: 'n', valeurTri: (c) => c.n, rendu: (c) => el('strong', {}, nombre(c.n)) },
    { titre: 'Part des élèves', tri: 'part', valeurTri: (c) => c.n, rendu: (c) => pourcent(c.n, d.total) },
  ], 'Aucun élève.', `Élèves par ${d.titre.toLowerCase()}`, { memoire: `stat|${d.critere}|${d.critereSerie ?? ''}` });
}
