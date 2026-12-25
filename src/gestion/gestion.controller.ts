import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { contexte, SuperAdmin } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import {
  DecalageSchema, type Insertion, InsertionSchema, LimiteSchema, type Modification, ModificationSchema, NomSqlSchema, SensSchema, type Suppression, SuppressionSchema,
} from '../commun/schemas.js';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { GestionService, SCHEMAS } from './gestion.service.js';

/** Schéma hors périmètre : refusé d'emblée, avant même de regarder l'établissement actif. */
const SchemaGereSchema = z.enum(SCHEMAS);

/**
 * Gestion globale : lecture et écriture de toutes les tables métier, pour le super
 * administrateur, dans l'établissement actif. Passe par le rôle de l'API : RLS,
 * contraintes, règles métier et journal d'audit restent actifs.
 */
@Controller('gestion/tables')
export class GestionController {
  constructor(
    private readonly orgDb: OrganisationDb,
    private readonly gestion: GestionService,
  ) {}

  @SuperAdmin()
  @Get()
  tables(@CurrentUser() compte: Compte) {
    return this.orgDb.withOrganisation(contexte(compte), (tx) => this.gestion.tables(tx));
  }

  @SuperAdmin()
  @Get(':schema/:table')
  lire(
    @CurrentUser() compte: Compte,
    @Param('schema', { schema: SchemaGereSchema }) schema: string,
    @Param('table', { schema: NomSqlSchema }) table: string,
    @Query('limite', { schema: LimiteSchema }) limite: number,
    @Query('decalage', { schema: DecalageSchema }) decalage: number,
    @Query('tri', { schema: NomSqlSchema.optional() }) tri: string | undefined,
    @Query('sens', { schema: SensSchema }) sens: 'asc' | 'desc',
  ) {
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const description = await this.gestion.decrire(tx, schema, table);
      return { description, ...(await this.gestion.lignes(tx, description, limite, decalage, tri ? { colonne: tri, sens } : undefined)) };
    });
  }

  @SuperAdmin()
  @Post(':schema/:table/lignes')
  inserer(
    @CurrentUser() compte: Compte,
    @Param('schema', { schema: SchemaGereSchema }) schema: string,
    @Param('table', { schema: NomSqlSchema }) table: string,
    @Body({ schema: InsertionSchema }) body: Insertion,
  ) {
    const ctx = contexte(compte);
    return this.orgDb.withOrganisation(ctx, async (tx) =>
      this.gestion.inserer(tx, await this.gestion.decrire(tx, schema, table), body.valeurs, ctx.organisationId),
    );
  }

  @SuperAdmin()
  @Patch(':schema/:table/lignes')
  modifier(
    @CurrentUser() compte: Compte,
    @Param('schema', { schema: SchemaGereSchema }) schema: string,
    @Param('table', { schema: NomSqlSchema }) table: string,
    @Body({ schema: ModificationSchema }) body: Modification,
  ) {
    return this.orgDb.withOrganisation(contexte(compte), async (tx) =>
      this.gestion.modifier(tx, await this.gestion.decrire(tx, schema, table), body.cle, body.valeurs),
    );
  }

  @SuperAdmin()
  @Delete(':schema/:table/lignes')
  @HttpCode(204)
  async supprimer(
    @CurrentUser() compte: Compte,
    @Param('schema', { schema: SchemaGereSchema }) schema: string,
    @Param('table', { schema: NomSqlSchema }) table: string,
    @Body({ schema: SuppressionSchema }) body: Suppression,
  ): Promise<void> {
    await this.orgDb.withOrganisation(contexte(compte), async (tx) =>
      this.gestion.supprimer(tx, await this.gestion.decrire(tx, schema, table), body.cle),
    );
  }
}
