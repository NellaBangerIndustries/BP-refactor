import { type SQL, sql } from 'drizzle-orm';

/** `('a', 'b')` en paramètres liés, pour `in` : une liste vide est refusée (SQL invalide). */
export function listeTexte(valeurs: readonly string[]): SQL {
  if (valeurs.length === 0) throw new Error('listeTexte : liste vide');
  return sql`(${sql.join(
    valeurs.map((v) => sql`${v}`),
    sql`, `,
  )})`;
}
