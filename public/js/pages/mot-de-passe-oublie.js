import { api, message, surEnvoi, zoneMessage } from './commun-acces.js';

surEnvoi(document.getElementById('formulaire'), async ({ email }) => {
  const reponse = await api('POST', '/auth/mot-de-passe-oublie', { email });
  message(zoneMessage, `${reponse.message} Le lien est valable une heure. Pensez à regarder les indésirables.`, 'succes');
});
