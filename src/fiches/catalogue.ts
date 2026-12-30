/**
 * Entités gérées par l'interface « fiches » : qui peut les lire et les écrire, et comment
 * les nommer dans une liste déroulante. Seules ces tables sont accessibles par /api/fiches.
 *
 * `libelle` est une expression SQL écrite ici (jamais reçue de la requête), évaluée sur
 * l'alias `t`. Les sous-requêtes passent par la RLS comme le reste.
 * `lire: null` = tout compte connecté qui travaille dans l'établissement.
 */
export interface Entite {
  lire: string | null;
  /** null = jamais modifiable par cette interface (référence seulement). */
  ecrire: string | null;
  libelle: string;
  /** Texte où l'on cherche (SQL sur l'alias t), si ce n'est pas seulement le libellé. */
  recherche?: string;
  /** Texte ajouté à la recherche des listes, pas à celle des menus déroulants (SQL sur l'alias t). */
  rechercheListe?: string;
  /** Colonne d'aperçu des listes, « __apercu » (SQL sur l'alias t). */
  apercu?: string;
  creation?: boolean;
  suppression?: boolean;
  /** Ordre des listes (SQL sur l'alias t) ; par défaut le libellé. */
  tri?: string;
  /** Colonnes visibles mais non modifiables ici. */
  lectureSeule?: string[];
  /** Colonnes uuid[] : table des fiches désignées (cases à cocher). */
  referencesMultiples?: Record<string, string>;
  /**
   * Choix proposés pour une clé étrangère : condition SQL (alias t = table référencée).
   * Ex. la catégorie d'un matériel n'est choisie que parmi la liste « categorie_materiel ».
   */
  filtresOptions?: Record<string, string>;
}

const nomPersonne = (colonne: string) =>
  `(select p.nom || ' ' || p.prenom from personnes.personne p where p.id = ${colonne})`;

/**
 * Nom d'un élève, sans son numéro. La date de naissance n'est ajoutée que si un autre élève
 * porte exactement le même nom : elle seule permet alors de les distinguer dans un menu.
 */
export const nomEleve = (personneId: string) =>
  `(select concat_ws(' ', p.nom, p.prenom) || case when exists (
             select 1 from personnes.personne h join personnes.eleve he on he.personne_id = h.id
              where h.organisation_id = p.organisation_id and h.nom = p.nom and h.prenom is not distinct from p.prenom
                and h.id <> p.id and h.deleted_at is null and he.deleted_at is null)
           then coalesce(' (' || to_char(p.date_naissance, 'DD/MM/YYYY') || ')', ' (date de naissance à renseigner)') else '' end
      from personnes.personne p where p.id = ${personneId})`;

/** Membres d'un foyer et foyers d'une personne, en une ligne de texte. */
const membresFoyer = `(select string_agg(p.prenom || ' ' || p.nom, ', ' order by m.role = 'enfant', p.date_naissance, p.prenom)
   from personnes.membre_foyer m join personnes.personne p on p.id = m.personne_id and p.deleted_at is null where m.foyer_id = t.id)`;
const foyersDe = (personneId: string) => `(select string_agg(distinct f.libelle, ', ')
   from personnes.membre_foyer m join personnes.foyer f on f.id = m.foyer_id and f.deleted_at is null where m.personne_id = ${personneId})`;
/** Les responsables seulement : chercher un élève ne doit pas ramener ses frères et sœurs. */
const responsablesDe = (personneId: string) => `(select string_agg(p.nom || ' ' || p.prenom, ' ')
   from personnes.membre_foyer m join personnes.membre_foyer r on r.foyer_id = m.foyer_id and r.role in ('responsable_1', 'responsable_2') and r.personne_id <> m.personne_id
   join personnes.foyer f on f.id = m.foyer_id and f.deleted_at is null
   join personnes.personne p on p.id = r.personne_id and p.deleted_at is null where m.personne_id = ${personneId})`;

const ADMIN = 'administration';
/** Paramètres de l'établissement (sites, années, calendrier, listes…) : administration et secrétariat. */
const PARAM = 'etablissement.parametrer';
const PERS_L = 'personnes.lire';
const PERS_E = 'personnes.modifier';
const PEDA = 'pedagogie.parametrer';
const PLANNING = 'plannings.gerer';
const INSCR = 'inscriptions.gerer';
const MATERIEL = 'materiel.gerer';
const MEDIA = 'mediatheque.gerer';

/** Libellé d'un objet prêté : le matériel ou la salle. */
const objetPrete = `coalesce((select m.libelle from ressources.materiel m where m.id = t.materiel_id),
                            'Salle ' || (select s.nom from ressources.salle s where s.id = t.salle_id))`;

export const ENTITES: Record<string, Entite> = {
  // --- Établissement ---------------------------------------------------------
  'socle.organisation': { lire: null, ecrire: PARAM, libelle: 't.nom', creation: false, suppression: false, lectureSeule: ['profil_id'] },
  'socle.profil': { lire: null, ecrire: null, libelle: 't.libelle' },
  'socle.site': { lire: null, ecrire: PARAM, libelle: 't.nom' },
  'socle.annee_scolaire': { lire: null, ecrire: PARAM, libelle: 't.libelle', tri: 't.date_debut desc' },
  'socle.periode_activite': { lire: null, ecrire: PARAM, libelle: 't.libelle', tri: 't.date_debut', referencesMultiples: { site_ids: 'socle.site' } },
  'socle.jour_ferme': { lire: null, ecrire: PARAM, libelle: "t.libelle || ' (' || to_char(t.date_fermeture, 'DD/MM/YYYY') || ')'", tri: 't.date_fermeture' },
  'socle.liste_valeur': { lire: null, ecrire: PARAM, libelle: "t.libelle || ' [' || t.type_liste || ']'" },
  'socle.utilisateur': { lire: ADMIN, ecrire: null, libelle: 't.email' },
  'socle.fichier': { lire: null, ecrire: null, libelle: 't.nom_original' },
  'finance.zone_tarif': { lire: null, ecrire: PARAM, libelle: 't.libelle' },
  'finance.commune': { lire: null, ecrire: PARAM, libelle: "t.nom || coalesce(' (' || t.code_postal || ')', '')" },
  'finance.tranche_qf': { lire: null, ecrire: null, libelle: 't.libelle' },
  'ressources.salle': {
    lire: null,
    ecrire: PLANNING,
    libelle: "t.nom || coalesce(' — ' || (select s.nom from socle.site s where s.id = t.site_id), '')",
  },
  'suivi.modele_evaluation': { lire: null, ecrire: null, libelle: 't.libelle' },

  // --- Personnes -------------------------------------------------------------
  'personnes.personne': { lire: PERS_L, ecrire: PERS_E, libelle: "t.nom || ' ' || t.prenom" },
  'personnes.foyer': { lire: PERS_L, ecrire: PERS_E, libelle: 't.libelle', recherche: `concat_ws(' ', t.libelle, ${membresFoyer})`, apercu: membresFoyer },
  'personnes.membre_foyer': {
    lire: PERS_L,
    ecrire: PERS_E,
    libelle: `${nomPersonne('t.personne_id')} || ' — ' || (select f.libelle from personnes.foyer f where f.id = t.foyer_id)`,
  },
  'personnes.foyer_annee': {
    lire: PERS_L,
    ecrire: PERS_E,
    libelle: '(select a.libelle from socle.annee_scolaire a where a.id = t.annee_scolaire_id)',
  },
  'personnes.eleve': {
    lire: PERS_L,
    ecrire: PERS_E,
    libelle: nomEleve('t.personne_id'),
    // Le numéro n'est pas affiché dans les menus, mais il sert toujours à retrouver un élève.
    recherche: `${nomPersonne('t.personne_id')} || ' ' || t.numero_eleve`,
    rechercheListe: `concat_ws(' ', ${foyersDe('t.personne_id')}, ${responsablesDe('t.personne_id')})`,
    apercu: foyersDe('t.personne_id'),
    filtresOptions: { departement_id: 't.actif' },
  },
  'personnes.etudiant': {
    lire: PERS_L,
    ecrire: PERS_E,
    libelle: `(select ${nomEleve('e.personne_id')} from personnes.eleve e where e.id = t.eleve_id)`,
  },
  'personnes.enseignant': { lire: PERS_L, ecrire: PERS_E, libelle: nomPersonne('t.personne_id') },
  'personnes.personnel': { lire: PERS_L, ecrire: PERS_E, libelle: `${nomPersonne('t.personne_id')} || ' — ' || t.fonction` },
  'personnes.organisation_externe': { lire: PERS_L, ecrire: PERS_E, libelle: 't.nom' },
  'personnes.contact': { lire: PERS_L, ecrire: PERS_E, libelle: "t.nom || coalesce(' ' || t.prenom, '')" },
  'personnes.autorisation_annuelle': { lire: PERS_L, ecrire: PERS_E, libelle: 't.type' },
  'personnes.piece_requise': { lire: PERS_L, ecrire: PARAM, libelle: 't.libelle' },
  'personnes.piece_fournie': {
    lire: PERS_L,
    ecrire: PERS_E,
    libelle: '(select r.libelle from personnes.piece_requise r where r.id = t.piece_requise_id)',
  },

  // --- Cours -----------------------------------------------------------------
  'pedagogie.departement': { lire: null, ecrire: PEDA, libelle: 't.libelle' },
  'pedagogie.cursus': { lire: null, ecrire: PEDA, libelle: 't.libelle' },
  'pedagogie.cycle': { lire: null, ecrire: PEDA, libelle: "t.code || ' — ' || t.libelle" },
  'pedagogie.niveau': { lire: null, ecrire: PEDA, libelle: "t.code || ' — ' || t.libelle" },
  'pedagogie.unite_enseignement': { lire: null, ecrire: PEDA, libelle: "t.code || ' — ' || t.libelle" },
  'pedagogie.element_constitutif': { lire: null, ecrire: PEDA, libelle: "t.code || ' — ' || t.libelle" },
  'pedagogie.classe': { lire: null, ecrire: PEDA, libelle: 't.libelle' },
  'pedagogie.enseignant_discipline': {
    lire: null,
    ecrire: PEDA,
    libelle: `(select ${nomPersonne('e.personne_id')} from personnes.enseignant e where e.id = t.enseignant_id)`,
  },
  'pedagogie.cours': {
    lire: null,
    ecrire: PLANNING,
    libelle: `coalesce(t.libelle, (select c.libelle from pedagogie.classe c where c.id = t.classe_id))
              || coalesce(' — ' || (array['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche'])[t.jour_semaine]
                          || ' ' || to_char(t.heure_debut, 'HH24:MI'), '')`,
  },
  'pedagogie.seance': {
    lire: null,
    ecrire: PLANNING,
    // Nom de la séance, sinon celui de son cours (ou de sa classe), sinon son type.
    libelle: `coalesce(t.libelle, (select coalesce(c.libelle, cl.libelle) from pedagogie.cours c join pedagogie.classe cl on cl.id = c.classe_id where c.id = t.cours_id), t.type)
              || ' — ' || to_char(t.debut, 'DD/MM/YYYY HH24:MI')`,
    tri: 't.debut desc',
    // Tenues par l'appel (src/appel).
    lectureSeule: ['appel_le', 'appel_par'],
  },
  'pedagogie.inscription': {
    lire: PERS_L,
    ecrire: INSCR,
    libelle: `(select ${nomEleve('e.personne_id')} from personnes.eleve e where e.id = t.eleve_id)
              || ' — ' || (select a.libelle from socle.annee_scolaire a where a.id = t.annee_scolaire_id)`,
  },
  'pedagogie.inscription_cours': {
    lire: PERS_L,
    ecrire: INSCR,
    libelle: '(select coalesce(c.libelle, cl.libelle) from pedagogie.cours c join pedagogie.classe cl on cl.id = c.classe_id where c.id = t.cours_id)',
  },

  // --- Matériel ----------------------------------------------------------------
  'ressources.materiel': {
    lire: null,
    ecrire: MATERIEL,
    libelle: "t.libelle || coalesce(' (n° ' || t.numero_inventaire || ')', '')",
    filtresOptions: { categorie_id: "t.type_liste = 'categorie_materiel' and t.actif" },
  },
  'ressources.maintenance': {
    lire: null,
    ecrire: MATERIEL,
    libelle: "t.libelle || ' — ' || to_char(t.date_prevue, 'DD/MM/YYYY')",
    tri: 't.realisee, t.date_prevue',
  },
  'ressources.prestation': {
    lire: null,
    ecrire: MATERIEL,
    libelle: "left(t.description, 60) || ' — ' || to_char(t.date_intervention, 'DD/MM/YYYY')",
    tri: 't.date_intervention desc',
  },
  // Les prêts disent qui a quoi : réservés à qui gère le matériel.
  'ressources.pret': {
    lire: MATERIEL,
    ecrire: MATERIEL,
    libelle: `${objetPrete} || ' — ' || ${nomPersonne('t.emprunteur_id')}`,
    tri: '(t.date_retour is not null), t.date_debut desc',
  },

  // --- Médiathèque ---------------------------------------------------------------
  'ressources.artiste': {
    lire: null,
    ecrire: MEDIA,
    libelle: "t.nom || coalesce(' ' || t.prenom, '') || coalesce(' (' || t.dates || ')', '')",
  },
  'ressources.notice_media': { lire: null, ecrire: MEDIA, libelle: "t.titre || coalesce(' — ' || t.cote, '')" },
  'ressources.notice_artiste': {
    lire: null,
    ecrire: MEDIA,
    libelle: "(select a.nom || coalesce(' ' || a.prenom, '') from ressources.artiste a where a.id = t.artiste_id) || ' (' || t.role || ')'",
  },
  'ressources.exemplaire': {
    lire: null,
    ecrire: MEDIA,
    libelle: "(select n.titre from ressources.notice_media n where n.id = t.notice_media_id) || coalesce(' [' || t.code_barres || ']', '')",
  },
  // Les emprunts disent qui a quoi : réservés à qui gère la médiathèque.
  'ressources.emprunt_media': {
    lire: MEDIA,
    ecrire: MEDIA,
    libelle: `(select n.titre from ressources.exemplaire e join ressources.notice_media n on n.id = e.notice_media_id where e.id = t.exemplaire_id)
              || ' — ' || ${nomPersonne('t.emprunteur_id')}`,
    tri: '(t.date_retour is not null), t.date_retour_prevue',
  },
};

/** Colonnes tenues par la base ou l'application : jamais saisies dans un formulaire. */
export const COLONNES_SYSTEME = new Set(['organisation_id', 'created_at', 'updated_at', 'deleted_at']);
