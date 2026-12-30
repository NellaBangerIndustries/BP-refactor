import { type SQL, sql } from 'drizzle-orm';

/**
 * Critères de répartition des élèves. Une ligne = une façon de compter : `cle` et `libelle` sont des
 * expressions SQL écrites ici (jamais reçues de la requête) sur les alias de StatistiquesService.
 *
 * `multiple` : un élève peut entrer dans plusieurs catégories (il suit plusieurs cours) ; la somme
 * des catégories dépasse alors le nombre d'élèves.
 */
export interface Critere {
  titre: string;
  jointure?: 'cours' | 'tarif' | 'foyer';
  cle: SQL;
  libelle?: SQL;
  /** Ordre naturel des catégories (âges, tranches) ; sinon elles se classent par effectif. */
  ordre?: SQL;
  /** Libellés fixes, si la clé est un code. */
  valeurs?: Record<string, string>;
  /** Nom de la catégorie des élèves sans valeur. */
  vide: string;
  multiple?: boolean;
  /** Libellés calculés d'après les tranches d'âge demandées. */
  tranches?: boolean;
  /** Permission nécessaire en plus de personnes.lire. */
  permission?: string;
}

export const CODES_CRITERES = ['discipline', 'departement', 'classe', 'commune', 'site', 'age', 'sexe', 'tarif', 'zone', 'quotient', 'cursus'] as const;
export type CodeCritere = (typeof CODES_CRITERES)[number];

export const DISCIPLINES = { musique: 'Musique', danse: 'Danse', theatre: 'Théâtre', autre: 'Autre discipline' };
export const SEXES = { F: 'Féminin', M: 'Masculin', X: 'Autre' };
/** Le département des cours suivis n'a pas encore de discipline. */
export const A_PRECISER = 'a_preciser';

/** Âge au premier jour de l'année scolaire : le même toute l'année, donc comparable d'un mois à l'autre.
 * « greatest » ignore les NULL : sans le « case », une date manquante donnerait 0 an. */
const AGE = sql`case when p.date_naissance is not null then greatest(extract(year from age(a.date_debut, p.date_naissance))::int, 0) end`;
const COMMUNE = sql`coalesce(co.nom, nullif(trim(p.ville), ''), nullif(trim(f.ville), ''))`;

/** `bornes` : débuts des tranches d'âge, croissants ; null = année par année. */
export function criteres(bornes: number[] | null): Record<CodeCritere, Critere> {
  const age = bornes ? sql`width_bucket(${AGE}, ${`{${bornes.join(',')}}`}::int[])` : AGE;
  return {
    discipline: {
      titre: 'Discipline', jointure: 'cours', multiple: true, vide: 'Aucun cours',
      cle: sql`case when ic.id is not null then coalesce(d.discipline, ${sql.raw(`'${A_PRECISER}'`)}) end`,
      valeurs: { ...DISCIPLINES, [A_PRECISER]: 'Discipline à préciser' },
    },
    departement: { titre: 'Département', jointure: 'cours', multiple: true, vide: 'Aucun cours', cle: sql`d.id`, libelle: sql`d.libelle` },
    classe: { titre: 'Classe', jointure: 'cours', multiple: true, vide: 'Aucun cours', cle: sql`cl.id`, libelle: sql`cl.libelle` },
    // Par nom : une commune à plusieurs codes postaux reste une seule commune.
    commune: { titre: 'Commune d’origine', jointure: 'foyer', vide: 'Non renseignée', cle: sql`lower(${COMMUNE})`, libelle: COMMUNE },
    site: { titre: 'Site', vide: 'Sans site', cle: sql`s.id`, libelle: sql`s.nom` },
    age: { titre: 'Âge', tranches: true, vide: 'Date de naissance manquante', cle: age, ordre: age },
    sexe: { titre: 'Sexe', vide: 'Non renseigné', cle: sql`p.sexe`, valeurs: SEXES },
    tarif: { titre: 'Tarif', jointure: 'tarif', multiple: true, vide: 'Aucun tarif', cle: sql`t.id`, libelle: sql`t.libelle`, permission: 'facturation.lire' },
    zone: { titre: 'Zone tarifaire', jointure: 'foyer', vide: 'Sans zone', cle: sql`z.id`, libelle: sql`z.libelle` },
    quotient: { titre: 'Tranche de quotient familial', jointure: 'foyer', vide: 'Non renseignée', cle: sql`q.id`, libelle: sql`q.libelle`, ordre: sql`q.qf_min` },
    cursus: { titre: 'Cursus', vide: 'Sans cursus', cle: sql`cu.id`, libelle: sql`cu.libelle` },
  };
}

/** Nom d'une tranche d'âge : rang rendu par width_bucket, ou âge exact sans bornes. */
export function libelleAge(cle: number, bornes: number[] | null): string {
  const ans = (n: number) => `${n} an${n > 1 ? 's' : ''}`;
  if (!bornes) return cle === 0 ? 'Moins d’un an' : ans(cle);
  if (cle === 0) return `Moins de ${ans(bornes[0])}`;
  const debut = bornes[cle - 1];
  if (cle === bornes.length) return `${ans(debut)} et plus`;
  const fin = bornes[cle] - 1;
  return fin === debut ? ans(debut) : `${debut} à ${ans(fin)}`;
}
