// Établissements (super administrateur) : créer, et choisir celui où travailler.

import { api, el, tableau } from '../commun.js';
import { etat } from '../etat.js';
import { champ, formulaire, liste, pour } from '../formulaires.js';

export async function afficherEtablissements(zone, _chemin, rafraichir) {
  const organisations = await api('GET', '/organisations');
  const choisir = async (id) => {
    const { organisation } = await api('POST', '/auth/organisation-active', { organisationId: id });
    etat.compte = { ...etat.compte, organisation };
    await rafraichir();
  };
  const statut = choixStatut();
  const creation = formulaire(
    [
      champ('Nom', { name: 'nom', required: true, maxlength: 200 }),
      statut,
      liste('Profil', 'profil', [['artistique', 'Enseignement artistique'], ['hors_contrat', 'École hors contrat']]),
    ],
    'Créer',
    async (v) => {
      if (!v.statut) throw new Error('Indiquez si l’établissement est public ou privé.');
      await api('POST', '/organisations', { nom: v.nom ?? '', statut: v.statut, typeStructure: v.typeStructure, profil: v.profil });
      await rafraichir();
    },
  );
  creation.addEventListener('reset', () => statut.montrer(null));
  zone.append(
    tableau(organisations, [
      { cle: 'nom', titre: 'Nom', tri: 'nom' },
      { titre: 'Statut', rendu: statutLisible, tri: 'type_structure', valeurTri: statutLisible },
      { cle: 'profil_code', titre: 'Profil', tri: 'profil_code' },
      { cle: 'created_at', titre: 'Créé le', tri: 'created_at' },
      {
        titre: '',
        rendu: (o) =>
          o.id === etat.compte.organisation?.id
            ? el('span', { class: 'badge', 'data-info': 'Vous travaillez dans cet établissement.' }, 'Établissement actif')
            : el('button', { type: 'button', class: 'secondaire', 'data-info': 'Ouvre cet établissement : le menu montrera ses personnes, ses cours et ses salles.', onclick: () => choisir(o.id) }, 'Travailler ici', pour(o.nom)),
      },
    ], 'Aucun établissement pour l’instant.', 'Établissements'),
    etat.compte.organisation ? el('button', { type: 'button', class: 'secondaire', 'data-info': 'Vous restez connecté, sans établissement ouvert.', onclick: () => choisir(null) }, 'Ne plus travailler dans un établissement') : '',
    el('h2', {}, 'Nouvel établissement'),
    el('p', { class: 'aide' }, 'Il est créé avec trois rôles : administration (tout), secrétariat, consultation.'),
    creation,
  );
}

/** Rattachement d'un établissement public, forme juridique d'un établissement privé (valeurs de type_structure). */
const TYPES_PUBLICS = [
  ['commune', 'Communal'], ['intercommunalite', 'Intercommunal'],
  ['communaute_agglomeration', 'Communauté d’agglomération'], ['metropole', 'Métropole'],
];
const TYPES_PRIVES = [['association', 'Association'], ['societe', 'Société'], ['autre', 'Autre']];
const LIBELLES_TYPES = Object.fromEntries([...TYPES_PUBLICS, ...TYPES_PRIVES, ['etablissement_public', 'Établissement public']]);

/** « Public · Métropole », « Privé · Association » : statut puis type de structure. */
function statutLisible(o) {
  const type = LIBELLES_TYPES[o.type_structure] ?? o.type_structure;
  return `${TYPES_PRIVES.some(([v]) => v === o.type_structure) ? 'Privé' : 'Public'} · ${type}`;
}

/**
 * Statut (boutons radio), puis la liste qui lui correspond. La liste de l'autre statut est
 * masquée et désactivée : FormData l'ignore, un seul typeStructure part au serveur.
 */
function choixStatut() {
  const rattachement = liste('Collectivité de rattachement', 'typeStructure', TYPES_PUBLICS);
  const forme = liste('Forme juridique', 'typeStructure', TYPES_PRIVES);
  const montrer = (statut) => {
    for (const [zone, actif] of [[rattachement, statut === 'public'], [forme, statut === 'prive']]) {
      zone.hidden = !actif;
      zone.querySelector('select').disabled = !actif;
    }
  };
  montrer(null);
  const radio = (valeur, texte) =>
    el('label', { class: 'choix' }, el('input', { type: 'radio', name: 'statut', value: valeur, required: true, onchange: () => montrer(valeur) }), texte);
  const bloc = el('div', { class: 'groupe-statut' },
    el('fieldset', {}, el('legend', {}, 'Statut'), radio('public', 'Public'), radio('prive', 'Privé')),
    rattachement, forme);
  bloc.montrer = montrer;
  return bloc;
}

