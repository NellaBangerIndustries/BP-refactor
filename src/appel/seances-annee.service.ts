import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';

export interface Demande {
  annee: string;
  depuis: string;
  /** Recrée les séances à venir qui ne correspondent plus à leur cours (jour, heure, salle, professeur). */
  remplacer: boolean;
}
export interface Resultat {
  creees: number;
  remplacees: number;
  /** Séances à venir qui ne correspondent plus à leur cours, laissées en place. */
  decalees: number;
  /** Séances impossibles : la salle est déjà prise à cette heure. */
  conflits: { cours: string; n: number }[];
  sansHoraire: string[];
}

/** Annule la transaction d'un aperçu en rapportant son résultat. */
class Apercu extends Error {
  constructor(readonly resultat: Resultat) {
    super('aperçu');
  }
}

const NOM_COURS = sql`coalesce(c.libelle, cl.libelle)`;

/** Crée les séances datées des cours réguliers : chaque semaine des périodes d'activité, hors jours fermés. */
@Injectable()
export class SeancesAnneeService {
  constructor(private readonly orgDb: OrganisationDb) {}

  /** L'aperçu fait le vrai travail puis l'annule : ce qu'il annonce est exactement ce qui sera fait. */
  async apercu(ctx: ContexteOrganisation, demande: Demande): Promise<Resultat> {
    try {
      return await this.orgDb.withOrganisation(ctx, async (tx) => {
        throw new Apercu(await this.appliquer(tx, ctx, demande));
      });
    } catch (erreur) {
      if (erreur instanceof Apercu) return erreur.resultat;
      throw erreur;
    }
  }

  creer(ctx: ContexteOrganisation, demande: Demande): Promise<Resultat> {
    return this.orgDb.withOrganisation(ctx, (tx) => this.appliquer(tx, ctx, demande));
  }

  annees(ctx: ContexteOrganisation) {
    return this.orgDb.withOrganisation(ctx, async (tx) => (await tx.execute(sql`
      select a.id, a.libelle, greatest(a.date_debut, current_date)::text as depuis, a.date_debut::text as debut, a.date_fin::text as fin
        from socle.annee_scolaire a where a.etat <> 'cloturee' and a.date_fin >= current_date
       order by (a.etat = 'en_cours') desc, a.date_debut`)).rows);
  }

  private async appliquer(tx: Tx, ctx: ContexteOrganisation, d: Demande): Promise<Resultat> {
    // Année verrouillée : deux créations simultanées ne doublent pas les séances.
    const { rows: [annee] } = await tx.execute<{ etat: string; periodes: boolean }>(sql`
      select a.etat, exists (select 1 from socle.periode_activite p where p.annee_scolaire_id = a.id) as periodes
        from socle.annee_scolaire a where a.id = ${d.annee} for no key update of a`);
    if (!annee) throw new NotFoundException('Année scolaire introuvable.');
    if (annee.etat === 'cloturee') throw new ConflictException('Cette année scolaire est clôturée.');
    if (!annee.periodes) {
      throw new ConflictException('Cette année n’a aucune période d’activité : des séances seraient créées pendant les vacances. Ajoutez-les dans Mon établissement › Années scolaires (panneau « Calendrier officiel »).');
    }

    // Jamais une séance passée, commencée, dont l'appel est fait, avec une absence ou une épreuve.
    const decalee = sql`
      from pedagogie.cours c
     where s.cours_id = c.id and c.annee_scolaire_id = ${d.annee} and s.type = 'cours' and s.statut = 'prevue'
       and s.debut >= ${d.depuis}::date and s.debut > now() and s.appel_le is null
       and not exists (select 1 from suivi.absence ab where ab.seance_id = s.id)
       and not exists (select 1 from suivi.epreuve e where e.seance_id = s.id)
       and (c.deleted_at is not null or c.date_fin < s.debut::date or c.date_debut > s.debut::date
            or extract(isodow from s.debut)::int is distinct from c.jour_semaine
            or s.debut::time is distinct from c.heure_debut or s.fin::time is distinct from c.heure_fin
            or s.salle_id is distinct from c.salle_id or s.enseignant_id is distinct from c.enseignant_id
            or exists (select 1 from socle.jour_ferme f where f.date_fermeture = s.debut::date and (f.site_id is null or f.site_id = c.site_id)))`;
    let remplacees = 0;
    let decalees = 0;
    if (d.remplacer) remplacees = (await tx.execute(sql`delete from pedagogie.seance s where exists (select 1 ${decalee})`)).rowCount ?? 0;
    else decalees = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from pedagogie.seance s where exists (select 1 ${decalee})`)).rows[0].n;

    const aCreer = sql`
      select c.id as cours_id, ${NOM_COURS} as cours, c.salle_id, c.enseignant_id,
             (j::date + c.heure_debut)::timestamptz as debut, (j::date + c.heure_fin)::timestamptz as fin
        from pedagogie.cours c
        join socle.annee_scolaire a on a.id = c.annee_scolaire_id
        join pedagogie.classe cl on cl.id = c.classe_id
       cross join lateral generate_series(greatest(a.date_debut, c.date_debut, ${d.depuis}::date)::timestamp, least(a.date_fin, c.date_fin)::timestamp, interval '1 day') j
       where a.id = ${d.annee} and c.deleted_at is null and extract(isodow from j) = c.jour_semaine
         and exists (select 1 from socle.periode_activite p where p.annee_scolaire_id = a.id and j::date between p.date_debut and p.date_fin
                        and (p.site_ids is null or c.site_id = any (p.site_ids)))
         and not exists (select 1 from socle.jour_ferme f where f.date_fermeture = j::date and (f.site_id is null or f.site_id = c.site_id))
         and not exists (select 1 from pedagogie.seance s where s.cours_id = c.id and s.debut::date = j::date)`;
    // Salle déjà prise (contrainte seance_salle_sans_chevauchement) : la séance est laissée de côté, puis signalée.
    const { rowCount } = await tx.execute(sql`
      insert into pedagogie.seance (organisation_id, cours_id, type, salle_id, enseignant_id, debut, fin)
      select ${ctx.organisationId}::uuid, x.cours_id, 'cours', x.salle_id, x.enseignant_id, x.debut, x.fin from (${aCreer}) x order by x.debut, x.cours_id
      on conflict do nothing`);
    const { rows: conflits } = await tx.execute<{ cours: string; n: number }>(sql`
      select x.cours, count(*)::int as n from (${aCreer}) x group by x.cours_id, x.cours order by x.cours`);
    const { rows: sansHoraire } = await tx.execute<{ cours: string }>(sql`
      select ${NOM_COURS} as cours from pedagogie.cours c join pedagogie.classe cl on cl.id = c.classe_id
       where c.annee_scolaire_id = ${d.annee} and c.deleted_at is null and c.jour_semaine is null order by cours`);
    return { creees: rowCount ?? 0, remplacees, decalees, conflits, sansHoraire: sansHoraire.map((c) => c.cours) };
  }
}
