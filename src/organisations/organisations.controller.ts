import { Body, Controller, Get, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { SuperAdmin } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { listeTexte } from '../db/sql.js';
import { filtrePermissions, ROLES_PAR_DEFAUT } from './roles-par-defaut.js';

const commun = {
  nom: z.string().trim().min(1).max(200),
  profil: z.enum(['artistique', 'hors_contrat']),
};
// La base déduit le statut de type_structure (migration 0004). Il est tout de même demandé
// ici pour refuser une incohérence (« privé » avec une métropole) au lieu de la corriger en
// silence. Un établissement public choisit sa collectivité de rattachement ; la régie
// (titres de recette, comptable public) n'existe que pour lui.
const CreerOrganisationSchema = z.discriminatedUnion('statut', [
  z.object({
    ...commun,
    statut: z.literal('public'),
    typeStructure: z.enum(['commune', 'intercommunalite', 'communaute_agglomeration', 'metropole']),
    regiePublique: z.boolean().default(false),
  }),
  z.object({
    ...commun,
    statut: z.literal('prive'),
    typeStructure: z.enum(['association', 'societe', 'autre']),
    regiePublique: z.literal(false).default(false),
  }),
]);

@Controller('organisations')
export class OrganisationsController {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly orgDb: OrganisationDb,
  ) {}

  @SuperAdmin()
  @Get()
  async lister() {
    const { rows } = await this.db.execute(sql`select * from authentification.lister_organisations()`);
    return rows;
  }

  @SuperAdmin()
  @Post()
  async creer(
    @CurrentUser() compte: Compte,
    @Body({ schema: CreerOrganisationSchema }) body: z.infer<typeof CreerOrganisationSchema>,
  ) {
    const id = randomUUID();
    // Tout dans une transaction posée sur le nouvel établissement : la RLS autorise ses propres lignes.
    await this.orgDb.withOrganisation({ organisationId: id, utilisateurId: compte.id }, async (tx) => {
      await tx.execute(sql`
        insert into socle.organisation (id, profil_id, nom, type_structure, regie_publique)
        select ${id}, p.id, ${body.nom}, ${body.typeStructure}, ${body.regiePublique}
          from socle.profil p where p.code = ${body.profil}`);
      for (const role of ROLES_PAR_DEFAUT) {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into socle.role (organisation_id, code, libelle, systeme)
          values (${id}, ${role.code}, ${role.libelle}, true) returning id`);
        const f = filtrePermissions(role.permissions);
        const filtre =
          f.mode === 'toutes' ? sql`` : f.mode === 'sauf' ? sql`where code not in ${listeTexte(f.codes)}` : sql`where code in ${listeTexte(f.codes)}`;
        await tx.execute(sql`
          insert into socle.role_permission (organisation_id, role_id, permission_code)
          select ${id}, ${rows[0].id}, code from socle.permission ${filtre}`);
      }
    });
    return { id, nom: body.nom };
  }
}
