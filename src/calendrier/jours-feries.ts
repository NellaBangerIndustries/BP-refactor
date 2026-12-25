import { jour } from './dates.js';

export interface JourFerie {
  /** AAAA-MM-JJ */
  date: string;
  nom: string;
}

/**
 * Jours fériés en France pour une année civile ; Alsace-Moselle : Vendredi saint et
 * Saint-Étienne en plus. Pâques par l'algorithme de Meeus/Jones/Butcher (calendrier grégorien).
 */
export function calculerJoursFeriesFrance(annee: number, alsaceMoselle = false): JourFerie[] {
  // 1. Dimanche de Pâques
  const a = annee % 19;
  const b = Math.floor(annee / 100);
  const c = annee % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const moisPaques = Math.floor((h + l - 7 * m + 114) / 31) - 1; // 0 = janvier
  const jourPaques = ((h + l - 7 * m + 114) % 31) + 1;
  const apresPaques = (jours: number) => jour(annee, moisPaques, jourPaques + jours);

  // 2. Jours fixes et mobiles
  const feries: JourFerie[] = [
    { date: jour(annee, 0, 1), nom: 'Jour de l’an' },
    { date: apresPaques(1), nom: 'Lundi de Pâques' },
    { date: jour(annee, 4, 1), nom: 'Fête du Travail' },
    { date: jour(annee, 4, 8), nom: 'Victoire 1945' },
    { date: apresPaques(39), nom: 'Ascension' },
    { date: apresPaques(50), nom: 'Lundi de Pentecôte' },
    { date: jour(annee, 6, 14), nom: 'Fête nationale' },
    { date: jour(annee, 7, 15), nom: 'Assomption' },
    { date: jour(annee, 10, 1), nom: 'Toussaint' },
    { date: jour(annee, 10, 11), nom: 'Armistice 1918' },
    { date: jour(annee, 11, 25), nom: 'Noël' },
  ];

  // 3. Alsace-Moselle (Bas-Rhin, Haut-Rhin, Moselle)
  if (alsaceMoselle) {
    feries.push({ date: apresPaques(-2), nom: 'Vendredi saint' }, { date: jour(annee, 11, 26), nom: 'Saint-Étienne' });
  }

  return feries.sort((x, y) => x.date.localeCompare(y.date));
}

/** Jours fériés compris entre deux dates (incluses), sur une ou plusieurs années civiles. */
export function joursFeriesEntre(debut: string, fin: string, alsaceMoselle = false): JourFerie[] {
  const resultat: JourFerie[] = [];
  for (let annee = Number(debut.slice(0, 4)); annee <= Number(fin.slice(0, 4)); annee++) {
    resultat.push(...calculerJoursFeriesFrance(annee, alsaceMoselle).filter((j) => j.date >= debut && j.date <= fin));
  }
  return resultat;
}
