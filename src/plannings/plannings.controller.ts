import { Controller, ForbiddenException, Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { Connecte, contexte } from '../auth/acces.policy.js';
import { type Compte, estPersonnel } from '../auth/compte.js';
import { IdSchema } from '../commun/schemas.js';
import { PlanningSallesService } from './planning-salles.service.js';

const DemandeSchema = z.object({ annee: IdSchema.optional(), semaine: z.iso.date().optional() }).strict();

/** Planning des salles : lisible par tout le personnel, comme les cours et les salles. */
@Controller('plannings')
export class PlanningsController {
  constructor(private readonly planning: PlanningSallesService) {}

  @Connecte()
  @Get('salles')
  salles(@CurrentUser() compte: Compte, @Query({ schema: DemandeSchema }) demande: z.infer<typeof DemandeSchema>) {
    if (!estPersonnel(compte)) throw new ForbiddenException('Réservé au personnel de l’établissement.');
    return this.planning.lire(contexte(compte), demande);
  }
}
