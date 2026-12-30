import { Body, Controller, ForbiddenException, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { contexte, Permission } from '../auth/acces.policy.js';
import { aLaPermission, type Compte } from '../auth/compte.js';
import { IdSchema } from '../commun/schemas.js';
import { HomonymesSchema, type NouvelleInscription, NouvelleInscriptionSchema } from './nouvelle-inscription.schema.js';
import { NouvelleInscriptionService } from './nouvelle-inscription.service.js';

/** Formulaire unique d'inscription. Il crée aussi des personnes : il faut les deux permissions. */
@Controller('inscriptions/nouvelle')
export class NouvelleInscriptionController {
  constructor(private readonly inscriptions: NouvelleInscriptionService) {}

  @Permission('inscriptions.gerer')
  @Get()
  preparer(@CurrentUser() compte: Compte, @Query('annee', { schema: IdSchema.optional() }) annee?: string) {
    return this.inscriptions.preparer(this.acces(compte), annee);
  }

  @Permission('inscriptions.gerer')
  @Get('homonymes')
  homonymes(
    @CurrentUser() compte: Compte,
    @Query('nom', { schema: HomonymesSchema.nom }) nom: string,
    @Query('prenom', { schema: HomonymesSchema.prenom }) prenom: string,
    @Query('naissance', { schema: HomonymesSchema.naissance }) naissance?: string,
  ) {
    return this.inscriptions.homonymes(this.acces(compte), nom, prenom, naissance);
  }

  @Permission('inscriptions.gerer')
  @Get('personnes/:id')
  personne(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string) {
    return this.inscriptions.personne(this.acces(compte), id);
  }

  @Permission('inscriptions.gerer')
  @Post()
  inscrire(@CurrentUser() compte: Compte, @Body({ schema: NouvelleInscriptionSchema }) body: NouvelleInscription) {
    return this.inscriptions.inscrire(this.acces(compte), body);
  }

  private acces(compte: Compte) {
    if (!aLaPermission(compte, 'personnes.modifier')) throw new ForbiddenException('Votre rôle ne permet pas de créer des fiches de personnes.');
    return contexte(compte);
  }
}
