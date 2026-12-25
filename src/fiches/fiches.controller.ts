import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { Connecte, contexte } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { CalendrierService } from '../calendrier/calendrier.service.js';
import {
  DecalageSchema, type Insertion, InsertionSchema, LimiteSchema, type Modification, ModificationSchema, NomSqlSchema, SensSchema, type Suppression, SuppressionSchema,
} from '../commun/schemas.js';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { FichesService } from './fiches.service.js';

/** « schema.table » ; l'existence dans la liste blanche est vérifiée par le service. */
const EntiteSchema = z.string().regex(/^[a-z_]+\.[a-z_]+$/);
const TexteOptionnel = z.string().trim().max(200).optional();
/** Colonne de tri (nom de colonne, ou « __libelle ») et sens ; validée ensuite contre le catalogue. */
const TriSchema = z.string().regex(/^(__libelle|[a-z_][a-z0-9_]*)$/).optional();

/**
 * Fiches de l'établissement actif (personnes, établissement, cours), pour tout compte
 * connecté : chaque entité exige sa propre permission (voir catalogue.ts), vérifiée par
 * FichesService. La base applique en plus RLS, contraintes et journal d'audit.
 */
@Controller('fiches')
export class FichesController {
  constructor(
    private readonly orgDb: OrganisationDb,
    private readonly fiches: FichesService,
    private readonly calendrier: CalendrierService,
  ) {}

  /** Entités lisibles par ce compte, avec ses droits d'écriture. */
  @Connecte()
  @Get()
  catalogue(@CurrentUser() compte: Compte) {
    return this.fiches.catalogue(compte);
  }

  @Connecte()
  @Get(':entite')
  lister(
    @CurrentUser() compte: Compte,
    @Param('entite', { schema: EntiteSchema }) entite: string,
    @Query('filtre', { schema: NomSqlSchema.optional() }) filtre: string | undefined,
    @Query('valeur', { schema: z.string().max(200).optional() }) valeur: string | undefined,
    @Query('recherche', { schema: TexteOptionnel }) recherche: string | undefined,
    @Query('tri', { schema: TriSchema }) tri: string | undefined,
    @Query('sens', { schema: SensSchema }) sens: 'asc' | 'desc',
    @Query('limite', { schema: LimiteSchema }) limite: number,
    @Query('decalage', { schema: DecalageSchema }) decalage: number,
  ) {
    return this.orgDb.withOrganisation(contexte(compte), (tx) =>
      this.fiches.lister(tx, compte, entite, {
        filtre: filtre && valeur !== undefined ? { colonne: filtre, valeur } : undefined,
        recherche: recherche || undefined,
        ordre: tri ? { colonne: tri, sens } : undefined,
        limite,
        decalage,
      }),
    );
  }

  @Connecte()
  @Get(':entite/options/:colonne')
  options(
    @CurrentUser() compte: Compte,
    @Param('entite', { schema: EntiteSchema }) entite: string,
    @Param('colonne', { schema: NomSqlSchema }) colonne: string,
    @Query('recherche', { schema: TexteOptionnel }) recherche: string | undefined,
  ) {
    return this.orgDb.withOrganisation(contexte(compte), (tx) => this.fiches.options(tx, compte, entite, colonne, recherche || undefined));
  }

  @Connecte()
  @Post(':entite')
  async inserer(
    @CurrentUser() compte: Compte,
    @Param('entite', { schema: EntiteSchema }) entite: string,
    @Body({ schema: InsertionSchema }) body: Insertion,
  ) {
    const ctx = contexte(compte);
    const resultat = await this.orgDb.withOrganisation(ctx, (tx) => this.fiches.inserer(tx, compte, entite, body.valeurs, ctx.organisationId));
    // Nouvelle année scolaire (enregistrée) : périodes d'activité = l'année moins les vacances de l'académie.
    const id = (resultat as { cle?: { id?: unknown } }).cle?.id;
    if (entite === 'socle.annee_scolaire' && typeof id === 'string') {
      return { ...resultat, calendrier: await this.calendrier.completerAnnee(ctx, id) };
    }
    return resultat;
  }

  @Connecte()
  @Patch(':entite')
  modifier(
    @CurrentUser() compte: Compte,
    @Param('entite', { schema: EntiteSchema }) entite: string,
    @Body({ schema: ModificationSchema }) body: Modification,
  ) {
    return this.orgDb.withOrganisation(contexte(compte), (tx) => this.fiches.modifier(tx, compte, entite, body.cle, body.valeurs));
  }

  @Connecte()
  @Delete(':entite')
  @HttpCode(204)
  async supprimer(
    @CurrentUser() compte: Compte,
    @Param('entite', { schema: EntiteSchema }) entite: string,
    @Body({ schema: SuppressionSchema }) body: Suppression,
  ): Promise<void> {
    await this.orgDb.withOrganisation(contexte(compte), (tx) => this.fiches.supprimer(tx, compte, entite, body.cle));
  }
}
