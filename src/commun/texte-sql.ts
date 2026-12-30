import { type SQL, sql } from 'drizzle-orm';

/** Sans accents ni majuscules, comme ce qu'on tape vite. */
export const simple = (x: SQL) => sql`regexp_replace(lower(normalize(${x}, NFD)), '[\u0300-\u036f]', '', 'g')`;

/** Vrai si `texte` contient tous les mots cherchés, dans n'importe quel ordre. « 50% » cherche 50%, pas un motif. */
export function contientLesMots(texte: SQL, recherche: string): SQL {
  const mots = recherche.split(/\s+/).filter(Boolean).slice(0, 8).map((m) => `%${m.replace(/[\\%_]/g, '\\$&')}%`);
  if (!mots.length) return sql`true`;
  return sql.join(mots.map((m) => sql`${simple(texte)} like ${simple(sql`${m}::text`)}`), sql` and `);
}
