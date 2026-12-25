// Horaires d'une semaine : un champ par jour, enregistrés sous la forme {"lundi": "9h-12h, 14h-18h30"}.

import { el } from '../commun.js';

const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const PLAGE = /^(\d{1,2})\s*[h:]\s*(\d{2})?\s*(?:-|–|—|à)\s*(\d{1,2})\s*[h:]\s*(\d{2})?$/i;

/**
 * « 9:00 à 12h / 14h-18h30 » → « 9h-12h, 14h-18h30 ». Vide = fermé.
 * Lève une erreur si une plage est illisible, à l'envers ou chevauche une autre.
 */
export function normaliserPlages(texte) {
  if (!texte.trim()) return '';
  const plages = texte.split(/[,;/]|\bet\b/i).map((morceau) => {
    const m = PLAGE.exec(morceau.trim());
    if (!m) throw new Error(`« ${morceau.trim() || texte.trim()} » n’est pas un horaire. Exemple : 9h-12h, 14h-18h30.`);
    const [debut, fin] = [[m[1], m[2]], [m[3], m[4]]].map(([h, min]) => Number(h) * 60 + Number(min ?? 0));
    if ([m[2], m[4]].some((min) => Number(min ?? 0) > 59) || fin > 24 * 60) throw new Error(`« ${morceau.trim()} » : cette heure n’existe pas.`);
    if (fin <= debut) throw new Error(`« ${morceau.trim()} » : la fin doit être après le début.`);
    return { debut, fin };
  }).sort((a, b) => a.debut - b.debut);
  if (plages.some((p, i) => i > 0 && p.debut < plages[i - 1].fin)) throw new Error(`« ${texte.trim()} » : deux plages se chevauchent.`);
  const heure = (minutes) => `${Math.floor(minutes / 60)}h${minutes % 60 ? String(minutes % 60).padStart(2, '0') : ''}`;
  return plages.map((p) => `${heure(p.debut)}-${heure(p.fin)}`).join(', ');
}

/** Toujours dans l'ordre des jours, pour comparer la saisie à la valeur de départ. */
const enTexte = (horaires) => JSON.stringify(Object.fromEntries(JOURS.filter((j) => horaires[j]).map((j) => [j, horaires[j]])));

/**
 * Champ d'horaires. La valeur envoyée est dans un champ caché, mis à jour à chaque frappe ;
 * `bloc.verifier()` renvoie { champ, texte } pour la première erreur, sinon null.
 */
export function champHoraires(c, valeur, titre, aide) {
  let horaires;
  try {
    horaires = JSON.parse(valeur ?? '{}') ?? {};
  } catch {
    horaires = {};
  }
  const initial = enTexte(horaires);
  const cache = el('input', { type: 'hidden', name: c.nom, value: initial, 'data-initial': initial });
  const idAide = `aide-${c.nom}`;
  const champs = new Map(JOURS.map((jour) => [jour, el('input', {
    type: 'text', value: horaires[jour] ?? '', placeholder: 'Fermé', autocomplete: 'off', disabled: !c.modifiable, 'aria-describedby': idAide,
  })]));
  const lire = (jour) => {
    try {
      return { plages: normaliserPlages(champs.get(jour).value) };
    } catch (erreur) {
      return { plages: champs.get(jour).value, erreur: erreur.message };
    }
  };
  const mettreAJour = () => {
    cache.value = enTexte(Object.fromEntries(JOURS.map((j) => [j, lire(j).plages])));
  };
  for (const [jour, champ] of champs) {
    champ.addEventListener('input', mettreAJour);
    // En quittant le champ, l'horaire compris s'affiche dans sa forme enregistrée.
    champ.addEventListener('change', () => {
      const { plages, erreur } = lire(jour);
      if (!erreur) champ.value = plages;
    });
  }
  const bloc = el('fieldset', { class: 'horaires' },
    el('legend', {}, titre),
    el('p', { class: 'aide', id: idAide }, `${aide} Exemple : 9h-12h, 14h-18h30. Laissez vide un jour fermé.`),
    JOURS.map((jour) => el('label', {}, el('span', {}, jour.charAt(0).toUpperCase() + jour.slice(1)), champs.get(jour))),
    cache);
  bloc.verifier = () => {
    for (const jour of JOURS) {
      const { erreur } = lire(jour);
      if (erreur) return { champ: champs.get(jour), texte: `${titre}, ${jour} : ${erreur}` };
    }
    return null;
  };
  return bloc;
}
