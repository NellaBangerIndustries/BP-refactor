// Journal d'audit : qui a modifié quoi, et quand.

import { api, el, lisible, tableau } from '../commun.js';

export async function afficherAudit(zone) {
  const entrees = await api('GET', '/audit');
  zone.append(
    el('p', { class: 'aide' }, 'Les 200 dernières modifications de données sensibles de cet établissement. Les empreintes de mot de passe sont masquées.'),
    tableau(entrees, [
      { cle: 'realise_le', titre: 'Date', tri: 'realise_le' },
      { cle: 'schema_table', titre: 'Table', tri: 'schema_table' },
      { cle: 'operation', titre: 'Opération', tri: 'operation' },
      { cle: 'champs_modifies', titre: 'Champs modifiés', tri: 'champs_modifies', valeurTri: (e) => lisible(e.champs_modifies) },
      { titre: 'Auteur', rendu: (e) => e.auteur ?? 'Système', tri: 'auteur', valeurTri: (e) => e.auteur },
      { titre: 'Détail', rendu: (e) => el('details', {}, el('summary', {}, 'voir'), el('pre', {}, JSON.stringify({ avant: e.anciennes_valeurs, apres: e.nouvelles_valeurs }, null, 2))) },
    ], 'Aucune modification enregistrée.', 'Journal d’audit'),
  );
}
