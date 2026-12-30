// Calculs du planning des salles, sans affichage (testés dans test/planning.test.ts).

/** « 16:30 » → 990 minutes depuis minuit. */
export const minutes = (heure) => Number(heure.slice(0, 2)) * 60 + Number(heure.slice(3, 5));

/** « 16:30 » → « 16h30 », « 20:00 » → « 20h ». */
export const heureLisible = (heure) => `${Number(heure.slice(0, 2))}h${heure.slice(3, 5) === '00' ? '' : heure.slice(3, 5)}`;

/** Première et dernière heure de la grille : au plus près des occupations, au moins 4 heures. */
export function amplitude(occupations) {
  if (!occupations.length) return { debut: 8, fin: 20 };
  const debut = Math.floor(Math.min(...occupations.map((o) => minutes(o.debut))) / 60);
  const fin = Math.ceil(Math.max(...occupations.map((o) => minutes(o.fin))) / 60);
  return { debut: Math.min(debut, 20), fin: Math.min(24, Math.max(fin, debut + 4)) };
}

const seCroisent = (a, b) => minutes(a.debut) < minutes(b.fin) && minutes(b.debut) < minutes(a.fin);

/**
 * Place les occupations d'une colonne : celles qui se croisent sont mises côte à côte.
 * Renvoie [{ o, voie, voies }], voie = rang de gauche à droite.
 */
export function disposer(occupations) {
  const resultat = [];
  let groupe = [];
  let finGroupe = 0;
  const clore = () => {
    const voies = Math.max(0, ...groupe.map((p) => p.voie + 1));
    resultat.push(...groupe.map((p) => ({ ...p, voies })));
    groupe = [];
  };
  for (const o of [...occupations].sort((a, b) => minutes(a.debut) - minutes(b.debut) || minutes(b.fin) - minutes(a.fin))) {
    if (minutes(o.debut) >= finGroupe) { clore(); finGroupe = 0; }
    const prises = new Set(groupe.filter((p) => seCroisent(p.o, o)).map((p) => p.voie));
    let voie = 0;
    while (prises.has(voie)) voie++;
    groupe.push({ o, voie });
    finGroupe = Math.max(finGroupe, minutes(o.fin));
  }
  clore();
  return resultat;
}

/** Identifiants des cours qui veulent la même salle au même moment (dates comprises). */
export function conflits(occupations) {
  const memesDates = (a, b) => (a.du ?? '') <= (b.au ?? '9999') && (b.du ?? '') <= (a.au ?? '9999');
  const trouves = new Set();
  occupations.forEach((a, i) => {
    for (const b of occupations.slice(i + 1)) {
      if (a.salle_id === b.salle_id && a.jour === b.jour && seCroisent(a, b) && memesDates(a, b)) trouves.add(a.id).add(b.id);
    }
  });
  return trouves;
}

/** Date « AAAA-MM-JJ » décalée de n jours (calcul en UTC : pas d'effet du changement d'heure). */
export function decaler(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Minutes de cours par semaine ; les cours sans horaire sont comptés à part. */
export function dureeHebdo(cours) {
  const poses = cours.filter((c) => c.debut && c.fin);
  return { total: poses.reduce((n, c) => n + minutes(c.fin) - minutes(c.debut), 0), inconnus: cours.length - poses.length };
}
