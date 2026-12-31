// Noms français des colonnes et des valeurs, et conversions entre PostgreSQL et les champs HTML.

import { ECRANS } from './ecrans.js';

// --- Libellés -------------------------------------------------------------------------

const MOTS = {
  libelle: 'libellé', debut: 'début', telephone: 'téléphone', eleve: 'élève', numero: 'numéro', annee: 'année',
  periode: 'période', entree: 'entrée', reponse: 'réponse', accordee: 'accordée', echeances: 'échéances',
  echeance: 'échéance', departement: 'département', element: 'élément', unite: 'unité', preinscription: 'préinscription',
  voeu: 'vœu', seance: 'séance', reussite: 'réussite', echec: 'échec', premiere: 'première', amenages: 'aménagés',
  etablissement: 'établissement', prenom: 'prénom', civilite: 'civilité', regie: 'régie', ferme: 'fermé',
  credits: 'crédits', etat: 'état', capacite: 'capacité', diplomant: 'diplômant', ine: 'INE', ects: 'ECTS', qf: 'QF',
  insee: 'INSEE', siret: 'SIRET', m2: 'm²', nb: 'nombre d’', parente: 'parenté', role: 'rôle', reservable: 'réservable',
  validee: 'validée', refusee: 'refusée', recue: 'reçue', annulee: 'annulée', realisee: 'réalisée', reportee: 'reportée',
  prevue: 'prévue', deposee: 'déposée', acceptee: 'acceptée', accepte: 'accepté', refuse: 'refusé', cloturee: 'clôturée',
  preparation: 'préparation', reinscrit: 'réinscrit', demission: 'démission', annule: 'annulé', desistement: 'désistement',
  etude: 'étude', secretariat: 'secrétariat', evaluation: 'évaluation', evenement: 'événement', reunion: 'réunion',
  salarie: 'salarié', benevole: 'bénévole', archive: 'archivé', regime: 'régime', vae: 'VAE', email: 'e-mail',
  intercommunalite: 'intercommunalité', societe: 'société', modele: 'modèle', quantite: 'quantité', duree: 'durée',
  statistique: 'statistique', etudiant: 'étudiant', cle: 'clé', fusionne: 'fusionné', fonction: 'fonction',
  materiel: 'matériel', periodicite: 'périodicité', cout: 'coût', restituee: 'restituée', depart: 'départ', serie: 'série',
  categorie: 'catégorie', reforme: 'réformé', a: 'à', reparer: 'réparer', video: 'vidéo', methode: 'méthode',
  interprete: 'interprète', editeur: 'éditeur', edition: 'édition', resume: 'résumé', relances: 'relances',
};

const LIBELLES_COLONNES = {
  hors_territoire: 'Hors communauté de communes', jour_semaine: 'Jour', nb_echeances: 'Nombre d’échéances', type_cours: 'Type de cours', role: 'Rôle dans le foyer',
  lien_parente: 'Lien de parenté', dominante_classe_id: 'Discipline dominante', etablissement_scolaire_id: 'Établissement scolaire fréquenté',
  responsable_id: 'Responsable (enseignant)', classe_id: 'Discipline', heure_passage: 'Heure de passage',
  cycle_suivant_reussite_id: 'Cycle suivant (réussite)', cycle_suivant_echec_id: 'Cycle suivant (échec)',
  fusionne_vers_id: 'Fusionné vers', surface_m2: 'Surface (m²)', duree_cours_minutes: 'Durée du cours (minutes)',
  duree_minutes: 'Durée (minutes)', fuseau_horaire: 'Fuseau horaire', type_structure: 'Type de structure',
  multisite: 'Plusieurs sites', profil_id: 'Profil', date_depot: 'Date de dépôt', debut: 'Début', fin: 'Fin',
  adresse_ligne1: 'Adresse ligne 1', adresse_ligne2: 'Adresse ligne 2',
  materiel_id: 'Matériel', salle_id: 'Salle', categorie_id: 'Catégorie', code_barres: 'Code-barres',
  numero_inventaire: 'N° d’inventaire', numero_serie: 'N° de série', valeur_achat: 'Valeur d’achat (€)',
  cout: 'Coût (€)', caution: 'Caution (€)', caution_restituee: 'Caution restituée',
  empruntable: 'Empruntable (prêt)', louable: 'Louable (location)', date_fin_prevue: 'Fin prévue',
  date_retour_prevue: 'Retour prévu', date_retour: 'Rendu le', date_emprunt: 'Emprunté le',
  periodicite_mois: 'Périodicité (mois)', date_prevue: 'Date prévue', realisee: 'Réalisé',
  maintenance_id: 'Entretien lié', prestataire_id: 'Prestataire', date_intervention: 'Date d’intervention', date_realisation: 'Réalisée le',
  notice_media_id: 'Notice', exemplaire_id: 'Exemplaire', artiste_id: 'Artiste', isbn_ismn: 'ISBN / ISMN',
  annee_edition: 'Année d’édition', etat_depart: 'État au départ', etat_retour: 'État au retour',
};

const VALEURS_COLONNES = {
  civilite: { M: 'M.', Mme: 'Mme', Mx: 'Mx' },
  sexe: { F: 'Féminin', M: 'Masculin', X: 'Autre' },
  type_structure: {
    commune: 'Public · communal', intercommunalite: 'Public · intercommunal',
    communaute_agglomeration: 'Public · communauté d’agglomération', metropole: 'Public · métropole',
    etablissement_public: 'Public · établissement public autonome',
    association: 'Privé · association', societe: 'Privé · société', autre: 'Privé · autre',
  },
  statut: { public: 'Public', prive: 'Privé' },
  role: {
    responsable_1: 'Responsable 1', responsable_2: 'Responsable 2', enfant: 'Enfant', autre: 'Autre',
    compositeur: 'Compositeur', auteur: 'Auteur', arrangeur: 'Arrangeur', interprete: 'Interprète', editeur_scientifique: 'Éditeur scientifique',
  },
  etat: {
    neuf: 'Neuf', bon: 'Bon état', usage: 'Usagé', a_reparer: 'À réparer', hors_service: 'Hors service', reforme: 'Réformé',
    disponible: 'Bon état', abime: 'Abîmé', perdu: 'Perdu', retire: 'Retiré',
  },
  type: { pret: 'Prêt', location: 'Location' },
  discipline: { musique: 'Musique', danse: 'Danse', theatre: 'Théâtre', autre: 'Autre discipline' },
};

export const JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

function enFrancais(identifiant) {
  const texte = identifiant.split('_').filter(Boolean).map((m) => MOTS[m] ?? m).join(' ').replace('d’ ', 'd’');
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}

/** Nom d'un champ : propre à l'écran (`libelles`), sinon commun, sinon tiré du nom de colonne. */
export const libelleColonne = (nom, entite) => ECRANS[entite]?.libelles?.[nom] ?? LIBELLES_COLONNES[nom] ?? enFrancais(nom.replace(/_id$/, ''));
export const libelleValeur = (colonne, valeur) => VALEURS_COLONNES[colonne]?.[valeur] ?? enFrancais(valeur);

// --- Conversions entre le texte PostgreSQL et les champs HTML ----------------------------

const deux = (n) => String(n).padStart(2, '0');

/** '2026-10-05 15:00:00+02' (texte PostgreSQL) → Date. */
export function dateDepuisPg(texte) {
  const d = new Date(texte.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isNaN(d.getTime()) ? null : d;
}

export const estHorodatage = (c) => c.type.startsWith('timestamp');
export const estHeure = (c) => c.type.startsWith('time ') || c.type === 'time';

/** Valeur par défaut d'une liste, tirée de PostgreSQL : "'bon'::text" → bon, true → true ; null si elle est calculée. */
export function choixParDefaut(defaut) {
  if (defaut === 'true' || defaut === 'false') return defaut;
  const texte = /^'((?:[^']|'')*)'::[\w ]+$/.exec(defaut ?? '');
  return texte ? texte[1].replaceAll("''", "'") : null;
}

/** Valeur affichée dans un champ de formulaire. */
export function versChamp(c, valeur) {
  if (valeur === null || valeur === undefined) return '';
  if (estHorodatage(c)) {
    const d = dateDepuisPg(valeur);
    return d ? `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}T${deux(d.getHours())}:${deux(d.getMinutes())}` : valeur;
  }
  if (estHeure(c)) return valeur.slice(0, 5);
  return valeur;
}

/** Valeur saisie → texte envoyé à l'API (null = vide). L'heure locale du navigateur est convertie en UTC. */
export function depuisChamp(c, saisie) {
  const texte = c.type.startsWith('json') || c.categorie === 'A' ? saisie : saisie.trim();
  if (texte.trim() === '') return null;
  if (estHorodatage(c)) {
    const d = new Date(texte);
    return Number.isNaN(d.getTime()) ? texte : d.toISOString();
  }
  return texte;
}

/** Valeur lisible dans une liste. */
export function affichage(c, ligne, entite) {
  const v = ligne[c.nom];
  if (v === null || v === undefined) return ECRANS[entite]?.vides?.[c.nom] ?? '—';
  // « Claviers [categorie_materiel] » : le nom de la liste n'apprend rien dans un tableau.
  if (c.reference === 'socle.liste_valeur') return ligne[`${c.nom}__libelle`]?.replace(/ \[[^\]]*\]$/, '') ?? '(fiche non visible)';
  if (c.reference || c.referenceMultiple) return ligne[`${c.nom}__libelle`] ?? '(fiche non visible)';
  if (c.valeursPermises) return libelleValeur(c.nom, v);
  if (c.nom === 'jour_semaine') return JOURS[Number(v) - 1] ?? v;
  if (c.categorie === 'B') return v === 'true' ? 'oui' : 'non';
  if (c.type === 'date') return v.split('-').reverse().join('/');
  if (estHorodatage(c)) return dateDepuisPg(v)?.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) ?? v;
  if (estHeure(c)) return v.slice(0, 5);
  return v.length > 80 ? `${v.slice(0, 80)}…` : v;
}

