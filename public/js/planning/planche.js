// Une planche d'emploi du temps : titre, grille et légende. Sert au planning des salles et aux fiches de personnes.

import { el } from '../commun.js';
import { couleurs } from '../statistiques/calculs.js';
import { amplitude, disposer, heureLisible, minutes } from './calculs.js';

const TYPES = { examen: 'Examen', location_salle: 'Location', evenement: 'Événement', reunion: 'Réunion', cours: 'Cours' };
const collateur = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const jourMois = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const enDate = (iso) => new Date(`${iso}T00:00:00Z`);

/** Départements présents, triés : leur rang donne leur couleur. */
export const departementsDe = (occupations) =>
  [...new Map(occupations.filter((o) => o.departement_id).map((o) => [o.departement_id, o.departement]))]
    .sort((a, b) => collateur.compare(a[1], b[1])).map(([cle, libelle]) => ({ cle, libelle }));

/** `colonnes` : [{ titre, detail?, ferme?, occupations }] ; `actions` : boutons à droite du titre. */
export function planche({ titre, sousTitre, colonnes, departements, enConflit, actions = '' }) {
  // Une couleur par département, la même sur toutes les planches.
  const couleur = couleurs(departements.slice(0, 8), new Map());
  const siennes = colonnes.flatMap((c) => c.occupations);
  const presents = departements.filter((x) => siennes.some((o) => o.departement_id === x.cle));
  return el('section', { class: 'panneau planche', 'aria-label': `Planning : ${titre}` },
    el('div', { class: 'planche-titre' }, el('h2', {}, titre), el('p', { class: 'aide' }, sousTitre), actions),
    grille(colonnes, amplitude(siennes), couleur, enConflit),
    presents.length ? el('ul', { class: 'legende-series', 'aria-label': 'Couleurs : départements' }, presents.map((x) => el('li', {}, el('span', { class: `pastille serie-${couleur(x.cle)}`, 'aria-hidden': 'true' }), x.libelle))) : '');
}

/** La grille : heures à gauche, une colonne par jour ou par salle, chaque occupation à sa hauteur exacte. */
function grille(colonnes, { debut, fin }, couleur, enConflit) {
  const total = (fin - debut) * 60;
  const position = (noeud, proprietes) => {
    // Par le CSSOM : la politique de sécurité des pages peut refuser un attribut style.
    for (const [nom, valeur] of Object.entries(proprietes)) noeud.style.setProperty(nom, valeur);
    return noeud;
  };
  const pourcent = (m) => `${(100 * (m - debut * 60)) / total}%`;
  const heures = Array.from({ length: fin - debut + 1 }, (_, i) => debut + i);

  const bloc = ({ o, voie, voies }) => {
    const plage = `${heureLisible(o.debut)} – ${heureLisible(o.fin)}`;
    const sujet = o.discipline ?? o.libelle ?? TYPES[o.type] ?? o.type;
    const precision = o.type === 'cours' ? null : TYPES[o.type];
    const dates = [o.du && `à partir du ${jourMois.format(enDate(o.du))}`, o.au && `jusqu’au ${jourMois.format(enDate(o.au))}`].filter(Boolean).join(', ');
    const info = [o.libelle && o.libelle !== sujet ? o.libelle : null, dates, enConflit.has(o.id) && 'Chevauche un autre cours'].filter(Boolean).join(' · ');
    const court = minutes(o.fin) - minutes(o.debut) < 60;
    return position(el('li', { class: 'creneau' },
      el('a', {
        href: `#cours/${o.entite}/${o.id}`, 'data-info': `${plage}, ${sujet}${o.enseignant ? `, ${o.enseignant}` : ''}${info ? `. ${info}` : ''}. Cliquez pour modifier.`,
        class: `creneau-carte serie-${o.departement_id ? couleur(o.departement_id) : 0}${court ? ' court' : ''}${enConflit.has(o.id) ? ' conflit' : ''}`,
      },
      el('span', { class: 'creneau-heure' }, plage), ' ',
      el('strong', {}, precision && precision !== sujet ? `${precision} : ${sujet}` : sujet), ' ',
      o.enseignant ? el('span', {}, o.enseignant) : '', ' ',
      o.detail ? el('span', { class: 'creneau-detail' }, o.detail) : '',
      dates ? el('small', {}, ` (${dates})`) : '')),
    { top: pourcent(minutes(o.debut)), height: `${(100 * (minutes(o.fin) - minutes(o.debut))) / total}%`, left: `${(100 * voie) / voies}%`, width: `${100 / voies}%` });
  };

  return position(el('div', { class: 'planning', role: 'region', 'aria-label': 'Emploi du temps', tabindex: '0' },
    el('div', { class: 'planning-heures', 'aria-hidden': 'true' }, heures.map((h) => position(el('span', {}, `${h}h`), { top: pourcent(h * 60) }))),
    colonnes.map((c) => el('section', { class: `planning-colonne${c.ferme ? ' ferme' : ''}`, 'aria-label': [c.titre, c.detail].filter(Boolean).join(', ') },
      el('h3', {}, c.titre, c.detail ? el('small', {}, c.detail) : '', c.ferme ? el('small', { class: 'fermeture' }, `Fermé : ${c.ferme}`) : ''),
      el('ul', { class: 'planning-piste' }, disposer(c.occupations).map(bloc))))),
  { '--nb-heures': fin - debut, '--nb-colonnes': colonnes.length });
}
