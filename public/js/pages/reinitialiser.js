import { api, lireJeton, message, surEnvoi, zoneMessage } from './commun-acces.js';

const formulaire = document.getElementById('formulaire');
const jeton = lireJeton();
if (!jeton) {
  formulaire.hidden = true;
  message(zoneMessage, 'Ce lien est incomplet. Demandez-en un nouveau.');
}

surEnvoi(formulaire, async ({ motDePasse, confirmation }) => {
  if (motDePasse !== confirmation) throw new Error('Les deux saisies sont différentes.');
  await api('POST', '/auth/reinitialiser', { jeton, motDePasse });
  formulaire.hidden = true;
  message(zoneMessage, 'Votre mot de passe est enregistré. Vous pouvez vous connecter.', 'succes');
});
