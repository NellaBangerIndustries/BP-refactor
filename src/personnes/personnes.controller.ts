import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';

const CreerPersonneSchema = z.object({
  civilite: z.enum(['M', 'Mme', 'Mx']).optional(),
  nom: z.string().trim().min(1).max(200),
  prenom: z.string().trim().min(1).max(200),
  email: z.email().max(320).optional(),
  ville: z.string().trim().max(200).optional(),
});

/** Champs à changer ; null efface un champ facultatif. Au moins un champ. */
const ModifierPersonneSchema = z
  .object({
    civilite: z.enum(['M', 'Mme', 'Mx']).nullable(),
    nom: z.string().trim().min(1).max(200),
    prenom: z.string().trim().min(1).max(200),
    email: z.email().max(320).nullable(),
    ville: z.string().trim().max(200).nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Aucun champ à modifier.');

/** Colonne SQL de chaque champ modifiable : la requête n'utilise que ces noms, jamais ceux reçus. */
const COLONNES = { civilite: 'civilite', nom: 'nom', prenom: 'prenom', email: 'email', ville: 'ville' } as const;

const IdSchema = z.uuid();

@Controller('personnes')
export class PersonnesController {
  constructor(private readonly orgDb: OrganisationDb) {}

  // Pas de filtre sur l'établissement dans les requêtes : c'est la RLS qui le fait.
  @Permission('personnes.lire')
  @Get()
  async lister(@CurrentUser() compte: Compte) {
    const { rows } = await this.orgDb.withOrganisation(contexte(compte), (tx) =>
      tx.execute(sql`
        select id, civilite, nom, prenom, email, ville, created_at
          from personnes.personne where deleted_at is null
         order by nom, prenom limit 500`),
    );
    return rows;
  }

  @Permission('personnes.modifier')
  @Post()
  async creer(@CurrentUser() compte: Compte, @Body({ schema: CreerPersonneSchema }) body: z.infer<typeof CreerPersonneSchema>) {
    const ctx = contexte(compte);
    const { rows } = await this.orgDb.withOrganisation(ctx, (tx) =>
      tx.execute(sql`
        insert into personnes.personne (organisation_id, civilite, nom, prenom, email, ville)
        values (${ctx.organisationId}, ${body.civilite ?? null}, ${body.nom}, ${body.prenom},
                ${body.email ?? null}, ${body.ville ?? null})
        returning id, civilite, nom, prenom, email, ville, created_at`),
    );
    return rows[0];
  }

  @Permission('personnes.modifier')
  @Patch(':id')
  async modifier(
    @CurrentUser() compte: Compte,
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: ModifierPersonneSchema }) body: z.infer<typeof ModifierPersonneSchema>,
  ) {
    const affectations = (Object.keys(COLONNES) as (keyof typeof COLONNES)[])
      .filter((champ) => body[champ] !== undefined)
      .map((champ) => sql`${sql.identifier(COLONNES[champ])} = ${body[champ]}`);
    const { rows } = await this.orgDb.withOrganisation(contexte(compte), (tx) =>
      tx.execute(sql`
        update personnes.personne set ${sql.join(affectations, sql`, `)}
         where id = ${id} and deleted_at is null
        returning id, civilite, nom, prenom, email, ville, created_at`),
    );
    if (!rows[0]) throw new NotFoundException('Personne introuvable.');
    return rows[0];
  }

  /** Suppression logique : la fiche reste pour l'historique (et le journal d'audit la trace). */
  @Permission('personnes.modifier')
  @Delete(':id')
  @HttpCode(204)
  async supprimer(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string): Promise<void> {
    const result = await this.orgDb.withOrganisation(contexte(compte), (tx) =>
      tx.execute(sql`update personnes.personne set deleted_at = now() where id = ${id} and deleted_at is null`),
    );
    if (!result.rowCount) throw new NotFoundException('Personne introuvable.');
  }
}
