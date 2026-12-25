import { UUID } from '../commun/uuid.js';

/** Personne connectée, telle que les contrôleurs la reçoivent avec @CurrentUser(). */
export type Compte =
  | {
      type: 'super_admin';
      id: string;
      email: string;
      nom: string;
      /** Établissement dans lequel il travaille, choisi après la connexion. */
      organisation: { id: string; nom: string } | null;
    }
  | {
      type: 'utilisateur';
      id: string;
      email: string;
      organisation: { id: string; nom: string };
      /** Codes de socle.permission obtenus par ses rôles. */
      permissions: string[];
      /**
       * Compte du personnel : au moins un rôle dans l'établissement. Sans rôle, c'est un compte
       * personnel (élève, parent) : il ne voit que ses propres informations (espace élève).
       */
      personnel: boolean;
      /** Personne liée au compte (socle.utilisateur.personne_id), null pour un compte technique. */
      personneId: string | null;
      /** La personne liée a une fiche élève : le compte a un espace élève. */
      eleve: boolean;
    };

/** Ce que la table authentification.session lit avec la session (getSession). */
export interface ExtraSession {
  organisationActiveId: string | null;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: Compte;
    sessionExtra: ExtraSession;
  }
}

const SUPER_ADMIN_RE = new RegExp(`^sa:(${UUID})$`, 'i');
const UTILISATEUR_RE = new RegExp(`^u:(${UUID}):(${UUID})$`, 'i');

/**
 * Identifiant de compte stocké dans la session (`userId` pour @nestjs/authentication).
 * Un utilisateur porte son établissement : il faut le connaître pour lire sa fiche,
 * protégée par la RLS.
 */
export type IdentifiantSession =
  | { type: 'super_admin'; id: string }
  | { type: 'utilisateur'; organisationId: string; id: string };

export function encoderIdentifiant(identifiant: IdentifiantSession): string {
  return identifiant.type === 'super_admin'
    ? `sa:${identifiant.id}`
    : `u:${identifiant.organisationId}:${identifiant.id}`;
}

/** `null` si l'identifiant est illisible : la session est alors refusée. */
export function decoderIdentifiant(valeur: string): IdentifiantSession | null {
  const sa = SUPER_ADMIN_RE.exec(valeur);
  if (sa) return { type: 'super_admin', id: sa[1].toLowerCase() };
  const u = UTILISATEUR_RE.exec(valeur);
  if (u) return { type: 'utilisateur', organisationId: u[1].toLowerCase(), id: u[2].toLowerCase() };
  return null;
}

/**
 * Vrai pour le personnel de l'établissement (au moins un rôle) et le super administrateur.
 * Les données de l'établissement « lisibles par tout le personnel » (cours, salles, planning…)
 * ne le sont pas par un compte personnel d'élève ou de parent.
 */
export function estPersonnel(compte: Compte | null): boolean {
  if (!compte) return false;
  return compte.type === 'super_admin' || compte.personnel;
}

/** Vrai si le compte a la permission : un super administrateur les a toutes. */
export function aLaPermission(compte: Compte | null, code: string): boolean {
  if (!compte) return false;
  return compte.type === 'super_admin' || compte.permissions.includes(code);
}
