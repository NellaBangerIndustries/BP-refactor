import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { IdentifiantsService } from '../auth/identifiants.service.js';
import { NouveauMotDePasseSchema } from '../auth/mot-de-passe.js';
import { EmailSchema, IdSchema } from '../commun/schemas.js';
import { UtilisateursService } from './utilisateurs.service.js';

const nouveauCompte = { email: EmailSchema, motDePasse: NouveauMotDePasseSchema.optional() };
const CreerUtilisateurSchema = z.object({ ...nouveauCompte, role: z.string().min(1).max(64) }).strict();
const CreerAccesSchema = z.object({ ...nouveauCompte, personneId: z.uuid() }).strict();
const ActifSchema = z.object({ actif: z.boolean() }).strict();

/** Comptes de l'établissement courant. Réservé à la permission « administration ». */
@Controller('utilisateurs')
export class UtilisateursController {
  constructor(
    private readonly utilisateurs: UtilisateursService,
    private readonly identifiants: IdentifiantsService,
  ) {}

  @Permission('administration')
  @Get()
  lister(@CurrentUser() compte: Compte) {
    return this.utilisateurs.lister(contexte(compte));
  }

  @Permission('administration')
  @Get('roles')
  roles(@CurrentUser() compte: Compte) {
    return this.utilisateurs.roles(contexte(compte));
  }

  @Permission('administration')
  @Post()
  creer(@CurrentUser() compte: Compte, @Body({ schema: CreerUtilisateurSchema }) body: z.infer<typeof CreerUtilisateurSchema>) {
    return this.utilisateurs.creerPersonnel(contexte(compte), body, body.role);
  }

  /** Compte de connexion lié à cette personne, s'il existe (fiche élève : accès à l'espace élève). */
  @Permission('administration')
  @Get('personne/:personneId')
  compteDePersonne(@CurrentUser() compte: Compte, @Param('personneId', { schema: IdSchema }) personneId: string) {
    return this.utilisateurs.compteDePersonne(contexte(compte), personneId);
  }

  /** Crée le compte de l'enseignant, ou ajoute le rôle au compte que cette personne a déjà. */
  @Permission('administration')
  @Post('enseignant')
  creerAccesEnseignant(@CurrentUser() compte: Compte, @Body({ schema: CreerAccesSchema }) body: z.infer<typeof CreerAccesSchema>) {
    return this.utilisateurs.creerAccesEnseignant(contexte(compte), body, body.personneId);
  }

  @Permission('administration')
  @Post('eleve')
  creerAccesEleve(@CurrentUser() compte: Compte, @Body({ schema: CreerAccesSchema }) body: z.infer<typeof CreerAccesSchema>) {
    return this.utilisateurs.creerAccesEleve(contexte(compte), body, body.personneId);
  }

  /** Envoie un lien pour choisir son mot de passe : l'administration ne le connaît jamais. */
  @Permission('administration')
  @Post(':id/invitation')
  @HttpCode(204)
  inviter(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string): Promise<void> {
    return this.identifiants.inviter(contexte(compte), id);
  }

  /** Désactiver un compte ferme ses sessions. */
  @Permission('administration')
  @Patch(':id/actif')
  @HttpCode(204)
  changerActif(
    @CurrentUser() compte: Compte,
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: ActifSchema }) body: z.infer<typeof ActifSchema>,
  ): Promise<void> {
    return this.utilisateurs.changerActif(contexte(compte), id, body.actif);
  }
}
