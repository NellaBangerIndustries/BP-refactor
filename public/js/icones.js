// Icônes décoratives (trait, 24×24). Toujours accompagnées d'un texte : aria-hidden,
// donc ignorées par les lecteurs d'écran. Dessinées pour ce projet.

const TRACES = {
  accueil: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  espace: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  etablissements: 'M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 9h5a1 1 0 0 1 1 1v11M2 21h20M8 8h2M8 12h2M8 16h2M17 13h.01M17 17h.01',
  etablissement: 'M3 10l9-5 9 5-9 5-9-5zM7 12.2V17c0 1 2.2 3 5 3s5-2 5-3v-4.8M21 10v6',
  personnes: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M16 3.5a4 4 0 0 1 0 7M18 21v-1a6 6 0 0 0-3-5.2',
  inscriptions: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5M9 14.5l2 2 4-4',
  appel: 'M9 6h11M9 12h11M9 18h11M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17',
  cours: 'M4 19V5a2 2 0 0 1 2-2h13v14H6a2 2 0 0 0-2 2zm0 0a2 2 0 0 0 2 2h13v-4M9 7h6',
  classes: 'M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9 10l11-2',
  salles: 'M3 21h18M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M14 12h.01',
  materiel: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z',
  mediatheque: 'M4 4h4v16H4zM10 4h4v16h-4zM15.5 5.2l3.9-1 4 15.5-3.9 1z',
  utilisateurs: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3zM9 12l2 2 4-4',
  gestion: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
  audit: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  sortie: 'M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M15 17l5-5-5-5M20 12H9',
  profil: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  parametres: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  plus: 'M12 5v14M5 12h14',
  recherche: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  retour: 'M15 6l-6 6 6 6',
  planning: 'M4 6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 10h16M8 3v4M16 3v4M10 10v10M10 15h10',
  imprimer: 'M7 9V4h10v5M7 17H4v-7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7h-3M7 14h10v6H7z',
  suivant: 'M9 6l6 6-6 6',
  statistiques: 'M4 4v16h16M8 16v-4M12.5 16V7M17 16v-6',
  tarifs: 'M17 6.5A7 7 0 1 0 17 17.5M3 10.5h10M3 13.5h9',
  camembert: 'M12 3a9 9 0 1 0 9 9h-9zM16 3.5A9 9 0 0 1 20.5 8H16z',
  barres: 'M4 4v16M4 7h12M4 12h16M4 17h8',
  tableau: 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14',
  telecharger: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14',
};

const SVG = 'http://www.w3.org/2000/svg';

/** <svg class="icone"> décoratif ; `nom` : clé de TRACES. */
export function icone(nom) {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [a, v] of Object.entries({
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'icone',
  })) svg.setAttribute(a, v);
  const trace = document.createElementNS(SVG, 'path');
  trace.setAttribute('d', TRACES[nom] ?? '');
  svg.append(trace);
  return svg;
}
