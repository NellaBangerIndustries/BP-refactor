// Organisation des écrans de fiches : sections, onglets, colonnes des listes, sous-listes liées.

import { api, el } from '../commun.js';
import { INFOS_SITUATION } from '../infos.js';

// --- Organisation des écrans ------------------------------------------------------

/** Sections du menu et leurs onglets (entités de premier niveau). */
export const SECTIONS_FICHES = {
  etablissement: [
    'socle.organisation', 'socle.site', 'socle.annee_scolaire',
    'finance.commune', 'finance.zone_tarif', 'socle.liste_valeur',
  ],
  personnes: [
    'personnes.foyer', 'personnes.eleve', 'personnes.enseignant',
    'personnes.personnel', 'personnes.organisation_externe', 'fiches-abandonnees',
  ],
  inscriptions: ['pedagogie.inscription', 'nouvelle-inscription', 'reinscriptions', 'personnes.piece_requise'],
  classes: ['pedagogie.classe', 'pedagogie.departement', 'pedagogie.cycle'],
  cours: ['pedagogie.cours', 'pedagogie.seance', 'pedagogie.cursus'],
  salles: ['ressources.salle'],
  materiel: ['ressources.materiel', 'rappels-materiel', 'ressources.pret', 'ressources.maintenance', 'ressources.prestation'],
  mediatheque: ['ressources.notice_media', 'ressources.exemplaire', 'ressources.emprunt_media', 'ressources.artiste'],
};

/** Date du jour (fuseau du navigateur) au format de la base. */
function aujourdhui() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const badge = (texte, classe, info) => el('span', { class: `badge ${classe}`, 'data-info': info }, texte);

/** Pas encore commencé (un emprunt de la médiathèque commence toujours le jour même). */
const aVenir = (l) => Boolean(l.date_debut) && l.date_debut > aujourdhui();

/** Rang d'une situation pour le tri : en retard, en cours, à venir, puis rendu. */
function rangSituation(champFinPrevue) {
  return (l) => (l.date_retour ? 3 : l[champFinPrevue] && l[champFinPrevue] < aujourdhui() ? 0 : aVenir(l) ? 2 : 1);
}

/** Situation d'un prêt ou d'un emprunt : rendu, en retard, à venir ou en cours. */
function situation(champFinPrevue) {
  return (l) => [
    () => badge('En retard', 'inactif', INFOS_SITUATION.retard),
    () => badge('En cours', '', INFOS_SITUATION.enCours),
    () => badge('À venir', 'neutre', INFOS_SITUATION.aVenir),
    () => badge('Rendu', 'neutre', INFOS_SITUATION.rendu),
  ][rangSituation(champFinPrevue)(l)]();
}

/** Même lecture pour une intervention : en retard, en cours (aujourd'hui), à venir, réalisée. */
const rangIntervention = (l) => (l.date_realisation ? 3 : l.date_intervention < aujourdhui() ? 0 : l.date_intervention > aujourdhui() ? 2 : 1);
const situationIntervention = (l) => [
  () => badge('En retard', 'inactif', INFOS_SITUATION.interventionRetard),
  () => badge('En cours', '', INFOS_SITUATION.interventionEnCours),
  () => badge('À venir', 'neutre', INFOS_SITUATION.interventionAVenir),
  () => el('span', { class: 'disponibilite' }, badge('Réalisée', '', INFOS_SITUATION.interventionRealisee), el('small', { class: 'aide' }, `le ${dateFr(l.date_realisation)}`)),
][rangIntervention(l)]();

const SORTIS = ['Emprunté', 'Prêté', 'Loué', 'En intervention'];
/** Disponibilité d'une notice, d'un exemplaire ou d'un matériel, calculée par l'API (`apercu` dans catalogue.ts) : « Emprunté, retour prévu le… ». */
const DISPONIBILITE = {
  titre: 'Disponibilité', info: INFOS_SITUATION.disponibilite,
  rendu: (l) => {
    const [etat, ...precision] = (l.__apercu ?? '—').split(', ');
    const classe = etat === 'Disponible' ? 'badge' : SORTIS.includes(etat) ? 'badge inactif' : 'badge neutre';
    return el('span', { class: 'disponibilite' }, el('span', { class: classe }, etat), precision.length ? el('small', { class: 'aide' }, precision.join(', ')) : '');
  },
  tri: 'disponibilite', valeurTri: (l) => l.__apercu,
};

const dateFr = (d) => d.split('-').reverse().join('/');
/** Fenêtre montrée avant d'enregistrer un retour : emprunt de la médiathèque, prêt ou location de matériel ou de salle. */
const confirmerRetour = (l, date) => {
  const objet = l.exemplaire_id__libelle ?? l.materiel_id__libelle ?? l.salle_id__libelle;
  const sorti = `${l.type === 'location' ? 'loué' : 'emprunté'}${l.salle_id ? 'e' : ''}`;
  return {
    texte: `Confirmer le retour${objet ? ` de « ${objet} »` : ''}, ${sorti} par ${l.emprunteur_id__libelle ?? 'cette personne'} ? Date de retour : ${dateFr(date)}.`,
    action: 'Confirmer le retour',
  };
};
/** Retour saisi dans la fiche : même confirmation que le bouton. */
const avertirRetour = (v, ligne) => (ligne && !ligne.date_retour && v.date_retour ? confirmerRetour(ligne, v.date_retour) : null);

/** Action en un clic : enregistrer le retour d'un prêt ou d'un emprunt (aujourd'hui). */
const RETOUR = { libelle: 'Enregistrer le retour', info: 'Note le retour à la date d’aujourd’hui.', si: (l) => !l.date_retour && !aVenir(l), valeurs: () => ({ date_retour: aujourdhui() }), confirmation: (l) => confirmerRetour(l, aujourdhui()), annonce: 'Retour enregistré.' };

/** Fenêtre montrée avant de noter une intervention comme faite. */
const confirmerIntervention = (l, date) => {
  const objet = l.materiel_id__libelle ?? l.salle_id__libelle;
  return {
    texte: `Confirmer que l’intervention « ${l.description} »${objet ? `, sur « ${objet} »,` : ''} est réalisée ? Date : ${dateFr(date)}.`,
    action: 'Marquer réalisée',
  };
};

/**
 * Par entité : titre de l'onglet, nom d'une fiche, colonnes de la liste, sous-listes
 * (`par` = colonne de l'enfant qui pointe vers la fiche ouverte ; `unique` = au plus une ;
 * `detacher` = « Retirer » enlève seulement le lien, sans supprimer la fiche (texte montré à la confirmation) ;
 * `ajout` = formulaire d'ajout particulier (AJOUTS, dans listes.js) ;
 * `cacher` = champs sans objet dans ce contexte). Facultatif :
 *  - libelles / aides : nom et texte d'aide d'un champ ;
 *  - unParmi : groupes de champs dont exactement un doit être rempli (la base l'impose aussi) ;
 *  - calculees : colonnes de liste calculées ({ titre, rendu }) ;
 *  - actions : actions en un clic ({ libelle, info, si(ligne), valeurs(), annonce : texte ou fonction(ligne) }) ;
 *  - automatiques : champs que la base remplit s'ils sont laissés vides à la création.
 *  - apercu : titre de la colonne d'aperçu, juste après le nom (texte donné par `apercu` dans catalogue.ts) ;
 *  - sansListe : fiche sans onglet ni liste ;
 *  - permissions : droits nécessaires en plus, pour un onglet qui n'est pas une liste ;
 *  - creation : onglet qui remplace le bouton « Nouvelle fiche », pour qui peut l'ouvrir ;
 *  - replie : sous-listes en menus déroulants, fermés au départ, avec leur nombre de fiches ;
 *  - groupes : champs moins courants du formulaire, rangés dans un menu déroulant, { titre, champs } ;
 *  - dans enfants : prochaines (date : les prochaines d'abord) ;
 *  - discrets : champs montrés dans la liste de l'onglet et sur la fiche, mais pas dans les sous-listes des autres fiches ;
 *  - vides : ce que signifie un champ laissé vide, à la place de « aucun » (ex. « Tous les sites ») ;
 *  - confirmation (dans actions) : fonction(ligne) → { texte, action }, fenêtre montrée avant l'action ;
 *  - avertir : reçoit les valeurs à enregistrer et la fiche modifiée, renvoie un avertissement à confirmer, { texte, action } ou null.
 *  - codeDepuis : champ dont le code d'une nouvelle fiche est déduit pendant la saisie (codes.js) ; il est placé avant le code ;
 *  - choixInitial : valeur déjà choisie dans une nouvelle fiche, à la place de celle de la base.
 */
export const ECRANS = {
  'socle.organisation': {
    titre: 'Informations', fiche: 'établissement', unique: true,
    libelles: { alsace_moselle: 'Alsace-Moselle', academie: 'Académie' },
    // statut (public / privé) est déduit du type de structure, qui l'affiche déjà.
    cacher: ['statut'],
    aides: {
      academie: 'Ses vacances scolaires sont retirées des périodes d’activité de chaque nouvelle année (calendrier de l’Éducation nationale).',
      type_structure: 'Collectivité de rattachement si l’établissement est public, forme juridique s’il est privé. Le statut en découle.',
      alsace_moselle: 'Bas-Rhin, Haut-Rhin ou Moselle : Vendredi saint et 26 décembre fériés en plus, ajoutés aux jours fermés des années scolaires.',
    },
  },
  'socle.site': {
    titre: 'Sites', fiche: 'site', liste: ['nom', 'ville', 'telephone', 'actif'],
    // Saisis jour par jour (horaires.js).
    horaires: ['horaires_accueil', 'horaires_frequentation'],
    libelles: { horaires_accueil: 'Horaires d’accueil', horaires_frequentation: 'Horaires de fréquentation' },
    aides: {
      horaires_accueil: 'Quand l’accueil reçoit le public.',
      horaires_frequentation: 'Quand les élèves peuvent être présents sur le site.',
    },
    enfants: [{ entite: 'ressources.salle', par: 'site_id', titre: 'Salles' }],
  },
  'socle.annee_scolaire': {
    titre: 'Années scolaires', fiche: 'année scolaire', liste: ['libelle', 'date_debut', 'date_fin', 'etat'],
    enfants: [
      { entite: 'socle.periode_activite', par: 'annee_scolaire_id', titre: 'Périodes d’activité' },
      { entite: 'socle.jour_ferme', par: 'annee_scolaire_id', titre: 'Jours fermés' },
    ],
  },
  'socle.periode_activite': {
    titre: 'Périodes', fiche: 'période', liste: ['libelle', 'date_debut', 'date_fin', 'site_ids'],
    libelles: { site_ids: 'Sites' }, vides: { site_ids: 'Tous les sites' },
  },
  'socle.jour_ferme': {
    titre: 'Jours fermés', fiche: 'jour fermé', liste: ['date_fermeture', 'libelle', 'site_id'],
    vides: { site_id: 'Tous les sites' },
    aides: { libelle: 'Les jours fériés de l’année sont ajoutés d’office à sa création ; vous pouvez les renommer ou les retirer.' },
  },
  'ressources.salle': {
    titre: 'Salles', fiche: 'salle', liste: ['nom', 'site_id', 'surface_m2', 'capacite', 'reservable', 'louable', 'actif'],
    libelles: {
      capacite: 'Capacité d’accueil (personnes)', nombre_sorties: 'Nombre de sorties', accessible_pmr: 'Accessible aux personnes à mobilité réduite',
      espace_attente_securise: 'Espace d’attente sécurisé', nombre_extincteurs: 'Nombre d’extincteurs',
      date_controle_securite: 'Dernière vérification de sécurité', consignes_securite: 'Consignes de sécurité',
    },
    replie: true,
    groupes: [{ titre: 'Sécurité et accessibilité', champs: ['nombre_sorties', 'accessible_pmr', 'espace_attente_securise', 'nombre_extincteurs', 'date_controle_securite', 'consignes_securite'] }],
    vides: { accessible_pmr: 'Non renseigné', espace_attente_securise: 'Non renseigné' },
    aides: {
      capacite: 'Nombre maximal de personnes présentes en même temps dans la salle.',
      nombre_sorties: 'Sorties utilisables pour évacuer la salle.',
      espace_attente_securise: 'Zone à l’abri des fumées et des flammes, où une personne qui ne peut pas évacuer seule attend les secours.',
      date_controle_securite: 'Extincteurs, éclairage de secours, issues… Le registre de sécurité de l’établissement reste la référence.',
      consignes_securite: 'Ex. chemin d’évacuation, point de rassemblement, emplacement de l’alarme.',
      reservable: 'Peut être prêtée (réunion, répétition) et réservée pour des séances.',
      louable: 'Peut être louée à un tiers.',
    },
    enfants: [
      { entite: 'ressources.materiel', par: 'salle_id', titre: 'Matériel de la salle', ajout: 'materiel-salle', detacher: 'Il reste dans la section Matériel, sans salle.' },
      { entite: 'pedagogie.seance', par: 'salle_id', titre: 'Planning : séances dans cette salle', prochaines: 'debut' },
      { entite: 'pedagogie.cours', par: 'salle_id', titre: 'Cours réguliers dans cette salle' },
      { entite: 'ressources.pret', par: 'salle_id', titre: 'Prêts et locations', cacher: ['materiel_id'] },
      { entite: 'ressources.maintenance', par: 'salle_id', titre: 'Entretiens', cacher: ['materiel_id'] },
      { entite: 'ressources.prestation', par: 'salle_id', titre: 'Interventions', cacher: ['materiel_id'] },
    ],
  },
  'finance.commune': { titre: 'Communes', fiche: 'commune', liste: ['nom', 'code_postal', 'code_insee', 'zone_tarif_id'] },
  'finance.zone_tarif': {
    titre: 'Zones tarifaires', fiche: 'zone tarifaire', liste: ['code', 'libelle', 'hors_territoire'],
    enfants: [{ entite: 'finance.commune', par: 'zone_tarif_id', titre: 'Communes de la zone' }],
  },
  'socle.liste_valeur': { titre: 'Listes de valeurs', fiche: 'valeur', liste: ['type_liste', 'code', 'libelle', 'ordre', 'actif'] },
  'personnes.piece_requise': { titre: 'Pièces requises', fiche: 'pièce requise', liste: ['libelle', 'cible', 'annee_scolaire_id', 'obligatoire', 'actif'] },

  // Pas d'onglet : on y arrive depuis une famille, un élève, un enseignant… ou la recherche de l'accueil.
  'personnes.personne': {
    titre: 'Personnes', fiche: 'personne', sansListe: true,
    // Vaut surtout à la création : évite de saisir deux fois la même personne.
    avertir: async (v) => {
      if (!v.nom || !v.prenom) return null;
      const nom = `${v.nom} ${v.prenom}`.trim();
      const connues = await api('GET', `/recherche?q=${encodeURIComponent(nom.slice(0, 100))}`).catch(() => []);
      const meme = connues.find((p) => p.type !== 'foyer' && p.nom.localeCompare(nom, 'fr', { sensitivity: 'base' }) === 0);
      return meme ? `${meme.nom}${meme.detail ? ` (${meme.detail})` : ''} existe déjà.` : null;
    }, liste: ['nom', 'prenom', 'date_naissance', 'email', 'telephone_mobile', 'ville'],
    enfants: [
      { entite: 'personnes.membre_foyer', par: 'personne_id', titre: 'Foyers' },
      { entite: 'personnes.eleve', par: 'personne_id', titre: 'Profil élève', unique: true },
      { entite: 'personnes.enseignant', par: 'personne_id', titre: 'Profil enseignant', unique: true },
      { entite: 'personnes.personnel', par: 'personne_id', titre: 'Profil personnel', unique: true },
      { entite: 'personnes.autorisation_annuelle', par: 'personne_id', titre: 'Autorisations annuelles' },
      { entite: 'personnes.piece_fournie', par: 'personne_id', titre: 'Pièces fournies' },
      { entite: 'personnes.contact', par: 'personne_id', titre: 'Contact chez un partenaire' },
      { entite: 'ressources.pret', par: 'emprunteur_id', titre: 'Prêts et locations de matériel ou de salle' },
      { entite: 'ressources.emprunt_media', par: 'emprunteur_id', titre: 'Emprunts à la médiathèque' },
    ],
  },
  'personnes.foyer': {
    titre: 'Foyers', fiche: 'foyer', liste: ['libelle', 'code_postal', 'ville'], apercu: 'Membres',
    enfants: [
      { entite: 'personnes.membre_foyer', par: 'foyer_id', titre: 'Membres' },
      { entite: 'personnes.foyer_annee', par: 'foyer_id', titre: 'Données annuelles (quotient familial, échéances)' },
      { entite: 'personnes.piece_fournie', par: 'foyer_id', titre: 'Pièces fournies' },
      { entite: 'pedagogie.inscription', par: 'foyer_id', titre: 'Inscriptions payées par ce foyer' },
    ],
  },
  'personnes.membre_foyer': { titre: 'Membres de foyer', fiche: 'membre', liste: ['personne_id', 'foyer_id', 'role', 'lien_parente', 'payeur', 'destinataire_courrier'] },
  'personnes.foyer_annee': { titre: 'Données annuelles', fiche: 'année du foyer', liste: ['annee_scolaire_id', 'quotient_familial', 'tranche_qf_id', 'zone_tarif_id', 'nb_echeances'] },
  'personnes.eleve': {
    titre: 'Élèves', fiche: 'élève', apercu: 'Famille', creation: 'nouvelle-inscription', liste: ['personne_id', 'numero_eleve', 'statut', 'site_id', 'departement_id', 'dominante_classe_id'],
    automatiques: ['numero_eleve'],
    discrets: ['numero_eleve'],
    aides: {
      departement_id: 'Le département auquel l’élève est rattaché : Cordes, Vents, Danse…',
      numero_eleve: 'À la création, laissez vide : attribué automatiquement, année scolaire d’inscription puis rang (2600001, 2600002… pour 2026-2027).',
    },
    enfants: [
      { entite: 'pedagogie.inscription', par: 'eleve_id', titre: 'Inscriptions' },
    ],
  },
  'personnes.enseignant': {
    titre: 'Enseignants', fiche: 'enseignant', liste: ['personne_id', 'type', 'statut', 'date_entree', 'date_sortie'],
    enfants: [
      { entite: 'pedagogie.enseignant_discipline', par: 'enseignant_id', titre: 'Disciplines enseignées' },
      { entite: 'pedagogie.cours', par: 'enseignant_id', titre: 'Cours' },
      { entite: 'pedagogie.departement', par: 'responsable_id', titre: 'Départements coordonnés' },
    ],
  },
  'personnes.personnel': { titre: 'Personnel', fiche: 'membre du personnel', liste: ['personne_id', 'fonction', 'site_id', 'date_entree', 'date_sortie'] },
  'personnes.organisation_externe': {
    titre: 'Partenaires', fiche: 'partenaire', liste: ['nom', 'type', 'ville', 'telephone', 'email'],
    enfants: [{ entite: 'personnes.contact', par: 'organisation_externe_id', titre: 'Contacts' }],
  },
  'personnes.contact': { titre: 'Contacts', fiche: 'contact', liste: ['nom', 'prenom', 'fonction', 'email', 'telephone', 'organisation_externe_id'] },
  'personnes.autorisation_annuelle': { titre: 'Autorisations', fiche: 'autorisation', liste: ['annee_scolaire_id', 'type', 'accordee', 'date_reponse', 'commentaire'] },
  'personnes.piece_fournie': {
    titre: 'Pièces fournies', fiche: 'pièce fournie', liste: ['piece_requise_id', 'statut', 'motif_refus', 'date_expiration'],
    cacher: ['valide_par', 'valide_le'],
  },

  'pedagogie.cours': {
    titre: 'Cours', fiche: 'cours',
    liste: ['libelle', 'classe_id', 'annee_scolaire_id', 'jour_semaine', 'heure_debut', 'heure_fin', 'enseignant_id', 'salle_id'],
    enfants: [
      { entite: 'pedagogie.inscription_cours', par: 'cours_id', titre: 'Élèves inscrits' },
      { entite: 'pedagogie.seance', par: 'cours_id', titre: 'Séances' },
    ],
  },
  'pedagogie.seance': { titre: 'Séances', fiche: 'séance', liste: ['debut', 'fin', 'type', 'libelle', 'cours_id', 'salle_id', 'statut'], cacher: ['appel_le', 'appel_par'] },
  'pedagogie.inscription': {
    titre: 'Inscriptions', fiche: 'inscription', creation: 'nouvelle-inscription', liste: ['eleve_id', 'annee_scolaire_id', 'statut', 'dossier_complet', 'foyer_id', 'cursus_id', 'date_inscription'],
    aides: { dossier_complet: 'Oui : l’inscription est complétée, l’élève peut être réinscrit pour l’année suivante.' },
    enfants: [{ entite: 'pedagogie.inscription_cours', par: 'inscription_id', titre: 'Cours suivis' }],
  },
  'pedagogie.inscription_cours': {
    titre: 'Inscriptions aux cours', fiche: 'inscription au cours',
    // Cours complet : on prévient, la personne décide.
    avertir: async (v) => (v.cours_id && !v.date_sortie ? (await api('GET', `/cours/${v.cours_id}/places`)).avertissement : null),
    liste: ['inscription_id', 'cours_id', 'cycle_id', 'heure_passage', 'date_entree', 'date_sortie'],
  },
  // Écrans particuliers (ONGLETS, dans listes.js) : `selon` = entité dont ils suivent les droits de lecture.
  'nouvelle-inscription': { titre: 'Nouvelle inscription', selon: 'pedagogie.inscription', permissions: ['inscriptions.gerer', 'personnes.modifier'] },
  'fiches-abandonnees': { titre: 'Fiches abandonnées', selon: 'personnes.personne' },
  reinscriptions: { titre: 'Réinscriptions', selon: 'pedagogie.inscription' },
  'rappels-materiel': { titre: 'Rappels', selon: 'ressources.pret' },
  'pedagogie.classe': {
    titre: 'Classes', fiche: 'classe', liste: ['code', 'libelle', 'departement_id', 'type_cours'],
    // Élément constitutif (enseignement supérieur) et code statistique restent en base, sans être saisis ici.
    cacher: ['actif', 'element_constitutif_id', 'code_statistique'],
    codeDepuis: 'libelle',
    aides: { libelle: 'La discipline enseignée : Violon, Formation musicale, Danse classique…' },
    enfants: [
      { entite: 'pedagogie.cours', par: 'classe_id', titre: 'Cours de cette classe (créneaux par année)' },
      { entite: 'pedagogie.enseignant_discipline', par: 'classe_id', titre: 'Enseignants habilités' },
      { entite: 'personnes.eleve', par: 'dominante_classe_id', titre: 'Élèves dont c’est la dominante' },
    ],
  },
  'pedagogie.departement': {
    titre: 'Départements', fiche: 'département', liste: ['code', 'libelle', 'discipline', 'responsable_id'],
    codeDepuis: 'libelle',
    aides: { discipline: 'Musique, danse, théâtre… Sert à répartir les élèves dans Administration › Statistiques.' },
    enfants: [{ entite: 'pedagogie.classe', par: 'departement_id', titre: 'Classes du département' }],
  },
  'pedagogie.cycle': { titre: 'Cycles', fiche: 'cycle', liste: ['code', 'libelle', 'ordre', 'mode_passage', 'duree_cours_minutes'], cacher: ['actif'], codeDepuis: 'libelle' },
  'pedagogie.cursus': {
    titre: 'Cursus', fiche: 'cursus', liste: ['code', 'libelle', 'diplomant', 'actif'],
    codeDepuis: 'libelle',
    enfants: [{ entite: 'pedagogie.niveau', par: 'cursus_id', titre: 'Niveaux (semestres)' }],
  },
  'pedagogie.niveau': {
    titre: 'Niveaux', fiche: 'niveau', liste: ['code', 'libelle', 'ordre'],
    enfants: [{ entite: 'pedagogie.unite_enseignement', par: 'niveau_id', titre: 'Unités d’enseignement' }],
  },
  'pedagogie.unite_enseignement': {
    titre: 'Unités d’enseignement', fiche: 'UE', liste: ['code', 'libelle', 'credits_ects'],
    enfants: [{ entite: 'pedagogie.element_constitutif', par: 'unite_enseignement_id', titre: 'Éléments constitutifs' }],
  },
  'pedagogie.element_constitutif': { titre: 'Éléments constitutifs', fiche: 'EC', liste: ['code', 'libelle', 'credits_ects', 'coefficient'] },
  'pedagogie.enseignant_discipline': { titre: 'Disciplines enseignées', fiche: 'habilitation', liste: ['enseignant_id', 'classe_id'] },

  'ressources.materiel': {
    titre: 'Inventaire', fiche: 'matériel', liste: ['libelle', 'quantite', 'numero_inventaire', 'categorie_id', 'etat', 'salle_id'],
    calculees: [{ ...DISPONIBILITE, info: INFOS_SITUATION.disponibiliteMateriel }],
    aides: {
      categorie_id: 'Liste « categorie_materiel » : ses valeurs se créent dans Mon établissement › Listes de valeurs.',
      quantite: 'Pour des objets identiques, ex. 20 chaises. Laissez 1 pour un matériel qui se prête ou se loue.',
      empruntable: 'Oui : peut être prêté (à un élève, un professeur…).',
      louable: 'Oui : peut être loué (location payante).',
      etat: 'À réparer, hors service ou réformé : le matériel ne peut plus sortir.',
      salle_id: 'Emplacement habituel.',
    },
    enfants: [
      { entite: 'ressources.pret', par: 'materiel_id', titre: 'Prêts et locations', cacher: ['salle_id'] },
      { entite: 'ressources.maintenance', par: 'materiel_id', titre: 'Entretiens prévus', cacher: ['salle_id'] },
      { entite: 'ressources.prestation', par: 'materiel_id', titre: 'Interventions et réparations', cacher: ['salle_id'] },
    ],
  },
  'ressources.pret': {
    titre: 'Prêts et locations', fiche: 'prêt',
    liste: ['materiel_id', 'salle_id', 'emprunteur_id', 'type', 'date_debut', 'date_fin_prevue', 'date_retour'],
    libelles: { type: 'Prêt ou location', emprunteur_id: 'Emprunteur' },
    aides: {
      materiel_id: 'Un matériel OU une salle, pas les deux.',
      type: 'Une location demande un matériel « louable » ; un prêt, « empruntable ».',
      date_retour: 'À remplir au retour : la situation passe à « Rendu ».',
    },
    cacher: ['facture_id'],
    unParmi: [['materiel_id', 'salle_id']],
    avertir: avertirRetour,
    calculees: [{ titre: 'Situation', info: INFOS_SITUATION.colonne, rendu: situation('date_fin_prevue'), tri: 'situation', valeurTri: rangSituation('date_fin_prevue') }],
    actions: [RETOUR],
  },
  'ressources.maintenance': {
    titre: 'Entretiens', fiche: 'entretien', liste: ['libelle', 'materiel_id', 'salle_id', 'date_prevue', 'periodicite_mois', 'realisee'],
    aides: { periodicite_mois: 'Pour un entretien qui revient : tous les combien de mois. Le suivant est créé quand celui-ci est marqué réalisé.' },
    unParmi: [['materiel_id', 'salle_id']],
    enfants: [{ entite: 'ressources.prestation', par: 'maintenance_id', titre: 'Interventions liées' }],
    actions: [{ libelle: 'Marquer réalisé', info: 'L’entretien est fait.', si: (l) => l.realisee !== 'true', valeurs: () => ({ realisee: 'true' }), annonce: (l) => (l.periodicite_mois ? 'Entretien marqué réalisé. Le suivant est prévu.' : 'Entretien marqué réalisé.') }],
  },
  'ressources.prestation': {
    titre: 'Interventions', fiche: 'intervention', liste: ['date_intervention', 'description', 'materiel_id', 'salle_id', 'prestataire_id', 'cout'],
    libelles: { date_intervention: 'Prévue le' },
    aides: {
      prestataire_id: 'Une entreprise ou un artisan, créé dans Personnes › Partenaires.',
      date_intervention: 'Le matériel ou la salle ne peut pas être prêté ce jour-là, puis tant que l’intervention n’est pas réalisée.',
      date_realisation: 'À remplir une fois l’intervention faite : la situation passe à « Réalisée ».',
    },
    unParmi: [['materiel_id', 'salle_id']],
    avertir: (v, ligne) => (ligne && !ligne.date_realisation && v.date_realisation ? confirmerIntervention(ligne, v.date_realisation) : null),
    calculees: [{ titre: 'Situation', info: INFOS_SITUATION.intervention, rendu: situationIntervention, tri: 'situation', valeurTri: rangIntervention }],
    actions: [{
      libelle: 'Marquer réalisée', info: 'Note l’intervention comme faite aujourd’hui.', si: (l) => !l.date_realisation, valeurs: () => ({ date_realisation: aujourdhui() }),
      confirmation: (l) => confirmerIntervention(l, aujourdhui()),
      annonce: (l) => (l.materiel_id ? 'Intervention réalisée. Pensez à mettre à jour l’état du matériel s’il a changé.' : 'Intervention réalisée.'),
    }],
  },

  'ressources.notice_media': {
    titre: 'Catalogue', fiche: 'notice', liste: ['titre', 'type', 'cote', 'editeur', 'annee_edition', 'formation'],
    calculees: [DISPONIBILITE],
    aides: { cote: 'Emplacement en rayon.', formation: 'Instrumentation : piano seul, quatuor à cordes…' },
    enfants: [
      { entite: 'ressources.exemplaire', par: 'notice_media_id', titre: 'Exemplaires' },
      { entite: 'ressources.notice_artiste', par: 'notice_media_id', titre: 'Compositeurs, auteurs, interprètes' },
    ],
  },
  'ressources.exemplaire': {
    titre: 'Exemplaires', fiche: 'exemplaire', liste: ['notice_media_id', 'code_barres', 'site_id', 'etat', 'empruntable'],
    aides: { empruntable: 'Non : consultation sur place seulement.', etat: 'Perdu ou retiré : l’exemplaire ne peut plus être emprunté. La disponibilité, elle, suit les emprunts.' },
    libelles: { etat: 'État physique' },
    calculees: [DISPONIBILITE],
    enfants: [{ entite: 'ressources.emprunt_media', par: 'exemplaire_id', titre: 'Emprunts' }],
  },
  'ressources.emprunt_media': {
    titre: 'Emprunts', fiche: 'emprunt', liste: ['exemplaire_id', 'emprunteur_id', 'date_emprunt', 'date_retour_prevue', 'date_retour', 'relances'],
    libelles: { emprunteur_id: 'Emprunteur' },
    aides: { exemplaire_id: 'Seuls les exemplaires disponibles sont proposés.' },
    avertir: avertirRetour,
    calculees: [{ titre: 'Situation', info: INFOS_SITUATION.colonne, rendu: situation('date_retour_prevue'), tri: 'situation', valeurTri: rangSituation('date_retour_prevue') }],
    actions: [RETOUR],
  },
  'ressources.artiste': {
    titre: 'Artistes', fiche: 'artiste', liste: ['nom', 'prenom', 'dates'],
    aides: { dates: 'Ex. 1685-1750.' },
    enfants: [{ entite: 'ressources.notice_artiste', par: 'artiste_id', titre: 'Œuvres au catalogue' }],
  },
  'ressources.notice_artiste': {
    titre: 'Auteurs', fiche: 'auteur', liste: ['artiste_id', 'notice_media_id', 'role'],
    libelles: { role: 'Rôle', notice_media_id: 'Notice' },
  },
};

/** Colonnes jamais saisies ici : tenues par la base, ou gérées ailleurs (paramètres, champs personnalisés, fichiers). */
export const NON_SAISIES = new Set(['id', 'organisation_id', 'created_at', 'updated_at', 'deleted_at', 'champs_perso', 'parametres']);
export const REFERENCES_NON_SAISIES = new Set(['socle.fichier']);

