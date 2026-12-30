/**
 * Rôles créés avec chaque établissement.
 * permissions : '*' = toutes ; { sauf } = toutes sauf celles-là ; sinon la liste des codes.
 * Module sans dépendance : partagé par l'API (création d'établissement) et par le jeu de
 * démonstration (scripts/seed.ts), pour qu'ils ne divergent jamais.
 *
 * Le secrétariat modifie tout dans son établissement, sauf les comptes, les rôles et le
 * journal d'audit (permission « administration »). L'enseignant fait l'appel de ses propres séances.
 */
export type PermissionsRole = '*' | { sauf: readonly string[] } | readonly string[];

export const ROLES_PAR_DEFAUT: readonly { code: string; libelle: string; permissions: PermissionsRole }[] = [
  { code: 'administration', libelle: 'Administration', permissions: '*' },
  { code: 'secretariat', libelle: 'Secrétariat', permissions: { sauf: ['administration'] } },
  { code: 'enseignant', libelle: 'Enseignant', permissions: ['evaluations.saisir'] },
  { code: 'consultation', libelle: 'Consultation', permissions: ['personnes.lire'] },
];

/** Codes de permission exclus (sauf) ou retenus (liste) ; '*' n'en filtre aucun. */
export function filtrePermissions(permissions: PermissionsRole): { mode: 'toutes' } | { mode: 'sauf' | 'seulement'; codes: string[] } {
  if (permissions === '*') return { mode: 'toutes' };
  if ('sauf' in permissions) return { mode: 'sauf', codes: [...permissions.sauf] };
  return { mode: 'seulement', codes: [...permissions] };
}
