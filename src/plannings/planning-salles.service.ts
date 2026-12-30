import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';

export interface Occupation {
  id: string;
  /** Fiche à ouvrir : le cours (semaine type) ou la séance (semaine datée). */
  entite: 'pedagogie.cours' | 'pedagogie.seance';
  type: string;
  salle_id: string;
  /** 1 = lundi … 7 = dimanche. */
  jour: number;
  debut: string;
  fin: string;
  discipline: string | null;
  libelle: string | null;
  enseignant: string | null;
  departement_id: string | null;
  departement: string | null;
  /** Cours qui ne dure pas toute l'année. */
  du: string | null;
  au: string | null;
}

const COLONNES = sql`
  cl.libelle as discipline, d.id as departement_id, d.libelle as departement,
  nullif(trim(concat_ws(' ', p.prenom, p.nom)), '') as enseignant`;

/**
 * Occupation des salles, en « semaine type » (cours réguliers d'une année) ou pour une semaine datée
 * (séances réelles : cours, examens, locations, réunions, sans celles annulées ou reportées).
 */
@Injectable()
export class PlanningSallesService {
  constructor(private readonly orgDb: OrganisationDb) {}

  lire(ctx: ContexteOrganisation, demande: { annee?: string; semaine?: string }) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: salles } = await tx.execute<{ id: string; nom: string; site_id: string; site: string }>(sql`
        select s.id, s.nom, si.id as site_id, si.nom as site
          from ressources.salle s join socle.site si on si.id = s.site_id
         where s.deleted_at is null and si.deleted_at is null`);
      const { rows: annees } = await tx.execute<{ id: string; libelle: string }>(sql`
        select id, libelle from socle.annee_scolaire
         order by (etat = 'en_cours') desc, (date_debut <= current_date) desc, date_debut desc`);
      const base = { salles, annees };
      if (demande.semaine) return { ...base, annee: null, sansSalle: 0, ...(await this.semaine(tx, demande.semaine)) };

      const annee = demande.annee ? annees.find((a) => a.id === demande.annee) : annees[0];
      if (demande.annee && !annee) throw new NotFoundException('Année scolaire introuvable.');
      return { ...base, annee: annee ?? null, lundi: null, fermetures: [], ...(annee ? await this.semaineType(tx, annee.id) : { occupations: [], sansSalle: 0 }) };
    });
  }

  private async semaineType(tx: Tx, anneeId: string) {
    // Un cours terminé en cours d'année a libéré sa salle.
    const { rows } = await tx.execute<Omit<Occupation, 'salle_id'> & { salle_id: string | null }>(sql`
      select c.id, 'pedagogie.cours' as entite, 'cours' as type, c.salle_id, c.jour_semaine as jour,
             to_char(c.heure_debut, 'HH24:MI') as debut, to_char(c.heure_fin, 'HH24:MI') as fin,
             c.libelle, c.date_debut::text as du, c.date_fin::text as au, ${COLONNES}
        from pedagogie.cours c
        join socle.annee_scolaire a on a.id = c.annee_scolaire_id
        join pedagogie.classe cl on cl.id = c.classe_id
        join pedagogie.departement d on d.id = cl.departement_id
        left join personnes.enseignant en on en.id = c.enseignant_id
        left join personnes.personne p on p.id = en.personne_id
       where c.annee_scolaire_id = ${anneeId} and c.deleted_at is null and c.jour_semaine is not null
         and (c.date_fin is null or c.date_fin >= least(current_date, a.date_fin))
       order by c.jour_semaine, c.heure_debut, c.heure_fin, c.id`);
    return { occupations: rows.filter((r) => r.salle_id !== null), sansSalle: rows.filter((r) => r.salle_id === null).length };
  }

  private async semaine(tx: Tx, date: string) {
    const { rows: [{ lundi }] } = await tx.execute<{ lundi: string }>(sql`select date_trunc('week', ${date}::date)::date::text as lundi`);
    // Une séance qui passe minuit s'arrête au bas de sa journée.
    const { rows: occupations } = await tx.execute<Occupation & Record<string, unknown>>(sql`
      select s.id, 'pedagogie.seance' as entite, s.type, coalesce(s.salle_id, c.salle_id) as salle_id,
             extract(isodow from s.debut)::int as jour, to_char(s.debut, 'HH24:MI') as debut,
             case when s.fin::date > s.debut::date then '24:00' else to_char(s.fin, 'HH24:MI') end as fin,
             coalesce(s.libelle, c.libelle) as libelle, null as du, null as au, ${COLONNES}
        from pedagogie.seance s
        left join pedagogie.cours c on c.id = s.cours_id
        left join pedagogie.classe cl on cl.id = c.classe_id
        left join pedagogie.departement d on d.id = cl.departement_id
        left join personnes.enseignant en on en.id = coalesce(s.enseignant_id, c.enseignant_id)
        left join personnes.personne p on p.id = en.personne_id
       where s.debut >= ${lundi}::date and s.debut < ${lundi}::date + 7
         and s.statut in ('prevue', 'realisee') and coalesce(s.salle_id, c.salle_id) is not null
       order by s.debut, s.fin, s.id`);
    const { rows: fermetures } = await tx.execute<{ jour: number; libelle: string; site_id: string | null }>(sql`
      select extract(isodow from date_fermeture)::int as jour, libelle, site_id
        from socle.jour_ferme where date_fermeture between ${lundi}::date and ${lundi}::date + 6 order by date_fermeture`);
    return { lundi, occupations, fermetures };
  }
}
