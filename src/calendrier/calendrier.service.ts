import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { CalendrierScolaireService } from './calendrier-scolaire.service.js';
import { joursFeriesEntre } from './jours-feries.js';
import { type JourFermePropose, type PeriodeProposee, proposer } from './propositions.js';

export type Annee = {
  id: string;
  libelle: string;
  debut: string;
  fin: string;
};

/** Ce que la création d'une année a pu faire de son calendrier (affiché à l'utilisateur). */
export type Completion =
  | { statut: 'ok'; academie: string; periodes: number; ponts: number }
  | { statut: 'sans_academie' }
  | { statut: 'non_publie'; academie: string }
  | { statut: 'indisponible'; academie: string };

/** Périodes d'activité et jours fermés d'une année scolaire, tirés du calendrier officiel. */
@Injectable()
export class CalendrierService {
  private readonly logger = new Logger(CalendrierService.name);

  constructor(
    private readonly orgDb: OrganisationDb,
    private readonly source: CalendrierScolaireService,
  ) {}

  async annee(tx: Tx, id: string): Promise<Annee> {
    const { rows } = await tx.execute<Annee>(sql`
      select id, libelle, date_debut::text as debut, date_fin::text as fin from socle.annee_scolaire where id = ${id}`);
    if (!rows[0]) throw new NotFoundException('Année scolaire introuvable.');
    return rows[0];
  }

  /** Périodes (clé « début|fin ») et jours fermés déjà présents dans l'année, tous sites. */
  async existant(tx: Tx, id: string) {
    const p = await tx.execute<{ cle: string }>(sql`
      select date_debut::text || '|' || date_fin::text as cle from socle.periode_activite where annee_scolaire_id = ${id} and site_ids is null`);
    const j = await tx.execute<{ jour: string }>(sql`
      select date_fermeture::text as jour from socle.jour_ferme where annee_scolaire_id = ${id} and site_id is null`);
    return { periodes: new Set(p.rows.map((r) => r.cle)), jours: new Set(j.rows.map((r) => r.jour)) };
  }

  /**
   * Ajoute périodes et jours fermés à l'année ; ce qui existe déjà aux mêmes dates est
   * laissé tel quel. Refuse ce qui sort de l'année.
   */
  async enregistrer(
    tx: Tx,
    organisationId: string,
    annee: Annee,
    ajouts: { periodes: PeriodeProposee[]; ponts: JourFermePropose[]; feries?: JourFermePropose[] },
  ) {
    const dans = (d: string) => d >= annee.debut && d <= annee.fin;
    for (const p of ajouts.periodes) {
      if (p.fin < p.debut) throw new BadRequestException(`« ${p.libelle} » : la fin précède le début.`);
      if (!dans(p.debut) || !dans(p.fin)) throw new BadRequestException(`« ${p.libelle} » sort de l’année scolaire ${annee.libelle}.`);
    }
    for (const j of [...ajouts.ponts, ...(ajouts.feries ?? [])]) {
      if (!dans(j.date)) throw new BadRequestException(`« ${j.libelle} » (${j.date}) sort de l’année scolaire ${annee.libelle}.`);
    }

    let periodes = 0;
    for (const p of ajouts.periodes) {
      const { rowCount } = await tx.execute(sql`
        insert into socle.periode_activite (organisation_id, annee_scolaire_id, libelle, date_debut, date_fin)
        select ${organisationId}, ${annee.id}, ${p.libelle}, ${p.debut}::date, ${p.fin}::date
         where not exists (select 1 from socle.periode_activite
                            where annee_scolaire_id = ${annee.id} and site_ids is null
                              and date_debut = ${p.debut}::date and date_fin = ${p.fin}::date)`);
      periodes += rowCount ?? 0;
    }
    // Index unique (année, site, date) : un jour déjà fermé n'est pas dupliqué.
    const fermer = async (j: JourFermePropose) => {
      const { rowCount } = await tx.execute(sql`
        insert into socle.jour_ferme (organisation_id, annee_scolaire_id, date_fermeture, libelle)
        values (${organisationId}, ${annee.id}, ${j.date}::date, ${j.libelle})
        on conflict do nothing`);
      return rowCount ?? 0;
    };
    let joursFeries = 0;
    for (const f of ajouts.feries ?? []) joursFeries += await fermer(f);
    let ponts = 0;
    for (const j of ajouts.ponts) ponts += await fermer(j);
    return { periodes, joursFeries, ponts };
  }

  /**
   * Année qui vient d'être créée : ses périodes d'activité = l'année moins les vacances de
   * l'académie de l'établissement, et ses ponts en jours fermés (les fériés, la base les a
   * déjà fermés). Sans académie, calendrier non publié ou API injoignable : l'année reste
   * créée, sans périodes, et le statut le dit.
   */
  async completerAnnee(ctx: ContexteOrganisation, id: string): Promise<Completion> {
    const { annee, academie, alsaceMoselle } = await this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows } = await tx.execute<{ academie: string | null; alsace_moselle: boolean }>(sql`
        select academie, alsace_moselle from socle.organisation where id = ${ctx.organisationId}`);
      return { annee: await this.annee(tx, id), academie: rows[0]?.academie ?? null, alsaceMoselle: rows[0]?.alsace_moselle ?? false };
    });
    if (!academie) return { statut: 'sans_academie' };

    let vacances;
    try {
      vacances = await this.source.vacances(academie, annee.debut, annee.fin);
    } catch (erreur) {
      this.logger.warn(`Périodes de ${annee.libelle} non créées : ${String(erreur)}`);
      return { statut: 'indisponible', academie };
    }
    if (!vacances.some((v) => !v.pont && v.fin >= annee.debut && v.debut <= annee.fin)) return { statut: 'non_publie', academie };

    const { periodes, ponts } = proposer(annee, vacances, joursFeriesEntre(annee.debut, annee.fin, alsaceMoselle));
    const r = await this.orgDb.withOrganisation(ctx, (tx) => this.enregistrer(tx, ctx.organisationId, annee, { periodes, ponts }));
    return { statut: 'ok', academie, periodes: r.periodes, ponts: r.ponts };
  }
}
