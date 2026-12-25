import { Body, Controller, ForbiddenException, Get, NotFoundException, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { Connecte, contexte } from '../auth/acces.policy.js';
import { aLaPermission, type Compte } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { GeoApiService } from './geo-api.service.js';

const RechercheSchema = z.string().trim().min(2).max(100);
const AjoutSchema = z
  .object({
    codeInsee: z.string().regex(/^[0-9][0-9AB][0-9]{3}$/),
    codePostal: z.string().regex(/^[0-9]{5}$/),
  })
  .strict();

/**
 * Communes de l'établissement choisies dans le référentiel officiel (API Géo).
 * L'ajout n'accepte qu'un couple code INSEE / code postal vérifié auprès de l'État :
 * le nom vient de la source officielle, jamais d'une saisie libre. La zone tarifaire
 * reste un réglage de l'administration (Mon établissement › Communes).
 */
@Controller('communes')
export class CommunesController {
  constructor(
    private readonly orgDb: OrganisationDb,
    private readonly geo: GeoApiService,
  ) {}

  /** Recherche par nom ou code postal, ouverte à tout compte connecté (données publiques, utiles à « Mon profil ») ; plafonnée par utilisateur pour ménager le quota partagé de l'API. */
  @Connecte()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('recherche')
  rechercher(@Query('q', { schema: RechercheSchema }) q: string) {
    return this.geo.rechercher(q);
  }

  /** Ajoute la commune à l'établissement (ou renvoie celle qui existe déjà). */
  @Connecte()
  @Post()
  async ajouter(@CurrentUser() compte: Compte, @Body({ schema: AjoutSchema }) body: z.infer<typeof AjoutSchema>) {
    if (!aLaPermission(compte, 'personnes.modifier') && !aLaPermission(compte, 'etablissement.parametrer')) {
      throw new ForbiddenException('Votre rôle ne permet pas d’ajouter une commune.');
    }
    const ctx = contexte(compte);
    const commune = await this.geo.verifier(body.codeInsee, body.codePostal);
    if (!commune) throw new NotFoundException('Commune inconnue du référentiel officiel pour ce code postal.');

    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const insertion = await tx.execute<{ id: string }>(sql`
        insert into finance.commune (organisation_id, code_insee, code_postal, nom)
        values (${ctx.organisationId}, ${commune.codeInsee}, ${commune.codePostal}, ${commune.nom})
        on conflict (organisation_id, code_insee, code_postal) where code_insee is not null do nothing
        returning id`);
      const existante = insertion.rows[0]
        ? null
        : await tx.execute<{ id: string }>(sql`
            select id from finance.commune where code_insee = ${commune.codeInsee} and code_postal = ${commune.codePostal}`);
      const id = insertion.rows[0]?.id ?? existante!.rows[0].id;
      return { id, libelle: `${commune.nom} (${commune.codePostal})`, creee: Boolean(insertion.rows[0]), ...commune };
    });
  }
}
