// Textes des infobulles : ce que veut dire un élément, quand son nom ne suffit pas.
// Affichage : infobulles.js. Un champ qui a déjà une aide écrite (`aides` dans fiches/ecrans.js) n'en a pas besoin ici.

/** Onglets des sections (clés de ECRANS). */
export const INFOS_ONGLETS = {
  'socle.organisation': 'Nom, coordonnées et réglages de l’établissement.',
  'socle.site': 'Les lieux où l’établissement accueille ses élèves, avec leurs horaires.',
  'socle.annee_scolaire': 'Dates de l’année, périodes d’activité et jours fermés.',
  'finance.commune': 'Communes des familles, et leur zone tarifaire.',
  'finance.zone_tarif': 'Groupes de communes qui partagent le même tarif.',
  'socle.liste_valeur': 'Les choix proposés dans certains menus déroulants, comme les catégories de matériel.',
  'personnes.piece_requise': 'Les documents à demander aux familles.',
  'personnes.foyer': 'Les familles : leurs membres, qui paie et qui reçoit le courrier.',
  'personnes.eleve': 'Les élèves, leurs cours et leurs inscriptions.',
  'personnes.enseignant': 'Les professeurs, leurs disciplines et leurs cours.',
  'personnes.personnel': 'L’équipe hors enseignants : direction, secrétariat, régie…',
  'personnes.organisation_externe': 'Entreprises, écoles et associations avec qui vous travaillez.',
  'pedagogie.classe': 'Les disciplines enseignées : violon, formation musicale, danse…',
  'pedagogie.departement': 'Regroupent les disciplines : cordes, vents, danse…',
  'pedagogie.cycle': 'Les étapes de la progression d’un élève.',
  'pedagogie.cours': 'Les créneaux de l’année : jour, heure, professeur et salle.',
  'pedagogie.seance': 'Chaque rendez-vous daté : cours, réunion, événement…',
  'pedagogie.inscription': 'L’inscription de chaque élève, année par année.',
  'nouvelle-inscription': 'L’élève, sa famille, l’adresse et les cours sur un seul écran.',
  'fiches-abandonnees': 'Les fiches commencées puis laissées : sans famille, sans membre ou jamais inscrites.',
  reinscriptions: 'Reconduire les élèves de cette année pour l’année suivante.',
  'pedagogie.cursus': 'Les parcours proposés aux élèves, diplômants ou non.',
  'ressources.materiel': 'Tout le matériel de l’établissement, et la salle où il est rangé.',
  'rappels-materiel': 'Entretiens, interventions, prêts et locations proches de l’échéance, et quand en être prévenu.',
  'ressources.pret': 'Le matériel et les salles prêtés ou loués, et ce qui est en retard.',
  'ressources.maintenance': 'Les entretiens à faire, comme l’accord des pianos.',
  'ressources.prestation': 'Les réparations et interventions, prévues ou réalisées.',
  'ressources.notice_media': 'Les œuvres du catalogue : partitions, livres, enregistrements.',
  'ressources.exemplaire': 'Chaque objet en rayon. Une même œuvre peut en avoir plusieurs.',
  'ressources.emprunt_media': 'Qui a emprunté quoi, et ce qui est en retard.',
  'ressources.artiste': 'Compositeurs, auteurs et interprètes du catalogue.',
};

/** Colonnes et champs. « entité.colonne » l'emporte sur « colonne ». */
export const INFOS_COLONNES = {
  quotient_familial: 'Revenus du foyer rapportés à sa taille. Il détermine la tranche de tarif.',
  tranche_qf_id: 'Tranche de tarif qui correspond au quotient familial.',
  zone_tarif_id: 'Groupe de communes qui partagent le même tarif.',
  hors_territoire: 'Oui : ces communes sont hors de la communauté de communes, la majoration de la grille s’applique.',
  nb_echeances: 'En combien de fois le foyer paie, de 1 à 12.',
  payeur: 'Oui : cette personne paie pour le foyer.',
  destinataire_courrier: 'Oui : cette personne reçoit le courrier du foyer.',
  dominante_classe_id: 'La discipline principale de l’élève.',
  horaires_amenages: 'Oui : l’élève a un emploi du temps scolaire aménagé pour sa pratique artistique.',
  heure_passage: 'Cours individuel : l’heure à laquelle cet élève passe.',
  diplomant: 'Oui : ce cursus mène à un diplôme.',
  responsable_id: 'L’enseignant qui coordonne le département.',
  multisite: 'Oui : l’établissement a plusieurs sites.',
  code_insee: 'Code officiel de la commune, différent du code postal.',
  ine: 'Identifiant national de l’étudiant.',
  credits_ects: 'Crédits européens de l’enseignement supérieur.',
  caution: 'Somme versée au départ et rendue au retour.',
  'pedagogie.cours.capacite': 'Nombre de places. Vide : pas de limite.',
  'pedagogie.cours.marge': 'Places en plus tolérées avant de signaler que le cours est complet.',
  'pedagogie.inscription.foyer_id': 'Le foyer qui paie pour cette année.',
  'pedagogie.inscription.statut': 'Non réinscrit, démission ou annulé : l’élève n’est pas proposé à la réinscription.',
  'pedagogie.inscription_cours.date_sortie': 'Vide : l’élève suit toujours ce cours.',
  'personnes.eleve.statut': 'Un élève archivé n’est pas proposé à la réinscription.',
  'socle.annee_scolaire.etat': 'L’année « en cours » est celle proposée d’abord, et le point de départ des réinscriptions.',
};

export const infoColonne = (entite, nom) => INFOS_COLONNES[`${entite}.${nom}`] ?? INFOS_COLONNES[nom];

/** États affichés en pastille. */
export const INFOS_SITUATION = {
  rendu: 'Le retour est enregistré.',
  retard: 'La date de retour prévue est passée et rien n’est revenu.',
  enCours: 'Sorti, dans les délais.',
  aVenir: 'Réservé : le prêt ou la location n’a pas encore commencé.',
  interventionAVenir: 'Prévue, à une date qui n’est pas encore arrivée.',
  interventionEnCours: 'Prévue aujourd’hui.',
  interventionRetard: 'La date prévue est passée et l’intervention n’est pas marquée réalisée.',
  interventionRealisee: 'L’intervention est faite.',
  intervention: 'À venir, en cours (aujourd’hui), en retard (date passée, pas marquée réalisée) ou réalisée.',
  disponibiliteMateriel: 'D’après les prêts, les locations et les interventions en cours. Sur place : ni prêté, ni loué.',
  disponibilite: 'D’après les emprunts en cours. Sur place : à consulter ici, ne s’emprunte pas.',
  colonne: 'À venir : pas encore commencé. En cours : sorti, dans les délais. En retard : la date de retour prévue est passée. Rendu : le retour est enregistré.',
};
