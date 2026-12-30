import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { IdSchema } from '../commun/schemas.js';
import { CODES_CRITERES } from './criteres.js';
import { StatistiquesService } from './statistiques.service.js';

/** « annee » (année par année) ou débuts de tranches croissants : « 6,11,15,18 ». */
export const AgesSchema = z
  .string()
  .regex(/^(annee|\d{1,3}(,\d{1,3}){0,14})$/, 'Tranches d’âge : des nombres séparés par des virgules.')
  .transform((v) => (v === 'annee' ? null : v.split(',').map(Number)))
  .refine((b) => !b || b.every((n, i) => n > (i ? b[i - 1] : 0)), 'Tranches d’âge : chaque nombre doit être plus grand que le précédent.');

const DemandeSchema = z
  .object({
    critere: z.enum(CODES_CRITERES),
    croisement: z.enum(CODES_CRITERES).optional(),
    annee: IdSchema.optional(),
    ages: AgesSchema.default([6, 11, 15, 18, 26, 60]),
    site: IdSchema.optional(),
    departement: IdSchema.optional(),
    cursus: IdSchema.optional(),
    discipline: z.enum(['musique', 'danse', 'theatre', 'autre']).optional(),
    sexe: z.enum(['F', 'M', 'X']).optional(),
  })
  .strict();

/** Répartition des élèves inscrits : des nombres seulement, aucun nom. */
@Controller('statistiques')
export class StatistiquesController {
  constructor(private readonly statistiques: StatistiquesService) {}

  @Permission('personnes.lire')
  @Get('options')
  options(@CurrentUser() compte: Compte) {
    return this.statistiques.options(compte);
  }

  @Permission('personnes.lire')
  @Get()
  compter(@CurrentUser() compte: Compte, @Query({ schema: DemandeSchema }) demande: z.infer<typeof DemandeSchema>) {
    return this.statistiques.compter(compte, demande);
  }
}
