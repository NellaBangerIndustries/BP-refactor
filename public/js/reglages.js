// Réglages d'affichage, gardés dans ce navigateur (cookies de confort, sans consentement requis).
// Le serveur les lit pour envoyer directement la bonne page (src/pages.ts).

const UN_AN = 365 * 24 * 3600;
const racine = document.documentElement;

export const reglage = (nom) => racine.dataset[nom];

export function changerReglage(nom, valeur) {
  document.cookie = `${nom}=${valeur}; Path=/; Max-Age=${UN_AN}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
  racine.dataset[nom] = valeur;
  // Changer d'interface change la feuille de styles et le menu : la page se recharge au même endroit.
  if (nom === 'interface') location.reload();
}
