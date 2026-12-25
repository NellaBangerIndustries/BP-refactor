import { z } from 'zod';

export const LONGUEUR_MIN = 12;

/** Morceaux des mots de passe les plus courants : longs ou non, ils se devinent en premier. */
const COURANTS = ['motdepasse', 'password', 'azertyuiop', 'qwertyuiop', '123456789', 'administrateur', 'bienvenue', 'changeme'];

/** Pourquoi ce mot de passe est refusé, ou null s'il convient. La longueur protège plus que la complexité (CNIL, ANSSI). */
export function defautMotDePasse(motDePasse: string, email?: string): string | null {
  if (motDePasse.length < LONGUEUR_MIN) return `Le mot de passe doit faire au moins ${LONGUEUR_MIN} caractères.`;
  if (motDePasse.length > 128) return 'Le mot de passe ne doit pas dépasser 128 caractères.';
  if (new Set(motDePasse.toLowerCase()).size < 5) return 'Ce mot de passe répète trop les mêmes caractères.';
  const reduit = motDePasse.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  // Un mot courant est accepté au milieu d'une vraie phrase de passe, pas complété de quelques caractères.
  if (COURANTS.some((mot) => reduit.includes(mot) && reduit.length - mot.length < 5)) return 'Ce mot de passe est trop courant : choisissez une phrase de plusieurs mots.';
  const identifiant = email?.split('@')[0]?.toLowerCase();
  if (identifiant && identifiant.length >= 4 && motDePasse.toLowerCase().includes(identifiant)) return 'Le mot de passe ne doit pas contenir votre adresse e-mail.';
  return null;
}

/** Nouveau mot de passe : jamais rogné, les espaces en font partie. */
export const NouveauMotDePasseSchema = z.string().max(1000).superRefine((v, ctx) => {
  const defaut = defautMotDePasse(v);
  if (defaut) ctx.addIssue({ code: 'custom', message: defaut });
});
