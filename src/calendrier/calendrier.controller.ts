import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { CalendrierScolaireService } from './calendrier-scolaire.service.js';
import { CalendrierService } from './calendrier.service.js';
import { anneeScolaire } from './dates.js';
import { joursFeriesEntre } from './jours-feries.js';
import { proposer } from './propositions.js';

const IdSchema = z.uuid();
const Jour = z.iso.date();
const AcademieSchema = z.string().trim().min(2).max(80);
const OuiNonSchema = z.enum(['true', 'false']).default('false');
const AjoutSchema = z
  .object({
    periodes: z.array(z.object({ libelle: z.string().trim().min(1).max(200), debut: Jour, fin: Jour }).strict()).max(30),
    ponts: z.array(z.object({ date: Jour, libelle: z.string().trim().min(1).max(200) }).strict()).max(30),
    alsaceMoselle: z.boolean().default(false),
  })
  .strict();

/**
 * Calendrier officiel d'une année scolaire : vacances de l'académie (Éducation nationale)
 * et jours fériés. Périodes d'activité et ponts sont proposés au choix ; à l'application, tous
 * les jours fériés de l'année deviennent d'office des jours fermés (recalculés ici, pas reçus).
 * Réservé à qui paramètre l'établissement (administration, secrétariat), comme ces fiches (catalogue.ts).
 */
@Controller('calendrier')
export class CalendrierController {
  constructor(
    private readonly orgDb: OrganisationDb,
    private readonly calendrier: CalendrierScolaireService,
    private readonly service: CalendrierService,
  ) {}

  @Permission('etablissement.parametrer')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('academies')
  academies() {
    return this.calendrier.academies();
  }

  /**
   * Année scolaire à créer : la première, à partir de l'année en cours, que l'établissement n'a
   * pas encore (libellé libre, dates qui ne chevauchent aucune de ses années), avec ses dates
   * nationales. Une date pas encore publiée vaut null : le formulaire le signale, sans l'inventer.
   */
  @Permission('etablissement.parametrer')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('annee-suivante')
  async anneeSuivante(@CurrentUser() compte: Compte) {
    const existantes = await this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const { rows } = await tx.execute<{ libelle: string; debut: string; fin: string }>(sql`
        select libelle, date_debut::text as debut, date_fin::text as fin from socle.annee_scolaire`);
      return rows;
    });
    const premiere = Number(anneeScolaire(new Date().toISOString().slice(0, 10)).slice(0, 4));
    for (let a = premiere; a <= premiere + 10; a++) {
      const libelle = `${a}-${a + 1}`;
      if (existantes.some((x) => x.libelle === libelle)) continue;
      const { debut, fin } = await this.calendrier.datesNationales(libelle);
      const bornes = [debut, fin].filter((d): d is string => d !== null);
      const chevauche = bornes.length > 0 && existantes.some((x) => bornes[0] <= x.fin && bornes.at(-1)! >= x.debut);
      if (!chevauche) return { annee: { libelle, debut, fin } };
    }
    return { annee: null };
  }

  /** Propositions pour l'année ; « existe » marque ce qui est déjà dans l'année (mêmes dates). */
  @Permission('etablissement.parametrer')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('annees/:id/propositions')
  async propositions(
    @CurrentUser() compte: Compte,
    @Param('id', { schema: IdSchema }) id: string,
    @Query('academie', { schema: AcademieSchema }) academie: string,
    @Query('alsaceMoselle', { schema: OuiNonSchema }) alsaceMoselle: 'true' | 'false',
  ) {
    const ctx = contexte(compte);
    const annee = await this.orgDb.withOrganisation(ctx, (tx) => this.service.annee(tx, id));
    if (!(await this.calendrier.academies()).includes(academie)) {
      throw new BadRequestException('Académie inconnue du calendrier scolaire officiel.');
    }
    const vacances = await this.calendrier.vacances(academie, annee.debut, annee.fin);
    const { periodes, feries, ponts } = proposer(annee, vacances, joursFeriesEntre(annee.debut, annee.fin, alsaceMoselle === 'true'));

    const existant = await this.orgDb.withOrganisation(ctx, (tx) => this.service.existant(tx, id));
    return {
      annee: { ...annee, anneeScolaire: anneeScolaire(annee.debut) },
      academie,
      vacances: vacances.filter((v) => v.fin >= annee.debut && v.debut <= annee.fin),
      periodes: periodes.map((p) => ({ ...p, existe: existant.periodes.has(`${p.debut}|${p.fin}`) })),
      feries: feries.map((j) => ({ ...j, existe: existant.jours.has(j.date) })),
      ponts: ponts.map((j) => ({ ...j, existe: existant.jours.has(j.date) })),
    };
  }

  /**
   * Ajoute les périodes et ponts choisis, et tous les jours fériés de l'année.
   * Ce qui existe déjà aux mêmes dates est laissé tel quel.
   */
  @Permission('etablissement.parametrer')
  @Post('annees/:id')
  async ajouter(
    @CurrentUser() compte: Compte,
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: AjoutSchema }) body: z.infer<typeof AjoutSchema>,
  ) {
    const ctx = contexte(compte);
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const annee = await this.service.annee(tx, id);
      const feries = joursFeriesEntre(annee.debut, annee.fin, body.alsaceMoselle).map((f) => ({ date: f.date, libelle: f.nom }));
      return this.service.enregistrer(tx, ctx.organisationId, annee, { periodes: body.periodes, ponts: body.ponts, feries });
    });
  }
}
