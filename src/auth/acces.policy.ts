import { BadRequestException } from '@nestjs/common';
import { Can, Policy } from '@nestjs/authorization';
import type { ContexteOrganisation } from '../db/organisation-db.service.js';
import { aLaPermission, type Compte } from './compte.js';

/**
 * Qui peut faire quoi. Les routes déclarent leur exigence avec les décorateurs
 * ci-dessous ; une route sans exigence est refusée (règle du module d'autorisation).
 */
@Policy()
export class AccesPolicy {
  connecte(compte: Compte | null): boolean {
    return compte !== null;
  }

  superAdmin(compte: Compte | null): boolean {
    return compte?.type === 'super_admin';
  }

  permission(compte: Compte | null, code: string): boolean {
    return aLaPermission(compte, code);
  }
}

export const Connecte = () => Can(AccesPolicy, 'connecte');
export const SuperAdmin = () => Can(AccesPolicy, 'superAdmin');
export const Permission = (code: string) => Can(AccesPolicy, 'permission', () => [code] as const);

/**
 * Établissement et auteur des requêtes de ce compte, pour OrganisationDb.
 * Un super administrateur doit d'abord choisir un établissement.
 */
export function contexte(compte: Compte): ContexteOrganisation {
  if (!compte.organisation) {
    throw new BadRequestException("Choisissez d'abord un établissement (page Établissements).");
  }
  return { organisationId: compte.organisation.id, utilisateurId: compte.id };
}
