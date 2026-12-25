import type { Vacances } from './calendrier-scolaire.service.js';
import { ajouterJours } from './dates.js';
import type { JourFerie } from './jours-feries.js';

export interface PeriodeProposee {
  libelle: string;
  debut: string;
  fin: string;
}
export interface JourFermePropose {
  date: string;
  libelle: string;
}

const minuscule = (texte: string) => texte.charAt(0).toLowerCase() + texte.slice(1);

/**
 * Ce que l'année scolaire [debut, fin] devient avec le calendrier officiel :
 *  - périodes d'activité = l'année moins les vacances (les cours ont lieu entre deux vacances) ;
 *  - jours fériés = tous ceux de l'année, vacances comprises : ils sont toujours fermés ;
 *  - ponts = les jours de pont qui ne sont ni fériés ni en vacances.
 */
export function proposer(
  annee: { debut: string; fin: string },
  vacances: Vacances[],
  feries: JourFerie[],
): { periodes: PeriodeProposee[]; feries: JourFermePropose[]; ponts: JourFermePropose[] } {
  const longues = vacances.filter((v) => !v.pont && v.fin >= annee.debut && v.debut <= annee.fin).sort((a, b) => a.debut.localeCompare(b.debut));

  const plages: { debut: string; fin: string; avant: Vacances | null; apres: Vacances | null }[] = [];
  let curseur = annee.debut;
  let precedentes: Vacances | null = null;
  for (const v of longues) {
    if (v.debut > curseur) plages.push({ debut: curseur, fin: ajouterJours(v.debut, -1), avant: v, apres: precedentes });
    if (v.fin >= curseur) curseur = ajouterJours(v.fin, 1);
    precedentes = v;
  }
  // Dernière période : nommée d'après les vacances qui suivent la fin de l'année (souvent l'été, le lendemain).
  const suivantes = vacances.filter((v) => !v.pont && v.debut > annee.fin).sort((x, y) => x.debut.localeCompare(y.debut))[0] ?? null;
  if (curseur <= annee.fin) plages.push({ debut: curseur, fin: annee.fin, avant: suivantes, apres: precedentes });

  const periodes = plages.map((p, i) => ({
    libelle: `Période ${i + 1}${p.avant ? ` (jusqu’aux ${minuscule(p.avant.libelle)})` : p.apres ? ` (après les ${minuscule(p.apres.libelle)})` : ''}`,
    debut: p.debut,
    fin: p.fin,
  }));

  const dansLAnnee = (date: string) => date >= annee.debut && date <= annee.fin;
  const joursFeries = feries.filter((f) => dansLAnnee(f.date)).map((f) => ({ date: f.date, libelle: f.nom }));
  const dates = new Set(joursFeries.map((f) => f.date));
  const enVacances = (date: string) => longues.some((v) => date >= v.debut && date <= v.fin);
  const ponts: JourFermePropose[] = [];
  for (const v of vacances.filter((x) => x.pont)) {
    for (let d = v.debut; d <= v.fin; d = ajouterJours(d, 1)) {
      if (dansLAnnee(d) && !dates.has(d) && !enVacances(d)) {
        dates.add(d);
        ponts.push({ date: d, libelle: v.libelle });
      }
    }
  }
  const parDate = (a: JourFermePropose, b: JourFermePropose) => a.date.localeCompare(b.date);
  return { periodes, feries: joursFeries.sort(parDate), ponts: ponts.sort(parDate) };
}
