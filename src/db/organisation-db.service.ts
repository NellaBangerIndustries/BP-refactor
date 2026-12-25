import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { estUuid } from '../commun/uuid.js';

export type Tx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

export interface ContexteOrganisation {
  /** Établissement dont on lit ou écrit les données (filtre RLS). */
  organisationId: string;
  /** Utilisateur à l'origine des modifications, inscrit dans le journal d'audit. */
  utilisateurId?: string;
}

const FUSEAU_PAR_DEFAUT = 'Europe/Paris';

/** Fuseau connu, sinon celui de Paris : une saisie libre erronée ne doit pas bloquer l'établissement. */
export function fuseauValide(fuseau: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', { timeZone: fuseau || FUSEAU_PAR_DEFAUT }).resolvedOptions().timeZone;
  } catch {
    return FUSEAU_PAR_DEFAUT;
  }
}

/**
 * Point d'entrée unique vers les données d'un établissement.
 *
 * Chaque appel ouvre une transaction et y pose app.organisation_id (et app.utilisateur_id),
 * que lisent les politiques RLS et le journal d'audit de la migration 0001. Le 3e argument
 * `true` de set_config limite ces valeurs à la transaction : la connexion rendue au pool
 * ne garde aucune trace de l'établissement précédent.
 */
@Injectable()
export class OrganisationDb {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async withOrganisation<T>(ctx: ContexteOrganisation, fn: (tx: Tx) => Promise<T>): Promise<T> {
    // Vérifié ici pour une erreur claire, plutôt qu'un échec de conversion dans une politique RLS.
    if (!estUuid(ctx.organisationId)) throw new Error('organisationId doit être un UUID');
    if (ctx.utilisateurId !== undefined && !estUuid(ctx.utilisateurId)) {
      throw new Error('utilisateurId doit être un UUID');
    }
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.organisation_id', ${ctx.organisationId}, true),
                   set_config('app.utilisateur_id', ${ctx.utilisateurId ?? ''}, true)`,
      );
      // Heures affichées et « aujourd'hui » dans le fuseau de l'établissement : la base hébergée est en UTC.
      const { rows } = await tx.execute<{ fuseau: string }>(
        sql`select fuseau_horaire as fuseau from socle.organisation where id = ${ctx.organisationId}`,
      );
      await tx.execute(sql`select set_config('TimeZone', ${fuseauValide(rows[0]?.fuseau)}, true)`);
      return fn(tx);
    });
  }
}
