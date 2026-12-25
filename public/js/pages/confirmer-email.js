import { api, lireJeton, message, surEnvoi, zoneMessage } from './commun-acces.js';

const formulaire = document.getElementById('formulaire');
const jeton = lireJeton();
if (!jeton) {
  formulaire.hidden = true;
  message(zoneMessage, 'Ce lien est incomplet. Refaites la demande depuis votre profil.');
}

// Un clic est demandé : les antivirus de messagerie ouvrent les liens tout seuls.
surEnvoi(formulaire, async () => {
  await api('POST', '/auth/confirmer-email', { jeton });
  formulaire.hidden = true;
  message(zoneMessage, 'Votre nouvelle adresse est confirmée. Utilisez-la pour vous connecter.', 'succes');
});
