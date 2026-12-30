import { Controller, Get, Param, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { contexte, Permission } from '../auth/acces.policy.js';
import { aLaPermission, type Compte } from '../auth/compte.js';
import { IdSchema } from '../commun/schemas.js';
import { DossiersService, type Droits } from './dossiers.service.js';

const droits = (compte: Compte): Droits => ({
  facturation: aLaPermission(compte, 'facturation.lire'),
  motifs: aLaPermission(compte, 'evaluations.saisir'),
});

/** Dossiers en tête des fiches de personnes. L'argent n'est joint que pour qui a le droit de lire la facturation. */
@Controller('dossiers')
export class DossiersController {
  constructor(private readonly dossiers: DossiersService) {}

  @Permission('personnes.lire')
  @Get('eleves/:id')
  eleve(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string, @Query('annee', { schema: IdSchema.optional() }) annee?: string) {
    return this.dossiers.eleve(contexte(compte), id, droits(compte), annee);
  }

  @Permission('personnes.lire')
  @Get('enseignants/:id')
  enseignant(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string, @Query('annee', { schema: IdSchema.optional() }) annee?: string) {
    return this.dossiers.enseignant(contexte(compte), id, annee);
  }

  @Permission('personnes.lire')
  @Get('personnel/:id')
  personnel(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string) {
    return this.dossiers.personnel(contexte(compte), id);
  }

  @Permission('personnes.lire')
  @Get('foyers/:id')
  foyer(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string) {
    return this.dossiers.foyer(contexte(compte), id, droits(compte));
  }
}
