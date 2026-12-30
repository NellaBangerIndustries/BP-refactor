import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { aLaPermission, type Compte, estPersonnel } from '../auth/compte.js';
import { contientLesMots } from '../commun/texte-sql.js';
import type { Tx } from '../db/organisation-db.service.js';
import { type Description, GestionService, type Valeurs } from '../gestion/gestion.service.js';
import { COLONNES_SYSTEME, type Entite, ENTITES } from './catalogue.js';

export interface Droits {
  lire: boolean;
  inserer: boolean;
  modifier: boolean;
  supprimer: boolean;
}

export interface Filtre {
  colonne: string;
  valeur: string;
}

/** Tri demandé : une colonne de la table, ou « __libelle » (le nom affiché de la fiche). */
export interface Ordre {
  colonne: string;
  sens: 'asc' | 'desc';
}

/** Nombre maximal d'options renvoyées pour une liste déroulante (au-delà : recherche). */
export const OPTIONS_MAX = 100;

/**
 * Fiches métier (personnes, établissement, cours) pour les comptes d'établissement.
 * S'appuie sur GestionService (catalogue PostgreSQL, conversions, RLS, contraintes, audit)
 * et y ajoute : la liste blanche des tables, les permissions applicatives, la suppression
 * logique (deleted_at) et les libellés lisibles des clés étrangères.
 */
@Injectable()
export class FichesService {
  constructor(private readonly gestion: GestionService) {}

  entite(nom: string): Entite {
    const e = ENTITES[nom];
    if (!e) throw new NotFoundException('Fiche inconnue.');
    return e;
  }

  droits(compte: Compte, e: Entite, d?: Description): Droits {
    // « Lisible par tout compte » = tout le personnel : jamais un compte personnel (élève, parent).
    const peut = (code: string | null) => estPersonnel(compte) && (code === null || aLaPermission(compte, code));
    const lire = peut(e.lire);
    const ecrire = lire && e.ecrire !== null && peut(e.ecrire);
    return {
      lire,
      inserer: ecrire && e.creation !== false && (d?.droits.inserer ?? true),
      modifier: ecrire && (d?.droits.modifier ?? true),
      supprimer: ecrire && e.suppression !== false && (d?.droits.supprimer ?? true),
    };
  }

  catalogue(compte: Compte) {
    return Object.entries(ENTITES)
      .map(([nom, e]) => ({ entite: nom, ...this.droits(compte, e) }))
      .filter((d) => d.lire);
  }

  /** Description adaptée à cette interface : colonnes système et colonnes en lecture seule non modifiables. */
  async decrire(tx: Tx, compte: Compte, nom: string) {
    const e = this.entite(nom);
    const [schema, table] = nom.split('.');
    const d = await this.gestion.decrire(tx, schema, table);
    const droits = this.droits(compte, e, d);
    if (!droits.lire) throw new ForbiddenException('Vous n’avez pas accès à ces fiches.');
    const colonnes = d.colonnes.map((c) => ({
      ...c,
      modifiable: c.modifiable && !COLONNES_SYSTEME.has(c.nom) && !(e.lectureSeule ?? []).includes(c.nom),
      referenceMultiple: e.referencesMultiples?.[c.nom] ?? null,
    }));
    // `brute` sert aux écritures : GestionService y ajoute lui-même organisation_id.
    return { e, d: { ...d, colonnes }, brute: d, droits };
  }

  async lister(
    tx: Tx,
    compte: Compte,
    nom: string,
    options: { filtre?: Filtre; recherche?: string; ordre?: Ordre; limite: number; decalage: number },
  ) {
    const { e, d, droits } = await this.decrire(tx, compte, nom);
    const conditions: SQL[] = [];
    if (this.aColonne(d, 'deleted_at')) conditions.push(sql`t.deleted_at is null`);
    if (options.filtre) {
      const colonne = d.colonnes.find((c) => c.nom === options.filtre!.colonne && !c.masquee);
      if (!colonne) throw new BadRequestException(`Colonne de filtre inconnue : ${options.filtre.colonne}`);
      conditions.push(sql`t.${sql.identifier(colonne.nom)} = cast(${options.filtre.valeur} as ${sql.raw(colonne.type)})`);
    }
    if (options.recherche) conditions.push(contientLesMots(sql`concat_ws(' ', ${sql.raw(e.recherche ?? e.libelle)}, ${sql.raw(e.rechercheListe ?? 'null')})`, options.recherche));
    const where = conditions.length ? sql`where ${sql.join(conditions, sql` and `)}` : sql``;

    // Chaque clé étrangère est accompagnée de son libellé : « <colonne>__libelle ».
    const libellesReferences = d.colonnes.flatMap((c) => {
      const multiple = c.referenceMultiple ? ENTITES[c.referenceMultiple] : undefined;
      if (multiple && this.droits(compte, multiple).lire) {
        const noms = sql`(select string_agg(${sql.raw(multiple.libelle)}, ', ' order by ${sql.raw(multiple.libelle)}) from ${this.source(c.referenceMultiple!)} t
                         where t.id = any(cast(x.${sql.identifier(c.nom)} as uuid[])))`;
        return [sql`${noms} as ${sql.identifier(`${c.nom}__libelle`)}`];
      }
      const ref = c.reference && !c.reference.includes(',') ? ENTITES[c.reference] : undefined;
      if (!ref || !this.droits(compte, ref).lire) return [];
      const r = sql`(select ${sql.raw(ref.libelle)} from ${this.source(c.reference!)} t where t.id = cast(x.${sql.identifier(c.nom)} as ${sql.raw(c.type)}))`;
      return [sql`${r} as ${sql.identifier(`${c.nom}__libelle`)}`];
    });
    const selection = sql.join(
      [
        ...d.colonnes.map((c) =>
          c.masquee
            ? sql`case when t.${sql.identifier(c.nom)} is null then null else '[masqué]' end as ${sql.identifier(c.nom)}`
            : sql`t.${sql.identifier(c.nom)}::text as ${sql.identifier(c.nom)}`,
        ),
        sql`(${sql.raw(e.libelle)}) as "__libelle"`,
        ...(e.apercu ? [sql`(${sql.raw(e.apercu)}) as "__apercu"`] : []),
      ],
      sql`, `,
    );
    const source = this.source(nom);
    const triParDefaut = sql.raw(`${e.tri ?? `(${e.libelle}) nulls last`}, ${d.cle.map((c) => `t."${c}"`).join(', ') || '1'}`);
    const tri = options.ordre ? sql`${this.expressionTri(compte, e, d, options.ordre)}, ${triParDefaut}` : triParDefaut;
    const total = await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${source} t ${where}`);
    // Deux étages : « t » donne colonnes et libellé de la page, « x » ajoute les libellés des références
    // (leurs sous-requêtes réutilisent l'alias t) ; __rang garde l'ordre de la page.
    const { rows } = await tx.execute<Valeurs>(sql`
      select x.*${libellesReferences.length ? sql`, ${sql.join(libellesReferences, sql`, `)}` : sql``}
        from (select ${selection}, row_number() over (order by ${tri}) as "__rang"
                from ${source} t ${where}
               order by ${tri} limit ${options.limite} offset ${options.decalage}) x
       order by x."__rang"`);
    return { description: d, droits, total: total.rows[0].n, lignes: rows };
  }

  /**
   * Expression de tri sûre : colonne connue du catalogue, sens fixé. Une clé étrangère se trie
   * sur le libellé de la fiche référencée (« Violon », pas son identifiant) ; les vides en dernier.
   */
  private expressionTri(compte: Compte, e: Entite, d: Description, ordre: Ordre): SQL {
    const sens = sql.raw(ordre.sens === 'desc' ? 'desc' : 'asc');
    if (ordre.colonne === '__libelle') return sql`(${sql.raw(e.libelle)}) ${sens} nulls last`;
    const c = d.colonnes.find((x) => x.nom === ordre.colonne && !x.masquee);
    if (!c) throw new BadRequestException(`Colonne de tri inconnue : ${ordre.colonne}`);
    const ref = c.reference && !c.reference.includes(',') ? ENTITES[c.reference] : undefined;
    if (ref && this.droits(compte, ref).lire) {
      // Table dérivée : l'alias t du libellé y désigne la table référencée, et t.<colonne> à l'extérieur la table listée.
      return sql`(select r.lib from (select (${sql.raw(ref.libelle)}) as lib, t.id from ${this.source(c.reference!)} t) r
                  where r.id = t.${sql.identifier(c.nom)}) ${sens} nulls last`;
    }
    return sql`t.${sql.identifier(c.nom)} ${sens} nulls last`;
  }

  /** Choix possibles pour une clé étrangère : id et libellé de la table référencée. */
  async options(tx: Tx, compte: Compte, nom: string, colonne: string, recherche?: string) {
    const { e, d } = await this.decrire(tx, compte, nom);
    const c = d.colonnes.find((x) => x.nom === colonne);
    const cible = c?.referenceMultiple ?? c?.reference;
    if (!cible || cible.includes(',')) throw new BadRequestException(`Pas de liste pour ${colonne}.`);
    const ref = ENTITES[cible];
    if (!ref || !this.droits(compte, ref).lire) throw new ForbiddenException('Vous n’avez pas accès à cette liste.');
    const [schema, table] = cible.split('.');
    const dRef = await this.gestion.decrire(tx, schema, table);
    const conditions: SQL[] = [];
    if (this.aColonne(dRef, 'deleted_at')) conditions.push(sql`t.deleted_at is null`);
    // Restriction propre à cette colonne (catalogue.ts, jamais la requête), ex. une seule liste de valeurs.
    for (const filtre of [e.filtresOptions?.[colonne], e.propositions?.[colonne]]) if (filtre) conditions.push(sql`(${sql.raw(filtre)})`);
    if (recherche) conditions.push(contientLesMots(sql`(${sql.raw(ref.recherche ?? ref.libelle)})`, recherche));
    const where = conditions.length ? sql`where ${sql.join(conditions, sql` and `)}` : sql``;
    const { rows } = await tx.execute<{ id: string; libelle: string | null }>(sql`
      select t.id::text as id, (${sql.raw(ref.libelle)}) as libelle
        from ${this.source(cible)} t ${where}
       order by 2 nulls last limit ${OPTIONS_MAX + 1}`);
    return { options: rows.slice(0, OPTIONS_MAX), complet: rows.length <= OPTIONS_MAX };
  }

  async inserer(tx: Tx, compte: Compte, nom: string, valeurs: Valeurs, organisationId: string) {
    const { e, d, brute, droits } = await this.decrire(tx, compte, nom);
    if (!droits.inserer) throw new ForbiddenException('Création non autorisée.');
    this.verifierModifiables(d, valeurs);
    await this.verifierFiltres(tx, e, d, valeurs);
    return this.gestion.inserer(tx, brute, valeurs, organisationId);
  }

  async modifier(tx: Tx, compte: Compte, nom: string, cle: Valeurs, valeurs: Valeurs) {
    const { e, d, brute, droits } = await this.decrire(tx, compte, nom);
    if (!droits.modifier) throw new ForbiddenException('Modification non autorisée.');
    this.verifierModifiables(d, valeurs);
    await this.verifierFiltres(tx, e, d, valeurs);
    return this.gestion.modifier(tx, brute, cle, valeurs);
  }

  /** Suppression logique quand la table a deleted_at (l'historique reste), sinon réelle. */
  async supprimer(tx: Tx, compte: Compte, nom: string, cle: Valeurs) {
    const { d, droits } = await this.decrire(tx, compte, nom);
    if (!droits.supprimer) throw new ForbiddenException('Suppression non autorisée.');
    if (!this.aColonne(d, 'deleted_at')) return this.gestion.supprimer(tx, d, cle);
    if (d.cle.length !== 1 || !cle[d.cle[0]]) throw new BadRequestException('Clé incomplète.');
    const colonneCle = d.colonnes.find((c) => c.nom === d.cle[0])!;
    const result = await tx.execute(sql`
      update ${this.source(nom)} set deleted_at = now()
       where ${sql.identifier(colonneCle.nom)} = cast(${cle[colonneCle.nom]} as ${sql.raw(colonneCle.type)})
         and deleted_at is null`);
    if (!result.rowCount) throw new NotFoundException('Fiche introuvable.');
  }

  private verifierModifiables(d: Description, valeurs: Valeurs) {
    for (const nom of Object.keys(valeurs)) {
      const c = d.colonnes.find((x) => x.nom === nom);
      if (!c?.modifiable) throw new BadRequestException(`Champ non modifiable : ${nom}`);
    }
  }

  /** Une clé étrangère restreinte (filtresOptions) ne reçoit qu'une valeur que la liste proposerait. */
  private async verifierFiltres(tx: Tx, e: Entite, d: Description, valeurs: Valeurs) {
    for (const [colonne, filtre] of Object.entries(e.filtresOptions ?? {})) {
      const valeur = valeurs[colonne];
      const c = d.colonnes.find((x) => x.nom === colonne);
      if (valeur === null || valeur === undefined || !c?.reference) continue;
      const { rows } = await tx.execute(sql`
        select 1 from ${this.source(c.reference)} t
         where t.id = cast(${valeur} as ${sql.raw(c.type)}) and (${sql.raw(filtre)})`);
      if (!rows.length) throw new BadRequestException(`Valeur non autorisée pour « ${colonne} ».`);
    }
  }

  private aColonne(d: Description, nom: string) {
    return d.colonnes.some((c) => c.nom === nom);
  }

  /** « schema.table » de la liste blanche (ENTITES), jamais une chaîne reçue telle quelle. */
  private source(nom: string): SQL {
    if (!ENTITES[nom]) throw new NotFoundException('Fiche inconnue.');
    const [schema, table] = nom.split('.');
    return sql`${sql.identifier(schema)}.${sql.identifier(table)}`;
  }
}
