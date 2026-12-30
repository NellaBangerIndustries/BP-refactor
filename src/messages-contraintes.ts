/**
 * Message affiché quand la base refuse une ligne à cause d'une contrainte précise
 * (unicité, vérification, exclusion). Clé : nom de la contrainte ou de l'index unique,
 * tel que PostgreSQL le donne (\d+ table, ou pg_constraint). Sans entrée ici, l'API
 * renvoie un message générique qui cite la colonne ou la règle.
 */
export const MESSAGES_CONTRAINTES: Record<string, string> = {
  // Dates dans le bon ordre
  annee_scolaire_check: 'La date de fin doit être après la date de début.',
  exercice_comptable_check: 'La date de fin doit être après la date de début.',
  seance_check: 'La fin de la séance doit être après son début.',
  pret_check1: 'La fin prévue du prêt ne peut pas précéder son début.',
  pret_check2: 'La date de retour ne peut pas précéder le début du prêt.',
  emprunt_media_check: 'La date de retour prévue ne peut pas précéder la date d’emprunt.',
  emprunt_media_check1: 'La date de retour ne peut pas précéder la date d’emprunt.',

  // Horaires des sites
  site_horaires_accueil_valides: 'Horaires d’accueil illisibles : écrivez par exemple 9h-12h, 14h-18h30 pour chaque jour ouvert.',
  site_horaires_frequentation_valides: 'Horaires de fréquentation illisibles : écrivez par exemple 9h-12h, 14h-18h30 pour chaque jour ouvert.',

  // « L'un ou l'autre »
  pret_check: 'Un prêt porte soit sur un matériel, soit sur une salle : choisissez l’un des deux, pas les deux.',
  maintenance_check: 'Un entretien concerne soit un matériel, soit une salle : choisissez l’un des deux, pas les deux.',
  prestation_check: 'Une prestation concerne soit un matériel, soit une salle : choisissez l’un des deux, pas les deux.',
  piece_fournie_check: 'Une pièce se rattache soit à une personne, soit à un foyer : choisissez l’un des deux.',
  piece_fournie_check1: 'Indiquez le motif du refus de la pièce.',
  voeu_check: 'Un vœu porte sur une discipline ou un cours : choisissez-en au moins un.',
  seance_check1: 'Une séance de type « cours » doit être rattachée à un cours.',

  // Matériel
  materiel_quantite_positive: 'La quantité doit être d’au moins 1.',
  materiel_quantite_pret: 'Un matériel qui se prête ou se loue est suivi à l’unité : mettez la quantité à 1 et créez une fiche par objet.',

  // Salles
  salle_capacite_check: 'La capacité d’accueil doit être d’au moins une personne.',
  salle_surface_m2_check: 'La surface doit être supérieure à zéro.',
  salle_nombre_sorties_positif: 'Le nombre de sorties doit être d’au moins une.',
  salle_nombre_extincteurs_positif: 'Le nombre d’extincteurs ne peut pas être négatif.',

  // Chevauchements
  seance_salle_sans_chevauchement: 'Chevauchement : la salle est déjà occupée sur ce créneau.',
  pret_materiel_sans_chevauchement: 'Chevauchement : ce matériel est déjà prêté ou loué sur cette période.',
  annee_scolaire_organisation_id_daterange_excl: 'Chevauchement : cette période recouvre une autre année scolaire.',
  exercice_comptable_organisation_id_daterange_excl: 'Chevauchement : cette période recouvre un autre exercice comptable.',

  // Doublons
  emprunt_en_cours_uq: 'Cet exemplaire est déjà emprunté : enregistrez d’abord son retour.',
  emprunt_sans_chevauchement: 'Chevauchement : cet exemplaire était déjà emprunté à ces dates.',
  materiel_code_barres_uq: 'Ce code-barres est déjà utilisé par un autre matériel.',
  materiel_inventaire_uq: 'Ce numéro d’inventaire est déjà utilisé par un autre matériel.',
  exemplaire_code_barres_uq: 'Ce code-barres est déjà utilisé par un autre exemplaire.',
  salle_nom_uq: 'Une salle porte déjà ce nom sur ce site.',
  classe_code_uq: 'Une discipline porte déjà ce code.',
  eleve_numero_uq: 'Ce numéro d’élève est déjà attribué.',
  utilisateur_email_uq: 'Un compte utilise déjà cet e-mail dans l’établissement.',
  utilisateur_personne_uq: 'Cette personne a déjà un compte de connexion.',
  compteur_eleve_dernier_numero_check: 'Les 99 999 numéros d’élève de cette année scolaire sont épuisés : saisissez le numéro à la main.',
  notice_artiste_pkey: 'Cet artiste est déjà associé à cette notice avec ce rôle.',
  enseignant_discipline_pkey: 'Cet enseignant est déjà habilité pour cette discipline.',
};
