import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../db/organisation-db.service.js';
import { listeTexte } from '../db/sql.js';

/** Schémas métier gérables. `authentification` (sessions, comptes plateforme) en est exclu. */
export const SCHEMAS = ['socle', 'personnes', 'pedagogie', 'finance', 'suivi', 'ressources', 'echanges', 'audit'] as const;
/** Colonnes jamais lues ni écrites par cet outil (les mots de passe passent par la page Utilisateurs). */
const COLONNES_MASQUEES = new Set(['mot_de_passe_hash']);
/** Un nom de type tel que format_type() l'écrit : seule chaîne insérée telle quelle dans le SQL. */
const TYPE_RE = /^[a-z0-9_ (),.[\]"]+$/i;

/**
 * Valeurs d'un CHECK « col = ANY (ARRAY['a'::text, 'b'::text]) », tel que pg_get_constraintdef l'écrit.
 * Toute autre forme (bornes numériques, expressions) donne null : le champ reste libre.
 */
export function valeursPermises(definition: string | null): string[] | null {
  const m = definition?.match(/^CHECK \(\(\w+ = ANY \(ARRAY\[(.*)\]\)\)\)$/);
  if (!m) return null;
  const valeurs = [...m[1].matchAll(/'((?:[^']|'')*)'::text/g)].map((v) => v[1].replaceAll("''", "'"));
  return valeurs.length ? valeurs : null;
}

export interface Colonne {
  nom: string;
  /** Type PostgreSQL complet (format_type), ex. numeric(12,2), text[], timestamp with time zone. */
  type: string;
  /** Catégorie pg_type (B booléen, N nombre, D date/heure, S texte, U jsonb/uuid, A tableau…). */
  categorie: string;
  nullable: boolean;
  defaut: string | null;
  /** Position dans la clé primaire (1, 2…), 0 hors clé. */
  rangCle: number;
  /** Table référencée par une clé étrangère, ex. personnes.personne. */
  reference: string | null;
  masquee: boolean;
  modifiable: boolean;
  /** Valeurs permises par un CHECK « colonne in (...) », sinon null. */
  valeursPermises: string[] | null;
}

export interface Description {
  schema: string;
  table: string;
  vue: boolean;
  cloisonnee: boolean;
  colonnes: Colonne[];
  cle: string[];
  droits: { inserer: boolean; modifier: boolean; supprimer: boolean };
}

export type Valeurs = Record<string, string | null>;

/**
 * Lecture et écriture génériques, toujours dans la transaction de l'établissement actif
 * (OrganisationDb) : la RLS, les contraintes, les déclencheurs et l'audit s'appliquent.
 * Tous les noms (tables, colonnes, types) viennent du catalogue, jamais tels quels de la requête.
 * Les valeurs circulent en texte PostgreSQL et sont converties par la base (cast), ce qui
 * préserve dates, nombres, JSON et tableaux sans conversion côté JavaScript.
 */
@Injectable()
export class GestionService {
  async tables(tx: Tx) {
    const { rows } = await tx.execute<{
      schema: string;
      table: string;
      vue: boolean;
      cloisonnee: boolean;
      inserer: boolean;
      modifier: boolean;
      supprimer: boolean;
    }>(sql`
      select n.nspname as schema, c.relname as table, c.relkind = 'v' as vue,
             exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'organisation_id' and not a.attisdropped) as cloisonnee,
             c.relkind <> 'v' and has_table_privilege(c.oid, 'INSERT') as inserer,
             c.relkind <> 'v' and has_table_privilege(c.oid, 'UPDATE') as modifier,
             c.relkind <> 'v' and has_table_privilege(c.oid, 'DELETE') as supprimer
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ${listeTexte(SCHEMAS)} and c.relkind in ('r', 'p', 'v')
         and has_table_privilege(c.oid, 'SELECT')
       order by 1, 2`);
    return rows;
  }

  async decrire(tx: Tx, schema: string, table: string): Promise<Description> {
    if (!(SCHEMAS as readonly string[]).includes(schema)) throw new NotFoundException('Table introuvable.');
    const rel = await tx.execute<{ oid: number; vue: boolean; inserer: boolean; modifier: boolean; supprimer: boolean }>(sql`
      select c.oid::int as oid, c.relkind = 'v' as vue,
             c.relkind <> 'v' and has_table_privilege(c.oid, 'INSERT') as inserer,
             c.relkind <> 'v' and has_table_privilege(c.oid, 'UPDATE') as modifier,
             c.relkind <> 'v' and has_table_privilege(c.oid, 'DELETE') as supprimer
        from pg_class c
       where c.oid = to_regclass(format('%I.%I', ${schema}::text, ${table}::text))
         and c.relkind in ('r', 'p', 'v') and has_table_privilege(c.oid, 'SELECT')`);
    const r = rel.rows[0];
    if (!r) throw new NotFoundException('Table introuvable.');

    const { rows } = await tx.execute<
      Omit<Colonne, 'masquee' | 'modifiable' | 'valeursPermises'> & { generee: boolean; identite_toujours: boolean; liste: string | null }
    >(sql`
      select a.attname as nom, format_type(a.atttypid, a.atttypmod) as type, t.typcategory as categorie,
             not a.attnotnull as nullable, pg_get_expr(d.adbin, d.adrelid) as defaut,
             a.attgenerated <> '' as generee, a.attidentity = 'a' as identite_toujours,
             -- indkey est numéroté à partir de 0 : with ordinality donne un rang à partir de 1.
             coalesce((select k.rang::int from pg_index i, unnest(i.indkey::int2[]) with ordinality k(attnum, rang)
                        where i.indrelid = a.attrelid and i.indisprimary and k.attnum = a.attnum), 0) as "rangCle",
             (select string_agg(distinct f.confrelid::regclass::text, ', ') from pg_constraint f
               where f.conrelid = a.attrelid and f.contype = 'f' and a.attnum = any (f.conkey)
                 and not (a.attname = 'organisation_id' and cardinality(f.conkey) > 1)) as reference,
             (select pg_get_constraintdef(k.oid) from pg_constraint k
               where k.conrelid = a.attrelid and k.contype = 'c' and k.conkey = array[a.attnum]
                 and pg_get_constraintdef(k.oid) like '%= ANY (ARRAY[%' limit 1) as liste
        from pg_attribute a
        join pg_type t on t.oid = a.atttypid
        left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
       where a.attrelid = ${r.oid} and a.attnum > 0 and not a.attisdropped
       order by a.attnum`);

    const colonnes: Colonne[] = rows.map(({ generee, identite_toujours, liste, ...c }) => {
      if (!TYPE_RE.test(c.type)) throw new Error(`Type inattendu dans le catalogue : ${c.type}`);
      const masquee = COLONNES_MASQUEES.has(c.nom);
      return {
        ...c,
        masquee,
        modifiable: !r.vue && !generee && !identite_toujours && !masquee,
        valeursPermises: valeursPermises(liste),
      };
    });
    return {
      schema,
      table,
      vue: r.vue,
      cloisonnee: colonnes.some((c) => c.nom === 'organisation_id'),
      colonnes,
      cle: colonnes.filter((c) => c.rangCle > 0).sort((a, b) => a.rangCle - b.rangCle).map((c) => c.nom),
      droits: { inserer: r.inserer, modifier: r.modifier, supprimer: r.supprimer },
    };
  }

  /** Lignes d'une page ; `ordre` : une colonne du catalogue (jamais un texte reçu tel quel) et son sens. */
  async lignes(tx: Tx, d: Description, limite: number, decalage: number, ordre?: { colonne: string; sens: 'asc' | 'desc' }) {
    const selection = sql.join(
      d.colonnes.map((c) =>
        c.masquee
          ? sql`case when ${sql.identifier(c.nom)} is null then null else '[masqué]' end as ${sql.identifier(c.nom)}`
          : sql`${sql.identifier(c.nom)}::text as ${sql.identifier(c.nom)}`,
      ),
      sql`, `,
    );
    const triCle = d.cle.length ? sql.join(d.cle.map((c) => sql.identifier(c)), sql`, `) : sql.raw('1');
    let tri = triCle;
    if (ordre) {
      const c = d.colonnes.find((x) => x.nom === ordre.colonne && !x.masquee);
      if (!c) throw new BadRequestException(`Colonne de tri inconnue : ${ordre.colonne}`);
      tri = sql`${sql.identifier(c.nom)} ${sql.raw(ordre.sens === 'desc' ? 'desc' : 'asc')} nulls last, ${triCle}`;
    }
    const source = sql`${sql.identifier(d.schema)}.${sql.identifier(d.table)}`;
    const total = await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${source}`);
    const { rows } = await tx.execute<Valeurs>(
      sql`select ${selection} from ${source} order by ${tri} limit ${limite} offset ${decalage}`,
    );
    return { total: total.rows[0].n, lignes: rows };
  }

  async inserer(tx: Tx, d: Description, valeurs: Valeurs, organisationId: string) {
    if (!d.droits.inserer) throw new ForbiddenException('Ajout interdit sur cette table.');
    // Une ligne cloisonnée appartient forcément à l'établissement actif (la RLS l'exige aussi).
    const aEcrire: Valeurs = d.cloisonnee ? { ...valeurs, organisation_id: organisationId } : { ...valeurs };
    const colonnes = this.colonnesEcrites(d, aEcrire, false);
    const source = sql`${sql.identifier(d.schema)}.${sql.identifier(d.table)}`;
    const requete = colonnes.length
      ? sql`insert into ${source} (${sql.join(colonnes.map((c) => sql.identifier(c.nom)), sql`, `)})
            values (${sql.join(colonnes.map((c) => this.valeur(c, aEcrire[c.nom])), sql`, `)})`
      : sql`insert into ${source} default values`;
    // Clé de la ligne créée (en texte), pour l'ouvrir ensuite ; {} si la table n'a pas de clé.
    const retour = d.cle.length
      ? sql` returning ${sql.join(d.cle.map((c) => sql`${sql.identifier(c)}::text as ${sql.identifier(c)}`), sql`, `)}`
      : sql``;
    const { rows } = await tx.execute<Valeurs>(sql`${requete}${retour}`);
    return { inseree: true, cle: rows[0] ?? {} };
  }

  async modifier(tx: Tx, d: Description, cle: Valeurs, valeurs: Valeurs) {
    if (!d.droits.modifier) throw new ForbiddenException('Modification interdite sur cette table.');
    if (d.cloisonnee && 'organisation_id' in valeurs) {
      throw new BadRequestException("Une ligne ne change pas d'établissement.");
    }
    const colonnes = this.colonnesEcrites(d, valeurs, true);
    const affectations = sql.join(colonnes.map((c) => sql`${sql.identifier(c.nom)} = ${this.valeur(c, valeurs[c.nom])}`), sql`, `);
    const result = await tx.execute(
      sql`update ${sql.identifier(d.schema)}.${sql.identifier(d.table)} set ${affectations} where ${this.filtreCle(d, cle)}`,
    );
    if (!result.rowCount) throw new NotFoundException('Ligne introuvable (ou dans un autre établissement).');
    return { modifiee: true };
  }

  async supprimer(tx: Tx, d: Description, cle: Valeurs) {
    if (!d.droits.supprimer) throw new ForbiddenException('Suppression interdite sur cette table.');
    const result = await tx.execute(
      sql`delete from ${sql.identifier(d.schema)}.${sql.identifier(d.table)} where ${this.filtreCle(d, cle)}`,
    );
    if (!result.rowCount) throw new NotFoundException('Ligne introuvable (ou dans un autre établissement).');
  }

  private colonnesEcrites(d: Description, valeurs: Valeurs, auMoinsUne: boolean): Colonne[] {
    const colonnes = Object.keys(valeurs).map((nom) => {
      const colonne = d.colonnes.find((c) => c.nom === nom);
      if (!colonne) throw new BadRequestException(`Colonne inconnue : ${nom}`);
      if (!colonne.modifiable) throw new BadRequestException(`Colonne non modifiable : ${nom}`);
      return colonne;
    });
    if (auMoinsUne && colonnes.length === 0) throw new BadRequestException('Aucune valeur à modifier.');
    return colonnes;
  }

  /** La ligne visée par sa clé primaire, complète ; une table sans clé n'est pas modifiable ici. */
  private filtreCle(d: Description, cle: Valeurs): SQL {
    if (!d.cle.length) throw new BadRequestException('Table sans clé primaire : utilisez pgAdmin.');
    const conditions = d.cle.map((nom) => {
      const valeur = cle[nom];
      if (valeur === undefined || valeur === null) throw new BadRequestException(`Clé incomplète : ${nom}`);
      const colonne = d.colonnes.find((c) => c.nom === nom)!;
      return sql`${sql.identifier(nom)} = ${this.valeur(colonne, valeur)}`;
    });
    return sql.join(conditions, sql` and `);
  }

  /** Valeur texte convertie par PostgreSQL dans le type de la colonne (type issu du catalogue). */
  private valeur(c: Colonne, v: string | null | undefined): SQL {
    return v === null || v === undefined ? sql`null` : sql`cast(${v} as ${sql.raw(c.type)})`;
  }
}
