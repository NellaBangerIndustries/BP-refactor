import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { aLaPermission, type Compte } from '../auth/compte.js';
import { contexte } from '../auth/acces.policy.js';
import { OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { type CodeCritere, type Critere, criteres, DISCIPLINES, libelleAge, SEXES } from './criteres.js';

export interface Demande {
  critere: CodeCritere;
  croisement?: CodeCritere;
  annee?: string;
  /** Débuts des tranches d'âge ; null = année par année. */
  ages: number[] | null;
  site?: string;
  departement?: string;
  cursus?: string;
  discipline?: keyof typeof DISCIPLINES;
  sexe?: keyof typeof SEXES;
}
export interface Categorie { cle: string; libelle: string; ordre: number | null; n: number }

/** Dernier jour où un départ compte : aujourd'hui, ou la fin de l'année si elle est passée. */
const REFERENCE = sql`least(current_date, a.date_fin - 1)`;

const JOINTURES = {
  cours: sql`
    left join (pedagogie.inscription_cours ic
               join pedagogie.cours c on c.id = ic.cours_id and c.deleted_at is null
               join pedagogie.classe cl on cl.id = c.classe_id
               join pedagogie.departement d on d.id = cl.departement_id)
           on ic.inscription_id = i.id and (ic.date_sortie is null or ic.date_sortie > ${REFERENCE})`,
  // Les cotisations seulement : une location d'instrument n'est pas le tarif de l'élève.
  tarif: sql`
    left join (finance.tarif_attribue ta join finance.tarif t on t.id = ta.tarif_id and t.nature = 'cotisation')
           on ta.inscription_id = i.id`,
  foyer: sql`
    left join personnes.foyer f on f.id = i.foyer_id
    left join finance.commune co on co.id = coalesce(p.commune_id, f.commune_id)
    left join personnes.foyer_annee fa on fa.foyer_id = i.foyer_id and fa.annee_scolaire_id = i.annee_scolaire_id
    left join finance.zone_tarif z on z.id = coalesce(fa.zone_tarif_id, co.zone_tarif_id)
    left join finance.tranche_qf q on q.id = fa.tranche_qf_id`,
};

/**
 * Nombre d'élèves inscrits à une année, répartis selon un ou deux critères. Chaque élève compte une
 * fois par catégorie, même avec plusieurs cours dans la même.
 */
@Injectable()
export class StatistiquesService {
  constructor(private readonly orgDb: OrganisationDb) {}

  /** Ce que l'écran propose : années, critères permis à ce compte et valeurs des filtres. */
  options(compte: Compte) {
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const lire = async (requete: SQL) => (await tx.execute<{ id: string; libelle: string }>(requete)).rows;
      const sites = await lire(sql`select id, nom as libelle from socle.site where deleted_at is null order by nom`);
      const permis = Object.entries(criteres(null))
        .filter(([code, c]) => (!c.permission || aLaPermission(compte, c.permission)) && (code !== 'site' || sites.length > 1))
        .map(([code, c]) => ({ code, titre: c.titre }));
      const liste = (valeurs: Record<string, string>) => Object.entries(valeurs).map(([id, libelle]) => ({ id, libelle }));
      return {
        criteres: permis,
        annees: await this.annees(tx),
        filtres: {
          site: sites.length > 1 ? sites : [],
          discipline: liste(DISCIPLINES),
          departement: await lire(sql`select id, libelle from pedagogie.departement order by libelle`),
          cursus: await lire(sql`select id, libelle from pedagogie.cursus order by libelle`),
          sexe: liste(SEXES),
        },
      };
    });
  }

  compter(compte: Compte, demande: Demande) {
    const tous = criteres(demande.ages);
    const premier = tous[demande.critere];
    const second = demande.croisement && demande.croisement !== demande.critere ? tous[demande.croisement] : null;
    for (const c of [premier, second]) {
      if (c?.permission && !aLaPermission(compte, c.permission)) throw new ForbiddenException(`Votre rôle ne donne pas accès au critère « ${c.titre} ».`);
    }
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const annees = await this.annees(tx);
      const annee = demande.annee ? annees.find((a) => a.id === demande.annee) : annees[0];
      if (demande.annee && !annee) throw new NotFoundException('Année scolaire introuvable.');
      if (!annee) return { annee: null, total: 0, multiple: false, categories: [], series: null, croisements: null };

      const depuis = this.depuis(demande, annee.id, [premier, second]);
      const { rows } = await tx.execute<{ n: number }>(sql`select count(distinct i.id)::int as n ${depuis}`);
      const croisements = second
        ? (await tx.execute<{ cle: string; serie: string; n: number }>(sql`
            select ${texte(premier)} as cle, ${texte(second)} as serie, count(distinct i.id)::int as n ${depuis} group by 1, 2`)).rows
        : null;
      return {
        annee,
        total: rows[0].n,
        multiple: Boolean(premier.multiple || second?.multiple),
        categories: await this.categories(tx, premier, depuis, demande.ages),
        series: second ? await this.categories(tx, second, depuis, demande.ages) : null,
        croisements,
      };
    });
  }

  /** L'année en cours d'abord, puis de la plus récente à la plus ancienne. */
  private async annees(tx: Tx) {
    const { rows } = await tx.execute<{ id: string; libelle: string }>(sql`
      select id, libelle from socle.annee_scolaire
       order by (etat = 'en_cours') desc, (date_debut <= current_date) desc, date_debut desc`);
    return rows;
  }

  private async categories(tx: Tx, critere: Critere, depuis: SQL, ages: number[] | null): Promise<Categorie[]> {
    const { rows } = await tx.execute<{ cle: string; libelle: string | null; ordre: number | null; n: number }>(sql`
      select ${texte(critere)} as cle, min(${critere.libelle ?? sql`null::text`}) as libelle,
             min(${critere.ordre ?? sql`null::int`})::float8 as ordre, count(distinct i.id)::int as n
        ${depuis} group by 1 order by n desc, libelle, cle`);
    return rows.map((r) => ({
      ...r,
      libelle: r.cle === '' ? critere.vide : critere.tranches ? libelleAge(Number(r.cle), ages) : (critere.valeurs?.[r.cle] ?? r.libelle ?? r.cle),
    }));
  }

  private depuis(demande: Demande, anneeId: string, choisis: (Critere | null)[]): SQL {
    const jointures = new Set(choisis.map((c) => c?.jointure).filter((j) => j !== undefined));
    const conditions: SQL[] = [];
    if (demande.site) conditions.push(sql`s.id = ${demande.site}`);
    if (demande.cursus) conditions.push(sql`i.cursus_id = ${demande.cursus}`);
    if (demande.sexe) conditions.push(sql`p.sexe = ${demande.sexe}`);
    // Portent sur le cours lui-même : filtrer « Cordes » ne laisse voir que les classes de cordes.
    if (demande.departement) conditions.push(sql`d.id = ${demande.departement}`);
    if (demande.discipline) conditions.push(sql`d.discipline = ${demande.discipline}`);
    if (demande.departement || demande.discipline) jointures.add('cours');
    return sql`
      from pedagogie.inscription i
      join socle.annee_scolaire a on a.id = i.annee_scolaire_id
      join personnes.eleve e on e.id = i.eleve_id and e.deleted_at is null
      join personnes.personne p on p.id = e.personne_id
      left join socle.site s on s.id = coalesce(i.site_id, e.site_id)
      left join pedagogie.cursus cu on cu.id = i.cursus_id
      ${sql.join([...jointures].map((j) => JOINTURES[j]), sql` `)}
      where i.annee_scolaire_id = ${anneeId} and i.statut in ('inscrit', 'reinscrit')
        and (i.date_sortie is null or i.date_sortie > ${REFERENCE})
        ${conditions.length ? sql`and ${sql.join(conditions, sql` and `)}` : sql``}`;
  }
}

/** Clé d'une catégorie en texte ; vide = élève sans valeur pour ce critère. */
const texte = (c: Critere) => sql`coalesce((${c.cle})::text, '')`;
