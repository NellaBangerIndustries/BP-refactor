/** Dates de calendrier au format AAAA-MM-JJ, sans heure ni fuseau : pas de décalage d'un jour. */

const JOUR_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Le jour AAAA-MM-JJ ; mois de 0 à 11, et un jour hors du mois déborde sur le suivant. */
export function jour(annee: number, mois: number, j: number): string {
  return new Date(Date.UTC(annee, mois, j)).toISOString().slice(0, 10);
}

export function ajouterJours(date: string, n: number): string {
  if (!JOUR_RE.test(date)) throw new Error(`Date invalide : ${date}`);
  const [a, m, j] = date.split('-').map(Number);
  return jour(a, m - 1, j + n);
}

const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Jour, à Paris, d'un instant ISO (l'API de l'Éducation nationale donne minuit à Paris en UTC). */
export function jourAParis(instant: string): string {
  const d = new Date(instant);
  if (Number.isNaN(d.getTime())) throw new Error(`Instant invalide : ${instant}`);
  return PARIS.format(d);
}

/** « 2026-2027 » pour une année scolaire qui commence en 2026 (de août à juillet). */
export function anneeScolaire(debut: string): string {
  const [a, m] = debut.split('-').map(Number);
  const premiere = m >= 8 ? a : a - 1;
  return `${premiere}-${premiere + 1}`;
}
