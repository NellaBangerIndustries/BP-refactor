import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { IdSchema } from '../commun/schemas.js';
import { ReinscriptionService } from './reinscription.service.js';

const ReinscrireSchema = z.object({ inscriptionIds: z.array(IdSchema).min(1).max(5000) }).strict();

/** Réinscriptions d'une année sur la suivante : voir (personnes.lire), réinscrire (inscriptions.gerer). */
@Controller('reinscriptions')
export class ReinscriptionController {
  constructor(private readonly reinscriptions: ReinscriptionService) {}

  @Permission('personnes.lire')
  @Get()
  lire(@CurrentUser() compte: Compte) {
    return this.reinscriptions.lire(contexte(compte));
  }

  @Permission('inscriptions.gerer')
  @Post()
  @HttpCode(200)
  reinscrire(@CurrentUser() compte: Compte, @Body({ schema: ReinscrireSchema }) body: z.infer<typeof ReinscrireSchema>) {
    return this.reinscriptions.reinscrire(contexte(compte), body.inscriptionIds);
  }
}
