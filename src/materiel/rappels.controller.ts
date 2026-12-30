import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { sql } from 'drizzle-orm';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { lireRappels, lireReglages, type Reglages, ReglagesSchema } from './rappels.js';

/** Échéances du matériel et des salles. Réservé à qui gère le matériel : les prêts disent qui a quoi. */
@Controller('materiel/rappels')
export class RappelsController {
  constructor(private readonly orgDb: OrganisationDb) {}

  @Permission('materiel.gerer')
  @Get()
  lire(@CurrentUser() compte: Compte) {
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const reglages = await lireReglages(tx);
      return { reglages, rappels: await lireRappels(tx, reglages) };
    });
  }

  @Permission('materiel.gerer')
  @Post('reglages')
  @HttpCode(200)
  regler(@CurrentUser() compte: Compte, @Body({ schema: ReglagesSchema }) reglages: Reglages) {
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      await tx.execute(sql`
        update socle.organisation set parametres = parametres || jsonb_build_object('rappels_materiel', ${JSON.stringify(reglages)}::jsonb)
         where id = socle.organisation_courante()`);
      return { reglages };
    });
  }
}
