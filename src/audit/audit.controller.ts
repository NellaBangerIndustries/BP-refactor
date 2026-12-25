import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { sql } from 'drizzle-orm';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';

@Controller('audit')
export class AuditController {
  constructor(private readonly orgDb: OrganisationDb) {}

  /** Les 200 dernières modifications de l'établissement courant. */
  @Permission('administration')
  @Get()
  async dernieres(@CurrentUser() compte: Compte) {
    const { rows } = await this.orgDb.withOrganisation(contexte(compte), (tx) =>
      tx.execute(sql`
        select j.id, j.realise_le, j.schema_table, j.operation, j.enregistrement_id, j.champs_modifies, j.utilisateur_id,
               coalesce(u.email, sa.nom || ' (plateforme)') as auteur, j.anciennes_valeurs, j.nouvelles_valeurs
          from audit.journal_audit j
          left join socle.utilisateur u on u.id = j.utilisateur_id
          left join authentification.super_administrateur sa on sa.id = j.utilisateur_id
         order by j.id desc limit 200`),
    );
    return rows;
  }
}
