import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { contexte, Permission } from '../auth/acces.policy.js';
import { aLaPermission, type Compte } from '../auth/compte.js';
import { IdSchema } from '../commun/schemas.js';
import { AppelService, type Auteur, exigerSecretariat } from './appel.service.js';
import { SeancesAnneeService } from './seances-annee.service.js';
import { ValidationAbsencesService } from './validation-absences.service.js';

const Jour = z.iso.date();
const ValiderSchema = z.object({
  absences: z.array(z.object({ inscriptionCoursId: z.uuid(), retard: z.number().int().min(1).max(600).nullable() }).strict()).max(500),
}).strict();
const FiltreSchema = z.object({ du: Jour.optional(), au: Jour.optional(), etat: z.enum(['a_valider', 'non_justifiees', 'justifiees']).optional() }).strict();
const JustifierSchema = z.object({
  justifiee: z.boolean(), motifId: z.uuid().nullable(), commentaire: z.string().trim().max(500).transform((t) => t || null).nullable(),
}).strict();
const ValiderAbsencesSchema = z.object({ ids: z.array(z.uuid()).min(1).max(100), renvoyer: z.boolean().default(false) }).strict();
const DemandeSchema = z.object({ annee: z.uuid(), depuis: Jour, remplacer: z.boolean().default(false) }).strict();

const auteur = (compte: Compte): Auteur => ({
  toutes: aLaPermission(compte, 'personnes.lire'),
  personneId: compte.type === 'utilisateur' ? compte.personneId : null,
  utilisateurId: compte.type === 'utilisateur' ? compte.id : null,
});

/**
 * L'appel (evaluations.saisir). Un enseignant n'accède qu'à ses propres séances ; avec le droit de
 * lire les fiches (secrétariat), on voit toutes les séances et on justifie les absences.
 */
@Controller('appel')
export class AppelController {
  constructor(
    private readonly appel: AppelService,
    private readonly annee: SeancesAnneeService,
    private readonly validation: ValidationAbsencesService,
  ) {}

  @Permission('evaluations.saisir')
  @Get()
  jour(@CurrentUser() compte: Compte, @Query('date', { schema: Jour.optional() }) date?: string) {
    return this.appel.jour(contexte(compte), auteur(compte), date);
  }

  @Permission('evaluations.saisir')
  @Get('seances/:id')
  lire(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string) {
    return this.appel.lire(contexte(compte), auteur(compte), id);
  }

  @Permission('evaluations.saisir')
  @Post('seances/:id')
  @HttpCode(200)
  valider(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string, @Body({ schema: ValiderSchema }) body: z.infer<typeof ValiderSchema>) {
    return this.appel.valider(contexte(compte), auteur(compte), id, body.absences);
  }

  @Permission('evaluations.saisir')
  @Get('absences')
  absences(@CurrentUser() compte: Compte, @Query({ schema: FiltreSchema }) f: z.infer<typeof FiltreSchema>) {
    exigerSecretariat(auteur(compte).toutes);
    return this.appel.absences(contexte(compte), f);
  }

  @Permission('evaluations.saisir')
  @Patch('absences/:id')
  @HttpCode(204)
  justifier(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string, @Body({ schema: JustifierSchema }) body: z.infer<typeof JustifierSchema>): Promise<void> {
    exigerSecretariat(auteur(compte).toutes);
    return this.appel.justifier(contexte(compte), auteur(compte).utilisateurId, id, body);
  }

  /** Valide des absences et prévient les familles par e-mail. */
  @Permission('evaluations.saisir')
  @Post('absences/valider')
  @HttpCode(200)
  validerAbsences(@CurrentUser() compte: Compte, @Body({ schema: ValiderAbsencesSchema }) body: z.infer<typeof ValiderAbsencesSchema>) {
    const { toutes, utilisateurId } = auteur(compte);
    exigerSecretariat(toutes);
    return this.validation.valider(contexte(compte), utilisateurId, [...new Set(body.ids)], body.renvoyer);
  }

  @Permission('plannings.gerer')
  @Get('annees')
  annees(@CurrentUser() compte: Compte) {
    return this.annee.annees(contexte(compte));
  }

  @Permission('plannings.gerer')
  @Post('annee/apercu')
  @HttpCode(200)
  apercu(@CurrentUser() compte: Compte, @Body({ schema: DemandeSchema }) body: z.infer<typeof DemandeSchema>) {
    return this.annee.apercu(contexte(compte), body);
  }

  @Permission('plannings.gerer')
  @Post('annee')
  @HttpCode(200)
  creer(@CurrentUser() compte: Compte, @Body({ schema: DemandeSchema }) body: z.infer<typeof DemandeSchema>) {
    return this.annee.creer(contexte(compte), body);
  }
}
