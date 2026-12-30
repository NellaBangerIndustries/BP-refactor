import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { IdSchema } from '../commun/schemas.js';
import { FORMULES, type Grille, PRIX_PAR_TRANCHE } from './calcul.js';
import { TarifsService } from './tarifs.service.js';

const Centimes = z.number().int().min(0).max(1_000_000_00);
const ParTranche = z.array(Centimes);
const Pourcentage = z.number().positive().max(100).multipleOf(0.01);
const GrilleSchema: z.ZodType<Grille> = z.object({
  seuils: z.array(Centimes).min(1).max(9),
  initiation: ParTranche, parcoursEnfant: ParTranche, parcoursAdulte: ParTranche, atelierEnfant: ParTranche, atelierAdulte: ParTranche,
  supplementEnfant: ParTranche, supplementAdulte: ParTranche, location: ParTranche,
  inclusif: Centimes, fraisPremiere: Centimes, fraisChamd: Centimes, reductionTrajet: Pourcentage, majorationHors: Pourcentage,
}).strict().superRefine((g, c) => {
  if (g.seuils.some((s, i) => i > 0 && s <= g.seuils[i - 1])) c.addIssue({ code: 'custom', path: ['seuils'], message: 'Les plafonds de quotient doivent aller du plus petit au plus grand.' });
  for (const cle of PRIX_PAR_TRANCHE) if (g[cle].length !== g.seuils.length + 1) c.addIssue({ code: 'custom', path: [cle], message: 'Il faut un prix par tranche de quotient.' });
});
const ChoixSchema = z.object({
  formule: z.enum(FORMULES),
  supplements: z.array(z.iso.date().nullable()).max(5).optional(),
  location: z.boolean().optional(),
  trajet: z.boolean().optional(),
  premiereInscription: z.boolean().nullable().optional(),
  mdphVueLe: z.iso.date().nullable().optional(),
  quotient: Centimes.nullable().optional(),
}).strict();

/** Grille tarifaire de l'année et tarif de chaque élève. Rien n'est facturé ici. */
@Controller('tarifs')
export class TarifsController {
  constructor(private readonly tarifs: TarifsService) {}

  @Permission('facturation.lire')
  @Get('grille')
  grille(@CurrentUser() compte: Compte, @Query('annee', { schema: IdSchema.optional() }) annee?: string) {
    return this.tarifs.grille(contexte(compte), annee);
  }

  @Permission('etablissement.parametrer')
  @Post('grille/:annee')
  @HttpCode(200)
  enregistrer(@CurrentUser() compte: Compte, @Param('annee', { schema: IdSchema }) annee: string, @Body({ schema: GrilleSchema }) grille: Grille) {
    return this.tarifs.enregistrerGrille(contexte(compte), annee, grille);
  }

  @Permission('facturation.lire')
  @Get('eleves')
  eleves(@CurrentUser() compte: Compte, @Query('annee', { schema: IdSchema.optional() }) annee?: string) {
    return this.tarifs.eleves(contexte(compte), annee);
  }

  @Permission('facturation.lire')
  @Get('eleves/:id')
  eleve(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string) {
    return this.tarifs.eleve(contexte(compte), id);
  }

  @Permission('facturation.emettre')
  @Patch('eleves/:id')
  choisir(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string, @Body({ schema: ChoixSchema }) choix: z.infer<typeof ChoixSchema>) {
    return this.tarifs.choisir(contexte(compte), id, choix);
  }
}
