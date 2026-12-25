// Compte connecté et ses droits (l'API vérifie de toute façon chaque demande).

export const etat = { compte: null };

export const estSuperAdmin = () => etat.compte?.type === 'super_admin';
export const peut = (code) => estSuperAdmin() || Boolean(etat.compte?.permissions?.includes(code));
export const aUnEtablissement = () => Boolean(etat.compte?.organisation);
/** Personnel de l'établissement (au moins un rôle) ou super administrateur ; sinon compte personnel (élève, parent). */
export const estPersonnel = () => estSuperAdmin() || Boolean(etat.compte?.personnel);
/** Compte lié à une personne qui a une fiche élève : il a un espace élève. */
export const aUnEspace = () => etat.compte?.type === 'utilisateur' && Boolean(etat.compte.eleve);
