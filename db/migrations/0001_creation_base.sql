-- =============================================================================
--  Logiciel de scolarité (enseignement artistique, puis hors contrat)
--  Migration 0001 : création complète de la base PostgreSQL
-- -----------------------------------------------------------------------------
--  Version visée : PostgreSQL 16 ou plus récent (testé sur 16).
--  Source       : modèle de données du 27/11/2026 (modele-donnees.html).
--
--  Comment l'exécuter : pnpm db:migrate (base vide, rôle scolarite_owner,
--  après db/setup-roles.sql). Ne plus modifier ce fichier une fois appliqué.
--
--  Principes appliqués partout (voir LISEZMOI.md pour les explications) :
--   1. Tout le script est dans UNE transaction : soit tout est créé, soit rien.
--   2. Chaque table métier porte organisation_id (l'établissement client) et
--      est protégée par Row Level Security (RLS) : la base elle-même refuse
--      de montrer ou d'écrire les données d'un autre établissement.
--   3. Les clés étrangères sont "composites" (organisation_id, x_id) : il est
--      impossible de relier une fiche à une fiche d'un autre établissement.
--   4. Clés primaires en uuid, horodatage created_at / updated_at partout,
--      deleted_at (suppression logique) sur les fiches liées à un historique.
--   5. Valeurs fermées en text + CHECK (plus simples à faire évoluer que les
--      types ENUM), montants en numeric(12,2), dates avec fuseau (timestamptz).
--   6. Factures émises non modifiables, numérotation sans trou.
--   7. Journal d'audit automatique sur les données sensibles.
-- =============================================================================

\set ON_ERROR_STOP on

begin;

-- Évite qu'un verrou bloque la migration indéfiniment.
set local lock_timeout = '10s';
set local statement_timeout = '5min';

-- -----------------------------------------------------------------------------
-- 0. Extensions
-- -----------------------------------------------------------------------------
-- btree_gist : permet les contraintes d'exclusion "pas deux réservations qui se
-- chevauchent pour la même salle" (mélange égalité sur uuid + chevauchement).
create extension if not exists btree_gist;
-- pg_trgm : recherche approchée sur les noms (fautes de frappe, début de nom).
create extension if not exists pg_trgm;

-- -----------------------------------------------------------------------------
-- 1. Schémas : un par domaine fonctionnel
-- -----------------------------------------------------------------------------
create schema socle;       -- cadre : organisation, sites, années, comptes, sas
create schema personnes;   -- identités, foyers, élèves, enseignants
create schema pedagogie;   -- départements, cycles, classes, cours, inscriptions
create schema finance;     -- tarifs, factures, règlements, SEPA, régie
create schema suivi;       -- absences, évaluations, examens, diplômes
create schema ressources;  -- salles, matériel, prêts, médiathèque
create schema echanges;    -- modèles de documents, envois, ENT
create schema audit;       -- journal des modifications

comment on schema socle is 'Cadre commun : établissements, sites, années scolaires, comptes et droits, sas de validation.';
comment on schema audit is 'Journal des modifications sensibles. Alimenté uniquement par déclencheur.';

-- -----------------------------------------------------------------------------
-- 2. Fonctions utilitaires
-- -----------------------------------------------------------------------------

-- Établissement de la connexion courante. L'application fait, au début de
-- chaque transaction :  select set_config('app.organisation_id', '<uuid>', true);
-- Si rien n'est défini, la fonction renvoie NULL et la RLS ne laisse rien voir
-- (on échoue "fermé", jamais "ouvert").
create function socle.organisation_courante() returns uuid
language sql stable parallel safe
as $$ select nullif(current_setting('app.organisation_id', true), '')::uuid $$;

-- Utilisateur applicatif courant (pour l'audit et le sas de validation).
create function socle.utilisateur_courant() returns uuid
language sql stable parallel safe
as $$ select nullif(current_setting('app.utilisateur_id', true), '')::uuid $$;

-- Met à jour updated_at automatiquement à chaque modification.
create function socle.maj_updated_at() returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- =============================================================================
-- 3. SOCLE (première partie : ce dont tout le reste dépend)
-- =============================================================================

-- Profil = déclinaison du produit (artistique, hors contrat). Table de
-- référence commune à tous les clients : pas d'organisation_id, pas de RLS.
create table socle.profil (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique check (code ~ '^[a-z][a-z0-9_]*$'),
  libelle      text not null,
  modules      jsonb not null default '[]'::jsonb check (jsonb_typeof(modules) = 'array'),
  vocabulaire  jsonb not null default '{}'::jsonb check (jsonb_typeof(vocabulaire) = 'object'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table socle.profil is 'Déclinaison du produit : choisit les modules actifs et les mots affichés (classe/atelier, cycle/niveau).';

create table socle.organisation (
  id               uuid primary key default gen_random_uuid(),
  profil_id        uuid not null references socle.profil (id),
  nom              text not null check (length(trim(nom)) > 0),
  type_structure   text not null check (type_structure in ('commune', 'intercommunalite', 'association', 'societe', 'etablissement_public', 'autre')),
  regie_publique   boolean not null default false,
  siret            text check (siret ~ '^[0-9]{14}$'),
  multisite        boolean not null default false,
  fuseau_horaire   text not null default 'Europe/Paris',
  parametres       jsonb not null default '{}'::jsonb check (jsonb_typeof(parametres) = 'object'),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);
comment on table socle.organisation is 'Établissement client (commune, association, réseau). Racine du cloisonnement multi-établissement.';
comment on column socle.organisation.regie_publique is 'Vrai pour une collectivité en régie : active titres de recette et remises au comptable public.';
create index on socle.organisation (profil_id);

create table socle.site (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  nom              text not null,
  code             text,
  adresse          text,
  code_postal      text,
  ville            text,
  telephone        text,
  email            text,
  horaires         jsonb not null default '{}'::jsonb,
  logo_fichier_id  uuid,                   -- clé posée plus bas (fichier créé après)
  actif            boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id)
);
create unique index site_code_uq on socle.site (organisation_id, code) where code is not null and deleted_at is null;

create table socle.annee_scolaire (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  libelle          text not null,                       -- ex. 2026-2027
  date_debut       date not null,
  date_fin         date not null,
  etat             text not null default 'preparation' check (etat in ('preparation', 'en_cours', 'cloturee')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, libelle),
  check (date_fin > date_debut),
  -- deux années d'un même établissement ne peuvent pas se chevaucher
  exclude using gist (organisation_id with =, daterange(date_debut, date_fin, '[]') with &&)
);
-- Au plus une année "en cours" par établissement (l'autre peut être "en préparation").
create unique index annee_scolaire_une_en_cours on socle.annee_scolaire (organisation_id) where etat = 'en_cours';

create table socle.periode_activite (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  annee_scolaire_id  uuid not null,
  site_id            uuid,                               -- NULL = tous les sites
  libelle            text not null,
  date_debut         date not null,
  date_fin           date not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  check (date_fin >= date_debut),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id) on delete cascade,
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id)
);
create index on socle.periode_activite (organisation_id, annee_scolaire_id);
create index on socle.periode_activite (organisation_id, site_id);

create table socle.jour_ferme (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  annee_scolaire_id  uuid not null,
  site_id            uuid,
  date_fermeture     date not null,
  libelle            text not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id) on delete cascade,
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id)
);
create unique index jour_ferme_uq on socle.jour_ferme (organisation_id, annee_scolaire_id, coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid), date_fermeture);
create index on socle.jour_ferme (organisation_id, site_id);

-- Listes déroulantes modifiables par l'établissement (banques, établissements
-- scolaires fréquentés, motifs d'absence...). fusionne_vers_id = doublon fusionné.
create table socle.liste_valeur (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references socle.organisation (id),
  type_liste        text not null check (type_liste ~ '^[a-z][a-z0-9_]*$'),
  code              text not null,
  libelle           text not null,
  ordre             integer not null default 0,
  actif             boolean not null default true,
  fusionne_vers_id  uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, type_liste, code),
  check (fusionne_vers_id is distinct from id),
  foreign key (organisation_id, fusionne_vers_id) references socle.liste_valeur (organisation_id, id)
);
create index on socle.liste_valeur (organisation_id, fusionne_vers_id);

-- Définition des champs personnalisés. Les valeurs sont dans la colonne jsonb
-- "champs_perso" de la fiche concernée, sous la clé "code".
create table socle.champ_personnalise (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  entite           text not null check (entite in ('personne', 'foyer', 'eleve', 'enseignant', 'inscription', 'preinscription', 'materiel', 'cours')),
  code             text not null check (code ~ '^[a-z][a-z0-9_]*$'),
  libelle          text not null,
  type_donnee      text not null check (type_donnee in ('texte', 'nombre', 'date', 'booleen', 'liste', 'liste_multiple')),
  obligatoire      boolean not null default false,
  options          jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  ordre            integer not null default 0,
  actif            boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, entite, code)
);

-- Pièces jointes : la base ne garde que les métadonnées, le contenu est dans
-- le stockage objet (S3 compatible) sous "cle_stockage".
create table socle.fichier (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  nom_original     text not null,
  type_mime        text not null,
  taille_octets    bigint not null check (taille_octets >= 0),
  cle_stockage     text not null,
  empreinte_sha256 text check (empreinte_sha256 ~ '^[0-9a-f]{64}$'),
  entite           text,                 -- fiche de rattachement (facultatif)
  entite_id        uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id),
  unique (cle_stockage)
);
create index on socle.fichier (organisation_id, entite, entite_id);

alter table socle.site
  add foreign key (organisation_id, logo_fichier_id) references socle.fichier (organisation_id, id);
create index on socle.site (organisation_id, logo_fichier_id);

-- Permissions : liste fixe définie par le logiciel (commune à tous).
create table socle.permission (
  code        text primary key check (code ~ '^[a-z][a-z0-9_.]*$'),
  libelle     text not null,
  module      text not null
);

-- Rôles : définis par chaque établissement (secrétariat, direction, comptable...).
create table socle.role (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  code             text not null,
  libelle          text not null,
  systeme          boolean not null default false,   -- rôle livré, non supprimable
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, code)
);

create table socle.role_permission (
  organisation_id  uuid not null,
  role_id          uuid not null,
  permission_code  text not null references socle.permission (code),
  created_at       timestamptz not null default now(),
  primary key (role_id, permission_code),
  foreign key (organisation_id, role_id) references socle.role (organisation_id, id) on delete cascade
);
create index on socle.role_permission (permission_code);
create index on socle.role_permission (organisation_id);

-- =============================================================================
-- 4. FINANCE (référentiels nécessaires aux personnes : communes, zones, QF)
-- =============================================================================

create table finance.zone_tarif (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  code             text not null,
  libelle          text not null,              -- ex. "Commune", "Agglo", "Extérieur"
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, code)
);

create table finance.commune (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  code_insee       text check (code_insee ~ '^[0-9][0-9AB][0-9]{3}$'),
  code_postal      text,
  nom              text not null,
  zone_tarif_id    uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, zone_tarif_id) references finance.zone_tarif (organisation_id, id)
);
create unique index commune_insee_uq on finance.commune (organisation_id, code_insee, code_postal) where code_insee is not null;
create index on finance.commune (organisation_id, zone_tarif_id);
create index on finance.commune (organisation_id, nom);

create table finance.bareme_qf (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  annee_scolaire_id  uuid not null,
  libelle            text not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id)
);
create index on finance.bareme_qf (organisation_id, annee_scolaire_id);

create table finance.tranche_qf (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  bareme_qf_id     uuid not null,
  code             text not null,
  libelle          text not null,
  qf_min           numeric(10,2) not null check (qf_min >= 0),
  qf_max           numeric(10,2),                       -- NULL = pas de plafond
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (bareme_qf_id, code),
  check (qf_max is null or qf_max > qf_min),
  foreign key (organisation_id, bareme_qf_id) references finance.bareme_qf (organisation_id, id) on delete cascade,
  -- deux tranches d'un même barème ne se chevauchent pas : [min, max[
  exclude using gist (bareme_qf_id with =, numrange(qf_min, qf_max, '[)') with &&)
);
create index on finance.tranche_qf (organisation_id, bareme_qf_id);

-- =============================================================================
-- 5. PERSONNES
-- =============================================================================

-- Une personne = une seule fiche, quels que soient ses rôles (responsable,
-- élève, enseignant...). Les rôles sont dans des tables séparées.
create table personnes.personne (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references socle.organisation (id),
  civilite          text check (civilite in ('M', 'Mme', 'Mx')),
  nom               text not null check (length(trim(nom)) > 0),
  nom_naissance     text,
  prenom            text not null check (length(trim(prenom)) > 0),
  date_naissance    date check (date_naissance > date '1900-01-01'),
  sexe              text check (sexe in ('F', 'M', 'X')),
  email             text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  telephone_mobile  text,
  telephone_fixe    text,
  adresse_ligne1    text,
  adresse_ligne2    text,
  code_postal       text,
  ville             text,
  commune_id        uuid,
  pays              text not null default 'FR' check (pays ~ '^[A-Z]{2}$'),
  photo_fichier_id  uuid,
  champs_perso      jsonb not null default '{}'::jsonb check (jsonb_typeof(champs_perso) = 'object'),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, commune_id) references finance.commune (organisation_id, id),
  foreign key (organisation_id, photo_fichier_id) references socle.fichier (organisation_id, id)
);
comment on table personnes.personne is 'Identité unique d''une personne, commune à toutes les années et à tous ses rôles.';
create index on personnes.personne (organisation_id, nom, prenom);
create index personne_nom_trgm on personnes.personne using gin (lower(nom) gin_trgm_ops);
create index on personnes.personne (organisation_id, lower(email)) where email is not null;
create index on personnes.personne (organisation_id, commune_id);
create index on personnes.personne (organisation_id, photo_fichier_id);

-- Foyer = famille au sens de la facturation et des courriers.
create table personnes.foyer (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  libelle          text not null,                 -- ex. "Famille MARTIN"
  adresse_ligne1   text,
  adresse_ligne2   text,
  code_postal      text,
  ville            text,
  commune_id       uuid,
  champs_perso     jsonb not null default '{}'::jsonb check (jsonb_typeof(champs_perso) = 'object'),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, commune_id) references finance.commune (organisation_id, id)
);
create index on personnes.foyer (organisation_id, libelle);
create index on personnes.foyer (organisation_id, commune_id);

create table personnes.membre_foyer (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  foyer_id               uuid not null,
  personne_id            uuid not null,
  role                   text not null check (role in ('responsable_1', 'responsable_2', 'enfant', 'autre')),
  lien_parente           text,                    -- mère, père, tuteur...
  rang_enfant            smallint check (rang_enfant between 1 and 20),
  payeur                 boolean not null default false,
  destinataire_courrier  boolean not null default false,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organisation_id, id),
  unique (foyer_id, personne_id),
  check (rang_enfant is null or role = 'enfant'),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id) on delete cascade,
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id)
);
-- Un seul "responsable 1" et un seul "responsable 2" par foyer.
create unique index membre_foyer_responsable_uq on personnes.membre_foyer (foyer_id, role) where role in ('responsable_1', 'responsable_2');
create index on personnes.membre_foyer (organisation_id, personne_id);
create index on personnes.membre_foyer (organisation_id, foyer_id);

-- Données du foyer qui changent chaque année.
create table personnes.foyer_annee (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  foyer_id           uuid not null,
  annee_scolaire_id  uuid not null,
  quotient_familial  numeric(10,2) check (quotient_familial >= 0),
  tranche_qf_id      uuid,
  zone_tarif_id      uuid,
  nb_echeances       smallint not null default 1 check (nb_echeances between 1 and 12),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  unique (foyer_id, annee_scolaire_id),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id) on delete cascade,
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id),
  foreign key (organisation_id, tranche_qf_id) references finance.tranche_qf (organisation_id, id),
  foreign key (organisation_id, zone_tarif_id) references finance.zone_tarif (organisation_id, id)
);
create index on personnes.foyer_annee (organisation_id, annee_scolaire_id);
create index on personnes.foyer_annee (organisation_id, tranche_qf_id);
create index on personnes.foyer_annee (organisation_id, zone_tarif_id);

-- Rôle "élève" (ou étudiant) d'une personne : au plus un par personne.
create table personnes.eleve (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null,
  personne_id         uuid not null,
  site_id             uuid,                               -- site principal
  numero_eleve        text not null,
  statut              text not null default 'actif' check (statut in ('actif', 'attente', 'archive')),
  horaires_amenages   boolean not null default false,
  dominante_classe_id uuid,                               -- clé posée plus bas (classe)
  etablissement_scolaire_id uuid,                         -- école/collège fréquenté (liste_valeur)
  niveau_scolaire     text,
  date_premiere_inscription date,
  champs_perso        jsonb not null default '{}'::jsonb check (jsonb_typeof(champs_perso) = 'object'),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  unique (organisation_id, id),
  unique (organisation_id, personne_id),
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id),
  foreign key (organisation_id, etablissement_scolaire_id) references socle.liste_valeur (organisation_id, id)
);
create unique index eleve_numero_uq on personnes.eleve (organisation_id, numero_eleve);
create index on personnes.eleve (organisation_id, statut);
create index on personnes.eleve (organisation_id, site_id);
create index on personnes.eleve (organisation_id, etablissement_scolaire_id);

-- Compléments propres à l'enseignement supérieur (1 pour 1 avec eleve).
create table personnes.etudiant (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  eleve_id         uuid not null,
  ine              text check (ine ~ '^[0-9A-Z]{11}$'),   -- identifiant national étudiant
  numero_etudiant  text,
  regime           text check (regime in ('formation_initiale', 'formation_continue', 'vae')),
  boursier         boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, eleve_id),
  foreign key (organisation_id, eleve_id) references personnes.eleve (organisation_id, id) on delete cascade
);
create unique index etudiant_ine_uq on personnes.etudiant (organisation_id, ine) where ine is not null;

create table personnes.enseignant (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null,
  personne_id           uuid not null,
  type                  text not null default 'enseignant' check (type in ('enseignant', 'intervenant')),
  statut                text check (statut in ('titulaire', 'contractuel', 'vacataire', 'salarie', 'benevole', 'prestataire')),
  date_entree           date,
  date_sortie           date,
  assurance_numero      text,
  assurance_echeance    date,
  champs_perso          jsonb not null default '{}'::jsonb check (jsonb_typeof(champs_perso) = 'object'),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  deleted_at            timestamptz,
  unique (organisation_id, id),
  unique (organisation_id, personne_id),
  check (date_sortie is null or date_entree is null or date_sortie >= date_entree),
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id)
);

create table personnes.personnel (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  personne_id      uuid not null,
  fonction         text not null,              -- secrétariat, direction, régisseur...
  site_id          uuid,
  date_entree      date,
  date_sortie      date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id),
  unique (organisation_id, personne_id),
  check (date_sortie is null or date_entree is null or date_sortie >= date_entree),
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id)
);
create index on personnes.personnel (organisation_id, site_id);

create table personnes.organisation_externe (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  type             text not null check (type in ('partenaire', 'prestataire', 'etablissement_scolaire', 'financeur', 'autre')),
  nom              text not null,
  siret            text check (siret ~ '^[0-9]{14}$'),
  adresse          text,
  code_postal      text,
  ville            text,
  telephone        text,
  email            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id)
);
create index on personnes.organisation_externe (organisation_id, nom);

create table personnes.contact (
  id                       uuid primary key default gen_random_uuid(),
  organisation_id          uuid not null,
  organisation_externe_id  uuid not null,
  personne_id              uuid,                -- si le contact a aussi une fiche (ex. juré)
  nom                      text not null,
  prenom                   text,
  fonction                 text,
  email                    text,
  telephone                text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, organisation_externe_id) references personnes.organisation_externe (organisation_id, id) on delete cascade,
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id)
);
create index on personnes.contact (organisation_id, organisation_externe_id);
create index on personnes.contact (organisation_id, personne_id);

create table personnes.autorisation_annuelle (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  personne_id        uuid not null,
  annee_scolaire_id  uuid not null,
  type               text not null check (type in ('droit_image', 'sortie_seul', 'transport', 'soins_urgence', 'autre')),
  accordee           boolean not null,
  date_reponse       date not null default current_date,
  commentaire        text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  unique (personne_id, annee_scolaire_id, type),
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id)
);
create index on personnes.autorisation_annuelle (organisation_id, annee_scolaire_id);

create table personnes.piece_requise (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null references socle.organisation (id),
  annee_scolaire_id  uuid,                         -- NULL = toutes les années
  libelle            text not null,
  cible              text not null check (cible in ('personne', 'foyer')),
  obligatoire        boolean not null default true,
  actif              boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id)
);
create index on personnes.piece_requise (organisation_id, annee_scolaire_id);

create table personnes.piece_fournie (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  piece_requise_id   uuid not null,
  personne_id        uuid,
  foyer_id           uuid,
  fichier_id         uuid,
  statut             text not null default 'recue' check (statut in ('recue', 'validee', 'refusee')),
  motif_refus        text,
  valide_par         uuid,                        -- utilisateur (clé posée plus bas)
  valide_le          timestamptz,
  date_expiration    date,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  -- rattachée à une personne OU à un foyer, jamais aux deux ni à aucun
  check (num_nonnulls(personne_id, foyer_id) = 1),
  check (statut <> 'refusee' or motif_refus is not null),
  foreign key (organisation_id, piece_requise_id) references personnes.piece_requise (organisation_id, id),
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id),
  foreign key (organisation_id, fichier_id) references socle.fichier (organisation_id, id)
);
create index on personnes.piece_fournie (organisation_id, piece_requise_id);
create index on personnes.piece_fournie (organisation_id, personne_id);
create index on personnes.piece_fournie (organisation_id, foyer_id);
create index on personnes.piece_fournie (organisation_id, fichier_id);

-- =============================================================================
-- 6. SOCLE (seconde partie : comptes, sas de validation)
-- =============================================================================

create table socle.utilisateur (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references socle.organisation (id),
  personne_id         uuid,                       -- NULL pour un compte technique
  email               text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  mot_de_passe_hash   text,                       -- argon2id ; NULL si connexion SSO
  actif               boolean not null default true,
  double_facteur      boolean not null default false,
  derniere_connexion  timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id)
);
comment on column socle.utilisateur.mot_de_passe_hash is 'Empreinte calculée par l''application (argon2id). Jamais le mot de passe en clair.';
create unique index utilisateur_email_uq on socle.utilisateur (organisation_id, lower(email)) where deleted_at is null;
create unique index utilisateur_personne_uq on socle.utilisateur (organisation_id, personne_id) where personne_id is not null and deleted_at is null;

create table socle.attribution_role (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  utilisateur_id   uuid not null,
  role_id          uuid not null,
  site_id          uuid,                          -- NULL = tous les sites
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, utilisateur_id) references socle.utilisateur (organisation_id, id) on delete cascade,
  foreign key (organisation_id, role_id) references socle.role (organisation_id, id),
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id)
);
create unique index attribution_role_uq on socle.attribution_role (utilisateur_id, role_id, coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index on socle.attribution_role (organisation_id, role_id);
create index on socle.attribution_role (organisation_id, site_id);

alter table personnes.piece_fournie
  add foreign key (organisation_id, valide_par) references socle.utilisateur (organisation_id, id);
create index on personnes.piece_fournie (organisation_id, valide_par);

-- Le sas : toute saisie venant d'un portail (famille, professeur, candidat)
-- attend ici qu'un membre du secrétariat l'accepte, la corrige ou la refuse.
create table socle.demande_modification (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null references socle.organisation (id),
  origine            text not null check (origine in ('portail_famille', 'portail_eleve', 'portail_enseignant', 'preinscription', 'import')),
  table_cible        text not null check (table_cible ~ '^[a-z_]+\.[a-z_]+$'),
  enregistrement_id  uuid,                        -- NULL = création demandée
  operation          text not null check (operation in ('creation', 'modification', 'suppression')),
  valeurs_avant      jsonb,
  valeurs_apres      jsonb,
  auteur_id          uuid not null,
  statut             text not null default 'en_attente' check (statut in ('en_attente', 'acceptee', 'corrigee', 'refusee')),
  validateur_id      uuid,
  traitee_le         timestamptz,
  commentaire        text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  check (operation = 'creation' or enregistrement_id is not null),
  -- une demande traitée a forcément un validateur et une date
  check (statut = 'en_attente' or (validateur_id is not null and traitee_le is not null)),
  foreign key (organisation_id, auteur_id) references socle.utilisateur (organisation_id, id),
  foreign key (organisation_id, validateur_id) references socle.utilisateur (organisation_id, id)
);
-- Index partiel : la file "à valider" ne lit que les demandes en attente.
create index demande_en_attente_idx on socle.demande_modification (organisation_id, created_at) where statut = 'en_attente';
create index on socle.demande_modification (organisation_id, table_cible, enregistrement_id);
create index on socle.demande_modification (organisation_id, auteur_id);
create index on socle.demande_modification (organisation_id, validateur_id);

-- =============================================================================
-- 7. RESSOURCES : salles (nécessaires aux cours)
-- =============================================================================

create table ressources.salle (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  site_id          uuid not null,
  nom              text not null,
  capacite         integer check (capacite > 0),
  surface_m2       numeric(8,2) check (surface_m2 > 0),
  localisation     text,
  reservable       boolean not null default true,
  louable          boolean not null default false,
  actif            boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id)
);
create unique index salle_nom_uq on ressources.salle (site_id, nom) where deleted_at is null;
create index on ressources.salle (organisation_id, site_id);

create table ressources.equipement (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  salle_id         uuid not null,
  libelle          text not null,
  quantite         integer not null default 1 check (quantite > 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, salle_id) references ressources.salle (organisation_id, id) on delete cascade
);
create index on ressources.equipement (organisation_id, salle_id);

-- =============================================================================
-- 8. SUIVI : modèles d'évaluation (nécessaires aux classes)
-- =============================================================================

create table suivi.modele_evaluation (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  libelle          text not null,
  actif            boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id)
);

-- Grille en arbre : type d'évaluation > critère > sous-critère (parent_id).
create table suivi.critere_evaluation (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null,
  modele_evaluation_id  uuid not null,
  parent_id             uuid,
  libelle               text not null,
  type_saisie           text not null check (type_saisie in ('note', 'lettre', 'mention', 'appreciation', 'acquis')),
  coefficient           numeric(6,2) not null default 1 check (coefficient >= 0),
  denominateur          numeric(6,2) check (denominateur > 0),
  ordre                 integer not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organisation_id, id),
  check (parent_id is distinct from id),
  check (type_saisie <> 'note' or denominateur is not null),
  foreign key (organisation_id, modele_evaluation_id) references suivi.modele_evaluation (organisation_id, id) on delete cascade,
  foreign key (organisation_id, parent_id) references suivi.critere_evaluation (organisation_id, id) on delete cascade
);
create index on suivi.critere_evaluation (organisation_id, modele_evaluation_id);
create index on suivi.critere_evaluation (organisation_id, parent_id);

-- =============================================================================
-- 9. PÉDAGOGIE
-- =============================================================================

create table pedagogie.departement (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  code             text not null,
  libelle          text not null,               -- Cordes, Vents, Danse, Arts plastiques...
  responsable_id   uuid,                        -- enseignant coordinateur
  actif            boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, code),
  foreign key (organisation_id, responsable_id) references personnes.enseignant (organisation_id, id)
);
create index on pedagogie.departement (organisation_id, responsable_id);

create table pedagogie.cursus (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  code             text not null,
  libelle          text not null,               -- cursus complet, parcours amateur, diplômant
  diplomant        boolean not null default false,
  actif            boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, code)
);

create table pedagogie.cycle (
  id                         uuid primary key default gen_random_uuid(),
  organisation_id            uuid not null references socle.organisation (id),
  code                       text not null,      -- 1C1, 1C2, 2C1...
  libelle                    text not null,
  ordre                      integer not null default 0,
  duree_cours_minutes        integer check (duree_cours_minutes > 0),
  mode_passage               text not null default 'evaluation' check (mode_passage in ('automatique', 'evaluation', 'examen')),
  cycle_suivant_reussite_id  uuid,
  cycle_suivant_echec_id     uuid,
  actif                      boolean not null default true,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, code),
  foreign key (organisation_id, cycle_suivant_reussite_id) references pedagogie.cycle (organisation_id, id),
  foreign key (organisation_id, cycle_suivant_echec_id) references pedagogie.cycle (organisation_id, id)
);
create index on pedagogie.cycle (organisation_id, cycle_suivant_reussite_id);
create index on pedagogie.cycle (organisation_id, cycle_suivant_echec_id);

-- Enseignement supérieur : niveau (semestre) > UE > EC, avec crédits ECTS.
create table pedagogie.niveau (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  cursus_id        uuid not null,
  code             text not null,               -- S1, S2...
  libelle          text not null,
  ordre            integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (cursus_id, code),
  foreign key (organisation_id, cursus_id) references pedagogie.cursus (organisation_id, id)
);

create table pedagogie.unite_enseignement (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  niveau_id        uuid not null,
  code             text not null,
  libelle          text not null,
  credits_ects     numeric(5,2) not null default 0 check (credits_ects >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (niveau_id, code),
  foreign key (organisation_id, niveau_id) references pedagogie.niveau (organisation_id, id) on delete cascade
);

create table pedagogie.element_constitutif (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  unite_enseignement_id  uuid not null,
  code                   text not null,
  libelle                text not null,
  credits_ects           numeric(5,2) not null default 0 check (credits_ects >= 0),
  coefficient            numeric(6,2) not null default 1 check (coefficient >= 0),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organisation_id, id),
  unique (unite_enseignement_id, code),
  foreign key (organisation_id, unite_enseignement_id) references pedagogie.unite_enseignement (organisation_id, id) on delete cascade
);

-- Classe = discipline enseignée (Violon, FM 1C1, Peinture...). Stable d'une
-- année à l'autre ; ce sont les cours qui appartiennent à une année.
create table pedagogie.classe (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  departement_id         uuid not null,
  element_constitutif_id uuid,
  code                   text not null,
  libelle                text not null,
  type_cours             text not null default 'collectif' check (type_cours in ('individuel', 'collectif', 'ensemble')),
  modele_evaluation_id   uuid,
  code_statistique       text,                 -- nomenclature des statistiques ministérielles
  actif                  boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  deleted_at             timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, departement_id) references pedagogie.departement (organisation_id, id),
  foreign key (organisation_id, element_constitutif_id) references pedagogie.element_constitutif (organisation_id, id),
  foreign key (organisation_id, modele_evaluation_id) references suivi.modele_evaluation (organisation_id, id)
);
create unique index classe_code_uq on pedagogie.classe (organisation_id, code) where deleted_at is null;
create index on pedagogie.classe (organisation_id, departement_id);
create index on pedagogie.classe (organisation_id, element_constitutif_id);
create index on pedagogie.classe (organisation_id, modele_evaluation_id);

alter table personnes.eleve
  add foreign key (organisation_id, dominante_classe_id) references pedagogie.classe (organisation_id, id);
create index on personnes.eleve (organisation_id, dominante_classe_id);

-- Disciplines qu'un enseignant peut enseigner.
create table pedagogie.enseignant_discipline (
  organisation_id  uuid not null,
  enseignant_id    uuid not null,
  classe_id        uuid not null,
  created_at       timestamptz not null default now(),
  primary key (enseignant_id, classe_id),
  foreign key (organisation_id, enseignant_id) references personnes.enseignant (organisation_id, id) on delete cascade,
  foreign key (organisation_id, classe_id) references pedagogie.classe (organisation_id, id) on delete cascade
);
create index on pedagogie.enseignant_discipline (organisation_id, classe_id);

-- Cours = un créneau régulier d'une année (jour, heure, enseignant, salle).
create table pedagogie.cours (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  annee_scolaire_id  uuid not null,
  classe_id          uuid not null,
  site_id            uuid not null,
  enseignant_id      uuid,
  salle_id           uuid,
  libelle            text,
  jour_semaine       smallint check (jour_semaine between 1 and 7),   -- 1 = lundi (ISO)
  heure_debut        time,
  heure_fin          time,
  capacite           integer check (capacite > 0),
  marge              integer not null default 0 check (marge >= 0),   -- places en plus tolérées
  temporaire         boolean not null default false,
  date_debut         date,
  date_fin           date,
  champs_perso       jsonb not null default '{}'::jsonb check (jsonb_typeof(champs_perso) = 'object'),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz,
  unique (organisation_id, id),
  check (heure_fin > heure_debut),
  check (date_fin is null or date_debut is null or date_fin >= date_debut),
  check ((jour_semaine is null) = (heure_debut is null) and (heure_debut is null) = (heure_fin is null)),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id),
  foreign key (organisation_id, classe_id) references pedagogie.classe (organisation_id, id),
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id),
  foreign key (organisation_id, enseignant_id) references personnes.enseignant (organisation_id, id),
  foreign key (organisation_id, salle_id) references ressources.salle (organisation_id, id)
);
create index on pedagogie.cours (organisation_id, annee_scolaire_id, classe_id);
create index on pedagogie.cours (organisation_id, classe_id);
create index on pedagogie.cours (organisation_id, site_id);
create index on pedagogie.cours (organisation_id, enseignant_id);
create index on pedagogie.cours (organisation_id, salle_id);

-- Séance = une occurrence datée au planning (cours, examen, prêt de salle,
-- événement). La contrainte d'exclusion interdit deux séances actives qui se
-- chevauchent dans la même salle.
create table pedagogie.seance (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  cours_id         uuid,
  type             text not null default 'cours' check (type in ('cours', 'examen', 'location_salle', 'evenement', 'reunion')),
  libelle          text,
  salle_id         uuid,
  enseignant_id    uuid,
  debut            timestamptz not null,
  fin              timestamptz not null,
  statut           text not null default 'prevue' check (statut in ('prevue', 'realisee', 'annulee', 'reportee')),
  motif_annulation text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  check (fin > debut),
  check (type <> 'cours' or cours_id is not null),
  foreign key (organisation_id, cours_id) references pedagogie.cours (organisation_id, id) on delete cascade,
  foreign key (organisation_id, salle_id) references ressources.salle (organisation_id, id),
  foreign key (organisation_id, enseignant_id) references personnes.enseignant (organisation_id, id),
  constraint seance_salle_sans_chevauchement
    exclude using gist (salle_id with =, tstzrange(debut, fin, '[)') with &&)
    where (salle_id is not null and statut in ('prevue', 'realisee'))
);
create index on pedagogie.seance (organisation_id, cours_id, debut);
create index on pedagogie.seance (organisation_id, enseignant_id, debut);
create index on pedagogie.seance (organisation_id, salle_id);
create index on pedagogie.seance (organisation_id, debut);

-- Inscription = un élève pour une année : le point central du modèle.
create table pedagogie.inscription (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  eleve_id           uuid not null,
  annee_scolaire_id  uuid not null,
  foyer_id           uuid,                      -- foyer payeur pour cette année
  cursus_id          uuid,
  site_id            uuid,
  statut             text not null default 'inscrit' check (statut in ('inscrit', 'reinscrit', 'en_attente', 'non_reinscrit', 'demission', 'annule')),
  dossier_complet    boolean not null default false,
  date_inscription   date not null default current_date,
  date_sortie        date,
  champs_perso       jsonb not null default '{}'::jsonb check (jsonb_typeof(champs_perso) = 'object'),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  unique (eleve_id, annee_scolaire_id),          -- un élève, une inscription par année
  check (date_sortie is null or date_sortie >= date_inscription),
  foreign key (organisation_id, eleve_id) references personnes.eleve (organisation_id, id),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id),
  foreign key (organisation_id, cursus_id) references pedagogie.cursus (organisation_id, id),
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id)
);
create index on pedagogie.inscription (organisation_id, annee_scolaire_id, statut);
create index on pedagogie.inscription (organisation_id, foyer_id);
create index on pedagogie.inscription (organisation_id, cursus_id);
create index on pedagogie.inscription (organisation_id, site_id);

create table pedagogie.inscription_cours (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  inscription_id   uuid not null,
  cours_id         uuid not null,
  cycle_id         uuid,
  heure_passage    time,                          -- cours individuels : horaire de l'élève
  duree_minutes    integer check (duree_minutes > 0),
  date_entree      date not null default current_date,
  date_sortie      date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (inscription_id, cours_id),
  check (date_sortie is null or date_sortie >= date_entree),
  foreign key (organisation_id, inscription_id) references pedagogie.inscription (organisation_id, id) on delete cascade,
  foreign key (organisation_id, cours_id) references pedagogie.cours (organisation_id, id),
  foreign key (organisation_id, cycle_id) references pedagogie.cycle (organisation_id, id)
);
create index on pedagogie.inscription_cours (organisation_id, cours_id);
create index on pedagogie.inscription_cours (organisation_id, cycle_id);

create table pedagogie.preinscription (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  annee_scolaire_id  uuid not null,
  personne_id        uuid not null,              -- futur élève
  foyer_id           uuid,
  origine            text not null default 'portail' check (origine in ('portail', 'secretariat', 'import')),
  statut             text not null default 'deposee' check (statut in ('brouillon', 'deposee', 'en_etude', 'acceptee', 'liste_attente', 'refusee', 'desistement')),
  date_depot         timestamptz,
  inscription_id     uuid,                       -- inscription créée à l'acceptation
  champs_perso       jsonb not null default '{}'::jsonb check (jsonb_typeof(champs_perso) = 'object'),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  check (statut = 'brouillon' or date_depot is not null),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id),
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id),
  foreign key (organisation_id, inscription_id) references pedagogie.inscription (organisation_id, id)
);
create index on pedagogie.preinscription (organisation_id, annee_scolaire_id, statut);
create index on pedagogie.preinscription (organisation_id, personne_id);
create index on pedagogie.preinscription (organisation_id, foyer_id);
create index on pedagogie.preinscription (organisation_id, inscription_id);

create table pedagogie.voeu (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  preinscription_id  uuid not null,
  rang               smallint not null check (rang >= 1),
  classe_id          uuid,
  cours_id           uuid,
  statut             text not null default 'en_attente' check (statut in ('en_attente', 'accepte', 'liste_attente', 'refuse')),
  position_attente   integer check (position_attente >= 1),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  unique (preinscription_id, rang),
  check (num_nonnulls(classe_id, cours_id) >= 1),
  foreign key (organisation_id, preinscription_id) references pedagogie.preinscription (organisation_id, id) on delete cascade,
  foreign key (organisation_id, classe_id) references pedagogie.classe (organisation_id, id),
  foreign key (organisation_id, cours_id) references pedagogie.cours (organisation_id, id)
);
create index on pedagogie.voeu (organisation_id, classe_id);
create index on pedagogie.voeu (organisation_id, cours_id);

-- =============================================================================
-- 10. FINANCE (suite)
-- =============================================================================

create table finance.exercice_comptable (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  libelle          text not null,                 -- ex. 2027
  date_debut       date not null,
  date_fin         date not null,
  cloture          boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, libelle),
  check (date_fin > date_debut),
  exclude using gist (organisation_id with =, daterange(date_debut, date_fin, '[]') with &&)
);

create table finance.compte_imputation (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  code             text not null,                 -- compte, fonction, service analytique
  libelle          text not null,
  actif            boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, code)
);

create table finance.tarif (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null,
  annee_scolaire_id     uuid not null,
  code                  text not null,
  libelle               text not null,
  cible                 text not null check (cible in ('eleve', 'foyer')),
  nature                text not null default 'cotisation' check (nature in ('cotisation', 'adhesion', 'location', 'frais', 'autre')),
  mode_calcul           text not null default 'fixe' check (mode_calcul in ('fixe', 'zone', 'tranche_qf', 'zone_et_tranche')),
  montant_base          numeric(12,2) check (montant_base >= 0),
  classe_id             uuid,                     -- tarif propre à une discipline
  cursus_id             uuid,
  compte_imputation_id  uuid,
  actif                 boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organisation_id, id),
  unique (annee_scolaire_id, code),
  check (mode_calcul <> 'fixe' or montant_base is not null),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id),
  foreign key (organisation_id, classe_id) references pedagogie.classe (organisation_id, id),
  foreign key (organisation_id, cursus_id) references pedagogie.cursus (organisation_id, id),
  foreign key (organisation_id, compte_imputation_id) references finance.compte_imputation (organisation_id, id)
);
create index on finance.tarif (organisation_id, annee_scolaire_id);
create index on finance.tarif (organisation_id, classe_id);
create index on finance.tarif (organisation_id, cursus_id);
create index on finance.tarif (organisation_id, compte_imputation_id);

create table finance.montant_tarif (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  tarif_id         uuid not null,
  zone_tarif_id    uuid,
  tranche_qf_id    uuid,
  montant          numeric(12,2) not null check (montant >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  check (num_nonnulls(zone_tarif_id, tranche_qf_id) >= 1),
  foreign key (organisation_id, tarif_id) references finance.tarif (organisation_id, id) on delete cascade,
  foreign key (organisation_id, zone_tarif_id) references finance.zone_tarif (organisation_id, id),
  foreign key (organisation_id, tranche_qf_id) references finance.tranche_qf (organisation_id, id)
);
-- "nulls not distinct" (PostgreSQL 15+) : NULL compte comme une valeur pour l'unicité.
alter table finance.montant_tarif add constraint montant_tarif_uq unique nulls not distinct (tarif_id, zone_tarif_id, tranche_qf_id);
create index on finance.montant_tarif (organisation_id, zone_tarif_id);
create index on finance.montant_tarif (organisation_id, tranche_qf_id);

create table finance.reduction (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  annee_scolaire_id  uuid not null,
  code               text not null,
  libelle            text not null,
  type               text not null check (type in ('montant', 'pourcentage')),
  valeur             numeric(12,2) not null check (valeur > 0),
  rang_enfant_min    smallint check (rang_enfant_min >= 1),   -- ex. à partir du 2e enfant
  plancher           numeric(12,2) check (plancher >= 0),     -- montant minimum restant dû
  plafond            numeric(12,2) check (plafond >= 0),      -- réduction maximum
  cumulable          boolean not null default true,
  actif              boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  unique (annee_scolaire_id, code),
  check (type <> 'pourcentage' or valeur <= 100),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id)
);
create index on finance.reduction (organisation_id, annee_scolaire_id);

-- Tarifs et réductions retenus pour une inscription (ou directement un foyer).
create table finance.tarif_attribue (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  inscription_id     uuid,
  foyer_id           uuid,
  tarif_id           uuid,
  reduction_id       uuid,
  quantite           numeric(8,2) not null default 1 check (quantite > 0),
  montant_force      numeric(12,2),             -- saisie manuelle exceptionnelle
  motif_forcage      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  check (num_nonnulls(inscription_id, foyer_id) = 1),
  check (num_nonnulls(tarif_id, reduction_id) = 1),
  check (montant_force is null or motif_forcage is not null),
  foreign key (organisation_id, inscription_id) references pedagogie.inscription (organisation_id, id) on delete cascade,
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id),
  foreign key (organisation_id, tarif_id) references finance.tarif (organisation_id, id),
  foreign key (organisation_id, reduction_id) references finance.reduction (organisation_id, id)
);
create index on finance.tarif_attribue (organisation_id, inscription_id);
create index on finance.tarif_attribue (organisation_id, foyer_id);
create index on finance.tarif_attribue (organisation_id, tarif_id);
create index on finance.tarif_attribue (organisation_id, reduction_id);

-- Compteur de numérotation : une ligne par type de pièce et par exercice.
-- La ligne est verrouillée pendant l'émission : deux factures émises en même
-- temps ne peuvent pas recevoir le même numéro, et une émission annulée
-- (ROLLBACK) rend son numéro. D'où une suite sans trou.
create table finance.compteur_numerotation (
  organisation_id        uuid not null,
  type_piece             text not null check (type_piece in ('facture', 'avoir', 'titre_recette', 'remise_regie', 'remise_prelevement')),
  exercice_comptable_id  uuid not null,
  prefixe                text not null default '',
  dernier_numero         integer not null default 0 check (dernier_numero >= 0),
  updated_at             timestamptz not null default now(),
  primary key (organisation_id, type_piece, exercice_comptable_id),
  foreign key (organisation_id, exercice_comptable_id) references finance.exercice_comptable (organisation_id, id)
);
create index on finance.compteur_numerotation (organisation_id, exercice_comptable_id);

create table finance.facture (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  foyer_id               uuid not null,
  exercice_comptable_id  uuid not null,
  annee_scolaire_id      uuid,
  type                   text not null default 'facture' check (type in ('facture', 'avoir')),
  facture_origine_id     uuid,                    -- pour un avoir : la facture corrigée
  nature                 text not null default 'cotisation' check (nature in ('cotisation', 'location', 'autre')),
  statut                 text not null default 'brouillon' check (statut in ('brouillon', 'emise')),
  numero                 text,                    -- attribué à l'émission, jamais avant
  date_emission          date,
  date_limite_paiement   date,
  montant_total          numeric(12,2) not null default 0,  -- tenu à jour par déclencheur
  -- coordonnées du débiteur figées à l'émission (une facture ne change pas si l'adresse change)
  debiteur               jsonb,
  commentaire            text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organisation_id, id),
  check ((type = 'avoir') = (facture_origine_id is not null)),
  check (statut = 'brouillon' or (numero is not null and date_emission is not null and debiteur is not null)),
  check (statut = 'brouillon' or montant_total >= 0),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id),
  foreign key (organisation_id, exercice_comptable_id) references finance.exercice_comptable (organisation_id, id),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id),
  foreign key (organisation_id, facture_origine_id) references finance.facture (organisation_id, id)
);
comment on table finance.facture is 'Pièce comptable. Une fois émise (statut emise) elle n''est plus modifiable ni supprimable : on la corrige par un avoir.';
create unique index facture_numero_uq on finance.facture (organisation_id, numero) where numero is not null;
create index on finance.facture (organisation_id, foyer_id, date_emission);
create index on finance.facture (organisation_id, exercice_comptable_id);
create index on finance.facture (organisation_id, annee_scolaire_id);
create index on finance.facture (organisation_id, facture_origine_id);

create table finance.ligne_facture (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null,
  facture_id            uuid not null,
  ordre                 integer not null default 0,
  libelle               text not null,
  quantite              numeric(8,2) not null default 1 check (quantite > 0),
  prix_unitaire         numeric(12,2) not null,           -- négatif pour une réduction
  montant               numeric(12,2) generated always as (round(quantite * prix_unitaire, 2)) stored,
  inscription_id        uuid,
  tarif_attribue_id     uuid,
  compte_imputation_id  uuid,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, facture_id) references finance.facture (organisation_id, id) on delete cascade,
  foreign key (organisation_id, inscription_id) references pedagogie.inscription (organisation_id, id),
  foreign key (organisation_id, tarif_attribue_id) references finance.tarif_attribue (organisation_id, id),
  foreign key (organisation_id, compte_imputation_id) references finance.compte_imputation (organisation_id, id)
);
create index on finance.ligne_facture (organisation_id, facture_id);
create index on finance.ligne_facture (organisation_id, inscription_id);
create index on finance.ligne_facture (organisation_id, tarif_attribue_id);
create index on finance.ligne_facture (organisation_id, compte_imputation_id);

create table finance.echeance (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  facture_id       uuid not null,
  rang             smallint not null check (rang >= 1),
  date_echeance    date not null,
  montant          numeric(12,2) not null check (montant > 0),
  prelevee         boolean not null default false,  -- payée par prélèvement SEPA
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (facture_id, rang),
  foreign key (organisation_id, facture_id) references finance.facture (organisation_id, id) on delete cascade
);
create index on finance.echeance (organisation_id, date_echeance);

create table finance.mandat_sepa (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  foyer_id         uuid not null,
  rum              text not null,                  -- référence unique du mandat
  titulaire        text not null,
  -- IBAN : donnée sensible. Format vérifié ici ; chiffrement conseillé côté application.
  iban             text not null check (iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'),
  bic              text check (bic ~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$'),
  date_signature   date not null,
  type_sequence    text not null default 'FRST' check (type_sequence in ('FRST', 'RCUR', 'OOFF', 'FNAL')),
  statut           text not null default 'actif' check (statut in ('actif', 'revoque', 'expire')),
  date_revocation  date,
  fichier_id       uuid,                          -- mandat signé numérisé
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, rum),
  check (statut <> 'revoque' or date_revocation is not null),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id),
  foreign key (organisation_id, fichier_id) references socle.fichier (organisation_id, id)
);
create unique index mandat_sepa_un_actif on finance.mandat_sepa (foyer_id) where statut = 'actif';
create index on finance.mandat_sepa (organisation_id, foyer_id);
create index on finance.mandat_sepa (organisation_id, fichier_id);

create table finance.remise_prelevement (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  exercice_comptable_id  uuid not null,
  numero                 text,
  date_prelevement       date not null,
  statut                 text not null default 'preparation' check (statut in ('preparation', 'generee', 'envoyee', 'traitee')),
  montant_total          numeric(12,2) not null default 0 check (montant_total >= 0),
  fichier_id             uuid,                    -- fichier XML pain.008 envoyé à la banque
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, exercice_comptable_id) references finance.exercice_comptable (organisation_id, id),
  foreign key (organisation_id, fichier_id) references socle.fichier (organisation_id, id)
);
create unique index remise_prelevement_numero_uq on finance.remise_prelevement (organisation_id, numero) where numero is not null;
create index on finance.remise_prelevement (organisation_id, exercice_comptable_id);
create index on finance.remise_prelevement (organisation_id, fichier_id);

-- Régie publique : dépôt des encaissements au comptable public.
create table finance.remise_regie (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  exercice_comptable_id  uuid not null,
  numero                 text,
  date_remise            date not null,
  regisseur_id           uuid,                    -- personnel régisseur
  statut                 text not null default 'preparation' check (statut in ('preparation', 'deposee', 'validee')),
  montant_total          numeric(12,2) not null default 0 check (montant_total >= 0),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, exercice_comptable_id) references finance.exercice_comptable (organisation_id, id),
  foreign key (organisation_id, regisseur_id) references personnes.personnel (organisation_id, id)
);
create unique index remise_regie_numero_uq on finance.remise_regie (organisation_id, numero) where numero is not null;
create index on finance.remise_regie (organisation_id, exercice_comptable_id);
create index on finance.remise_regie (organisation_id, regisseur_id);

create table finance.titre_recette (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  facture_id             uuid not null,
  exercice_comptable_id  uuid not null,
  numero                 text not null,
  date_emission          date not null,
  montant                numeric(12,2) not null check (montant > 0),
  statut                 text not null default 'emis' check (statut in ('emis', 'transmis', 'recouvre', 'annule')),
  reference_tresor       text,                     -- référence retournée par le comptable public
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, numero),
  foreign key (organisation_id, facture_id) references finance.facture (organisation_id, id),
  foreign key (organisation_id, exercice_comptable_id) references finance.exercice_comptable (organisation_id, id)
);
create index on finance.titre_recette (organisation_id, facture_id);
create index on finance.titre_recette (organisation_id, exercice_comptable_id);

create table finance.reglement (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  foyer_id               uuid not null,
  mode                   text not null check (mode in ('especes', 'cheque', 'carte', 'virement', 'prelevement', 'paiement_en_ligne', 'cheque_vacances', 'pass_culture', 'autre')),
  montant                numeric(12,2) not null check (montant > 0),
  date_reglement         date not null,
  reference              text,                    -- n° de chèque, id de transaction...
  banque_id              uuid,                    -- liste_valeur "banque"
  tireur                 text,
  mandat_sepa_id         uuid,
  remise_prelevement_id  uuid,
  remise_regie_id        uuid,
  annule                 boolean not null default false,
  motif_annulation       text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organisation_id, id),
  check (mode <> 'prelevement' or mandat_sepa_id is not null),
  check (not annule or motif_annulation is not null),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id),
  foreign key (organisation_id, banque_id) references socle.liste_valeur (organisation_id, id),
  foreign key (organisation_id, mandat_sepa_id) references finance.mandat_sepa (organisation_id, id),
  foreign key (organisation_id, remise_prelevement_id) references finance.remise_prelevement (organisation_id, id),
  foreign key (organisation_id, remise_regie_id) references finance.remise_regie (organisation_id, id)
);
create index on finance.reglement (organisation_id, foyer_id, date_reglement);
create index on finance.reglement (organisation_id, banque_id);
create index on finance.reglement (organisation_id, mandat_sepa_id);
create index on finance.reglement (organisation_id, remise_prelevement_id);
create index on finance.reglement (organisation_id, remise_regie_id);

-- Ventilation d'un règlement sur une ou plusieurs factures (ou échéances).
create table finance.affectation_reglement (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  reglement_id     uuid not null,
  facture_id       uuid not null,
  echeance_id      uuid,
  montant          numeric(12,2) not null check (montant > 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, reglement_id) references finance.reglement (organisation_id, id) on delete cascade,
  foreign key (organisation_id, facture_id) references finance.facture (organisation_id, id),
  foreign key (organisation_id, echeance_id) references finance.echeance (organisation_id, id)
);
create index on finance.affectation_reglement (organisation_id, reglement_id);
create index on finance.affectation_reglement (organisation_id, facture_id);
create index on finance.affectation_reglement (organisation_id, echeance_id);

-- =============================================================================
-- 11. SUIVI DES ÉLÈVES (suite)
-- =============================================================================

create table suivi.absence (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null,
  inscription_cours_id  uuid not null,
  seance_id             uuid not null,
  justifiee             boolean not null default false,
  motif_id              uuid,                     -- liste_valeur "motif_absence"
  commentaire           text,
  retard_minutes        integer check (retard_minutes > 0),   -- renseigné = retard, pas absence
  saisie_par            uuid,
  notifiee_le           timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organisation_id, id),
  unique (inscription_cours_id, seance_id),
  foreign key (organisation_id, inscription_cours_id) references pedagogie.inscription_cours (organisation_id, id) on delete cascade,
  foreign key (organisation_id, seance_id) references pedagogie.seance (organisation_id, id),
  foreign key (organisation_id, motif_id) references socle.liste_valeur (organisation_id, id),
  foreign key (organisation_id, saisie_par) references socle.utilisateur (organisation_id, id)
);
create index on suivi.absence (organisation_id, seance_id);
create index on suivi.absence (organisation_id, motif_id);
create index on suivi.absence (organisation_id, saisie_par);
create index absence_a_notifier_idx on suivi.absence (organisation_id) where notifiee_le is null and justifiee = false;

create table suivi.evaluation (
  id                     uuid primary key default gen_random_uuid(),
  organisation_id        uuid not null,
  inscription_cours_id   uuid not null,
  critere_evaluation_id  uuid not null,
  periode                text not null default 'annuel',   -- trimestre 1, semestre 2, annuel...
  note                   numeric(6,2) check (note >= 0),
  valeur_texte           text,                    -- lettre, mention, acquis
  appreciation           text,
  saisie_par             uuid,
  date_evaluation        date not null default current_date,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organisation_id, id),
  unique (inscription_cours_id, critere_evaluation_id, periode),
  check (num_nonnulls(note, valeur_texte, appreciation) >= 1),
  foreign key (organisation_id, inscription_cours_id) references pedagogie.inscription_cours (organisation_id, id) on delete cascade,
  foreign key (organisation_id, critere_evaluation_id) references suivi.critere_evaluation (organisation_id, id),
  foreign key (organisation_id, saisie_par) references socle.utilisateur (organisation_id, id)
);
create index on suivi.evaluation (organisation_id, critere_evaluation_id);
create index on suivi.evaluation (organisation_id, saisie_par);

create table suivi.resultat_annuel (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null,
  inscription_cours_id  uuid not null,
  moyenne               numeric(6,2),
  decision              text check (decision in ('admis', 'admis_mention', 'maintenu', 'reoriente', 'non_evalue')),
  mention               text,
  cycle_suivant_id      uuid,
  classe_suivante_id    uuid,
  appreciation          text,
  valide_le             timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organisation_id, id),
  unique (inscription_cours_id),
  foreign key (organisation_id, inscription_cours_id) references pedagogie.inscription_cours (organisation_id, id) on delete cascade,
  foreign key (organisation_id, cycle_suivant_id) references pedagogie.cycle (organisation_id, id),
  foreign key (organisation_id, classe_suivante_id) references pedagogie.classe (organisation_id, id)
);
create index on suivi.resultat_annuel (organisation_id, cycle_suivant_id);
create index on suivi.resultat_annuel (organisation_id, classe_suivante_id);

create table suivi.bulletin (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  inscription_id     uuid not null,
  periode            text not null,
  fichier_id         uuid,                         -- PDF généré
  publie_le          timestamptz,                  -- visible sur le portail famille
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  unique (inscription_id, periode),
  foreign key (organisation_id, inscription_id) references pedagogie.inscription (organisation_id, id) on delete cascade,
  foreign key (organisation_id, fichier_id) references socle.fichier (organisation_id, id)
);
create index on suivi.bulletin (organisation_id, fichier_id);

create table suivi.repertoire (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null,
  inscription_cours_id  uuid not null,
  titre                 text not null,
  compositeur           text,
  date_execution        date,
  duree_secondes        integer check (duree_secondes > 0),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, inscription_cours_id) references pedagogie.inscription_cours (organisation_id, id) on delete cascade
);
create index on suivi.repertoire (organisation_id, inscription_cours_id);

create table suivi.diplome (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  cursus_id        uuid,
  code             text not null,                  -- CEM, DEM, DNOP...
  libelle          text not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, code),
  foreign key (organisation_id, cursus_id) references pedagogie.cursus (organisation_id, id)
);
create index on suivi.diplome (organisation_id, cursus_id);

create table suivi.uv (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  diplome_id       uuid not null,
  code             text not null,
  libelle          text not null,
  obligatoire      boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (diplome_id, code),
  foreign key (organisation_id, diplome_id) references suivi.diplome (organisation_id, id) on delete cascade
);

create table suivi.uv_acquise (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  eleve_id           uuid not null,
  uv_id              uuid not null,
  annee_scolaire_id  uuid,
  date_obtention     date not null,
  mention            text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  unique (eleve_id, uv_id),
  foreign key (organisation_id, eleve_id) references personnes.eleve (organisation_id, id),
  foreign key (organisation_id, uv_id) references suivi.uv (organisation_id, id),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id)
);
create index on suivi.uv_acquise (organisation_id, uv_id);
create index on suivi.uv_acquise (organisation_id, annee_scolaire_id);

create table suivi.examen (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  annee_scolaire_id  uuid not null,
  libelle            text not null,
  type               text not null default 'fin_cycle' check (type in ('fin_cycle', 'entree', 'passage', 'diplome', 'audition', 'autre')),
  diplome_id         uuid,
  date_debut         date,
  date_fin           date,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  check (date_fin is null or date_debut is null or date_fin >= date_debut),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id),
  foreign key (organisation_id, diplome_id) references suivi.diplome (organisation_id, id)
);
create index on suivi.examen (organisation_id, annee_scolaire_id);
create index on suivi.examen (organisation_id, diplome_id);

create table suivi.epreuve (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  examen_id        uuid not null,
  classe_id        uuid,
  cycle_id         uuid,
  uv_id            uuid,
  libelle          text not null,
  seance_id        uuid,                          -- créneau et salle au planning
  duree_passage_minutes integer check (duree_passage_minutes > 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, examen_id) references suivi.examen (organisation_id, id) on delete cascade,
  foreign key (organisation_id, classe_id) references pedagogie.classe (organisation_id, id),
  foreign key (organisation_id, cycle_id) references pedagogie.cycle (organisation_id, id),
  foreign key (organisation_id, uv_id) references suivi.uv (organisation_id, id),
  foreign key (organisation_id, seance_id) references pedagogie.seance (organisation_id, id)
);
create index on suivi.epreuve (organisation_id, examen_id);
create index on suivi.epreuve (organisation_id, classe_id);
create index on suivi.epreuve (organisation_id, cycle_id);
create index on suivi.epreuve (organisation_id, uv_id);
create index on suivi.epreuve (organisation_id, seance_id);

create table suivi.jury (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  epreuve_id       uuid not null,
  personne_id      uuid not null,                 -- juré interne ou extérieur
  role             text not null default 'membre' check (role in ('president', 'membre', 'accompagnateur')),
  indemnite        numeric(12,2) check (indemnite >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (epreuve_id, personne_id),
  foreign key (organisation_id, epreuve_id) references suivi.epreuve (organisation_id, id) on delete cascade,
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id)
);
create unique index jury_un_president on suivi.jury (epreuve_id) where role = 'president';
create index on suivi.jury (organisation_id, personne_id);

create table suivi.candidature (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  epreuve_id         uuid not null,
  eleve_id           uuid not null,
  ordre_passage      integer check (ordre_passage >= 1),
  heure_convocation  timestamptz,
  morceaux           jsonb not null default '[]'::jsonb check (jsonb_typeof(morceaux) = 'array'),
  note               numeric(6,2) check (note >= 0),
  decision           text check (decision in ('admis', 'admis_mention', 'ajourne', 'absent')),
  mention            text,
  appreciation_jury  text,
  convocation_envoyee_le timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  unique (epreuve_id, eleve_id),
  foreign key (organisation_id, epreuve_id) references suivi.epreuve (organisation_id, id) on delete cascade,
  foreign key (organisation_id, eleve_id) references personnes.eleve (organisation_id, id)
);
create unique index candidature_ordre_uq on suivi.candidature (epreuve_id, ordre_passage) where ordre_passage is not null;
create index on suivi.candidature (organisation_id, eleve_id);

-- =============================================================================
-- 12. RESSOURCES (suite) : matériel, prêts, médiathèque
-- =============================================================================

create table ressources.materiel (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null,
  site_id           uuid,
  salle_id          uuid,                          -- emplacement habituel
  code_barres       text,
  numero_inventaire text,
  libelle           text not null,                 -- ex. Violon 3/4
  categorie_id      uuid,                          -- liste_valeur "categorie_materiel"
  marque            text,
  modele            text,
  numero_serie      text,
  valeur_achat      numeric(12,2) check (valeur_achat >= 0),
  date_achat        date,
  louable           boolean not null default false,
  empruntable       boolean not null default false,
  etat              text not null default 'bon' check (etat in ('neuf', 'bon', 'usage', 'a_reparer', 'hors_service', 'reforme')),
  champs_perso      jsonb not null default '{}'::jsonb check (jsonb_typeof(champs_perso) = 'object'),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id),
  foreign key (organisation_id, salle_id) references ressources.salle (organisation_id, id),
  foreign key (organisation_id, categorie_id) references socle.liste_valeur (organisation_id, id)
);
create unique index materiel_code_barres_uq on ressources.materiel (organisation_id, code_barres) where code_barres is not null and deleted_at is null;
create unique index materiel_inventaire_uq on ressources.materiel (organisation_id, numero_inventaire) where numero_inventaire is not null and deleted_at is null;
create index on ressources.materiel (organisation_id, site_id);
create index on ressources.materiel (organisation_id, salle_id);
create index on ressources.materiel (organisation_id, categorie_id);

create table ressources.maintenance (
  id                       uuid primary key default gen_random_uuid(),
  organisation_id          uuid not null,
  materiel_id              uuid,
  salle_id                 uuid,
  libelle                  text not null,
  periodicite_mois         smallint check (periodicite_mois > 0),   -- entretien récurrent
  date_prevue              date not null,
  realisee                 boolean not null default false,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (organisation_id, id),
  check (num_nonnulls(materiel_id, salle_id) = 1),
  foreign key (organisation_id, materiel_id) references ressources.materiel (organisation_id, id) on delete cascade,
  foreign key (organisation_id, salle_id) references ressources.salle (organisation_id, id) on delete cascade
);
create index on ressources.maintenance (organisation_id, materiel_id);
create index on ressources.maintenance (organisation_id, salle_id);
create index maintenance_a_faire_idx on ressources.maintenance (organisation_id, date_prevue) where not realisee;

create table ressources.prestation (
  id                       uuid primary key default gen_random_uuid(),
  organisation_id          uuid not null,
  maintenance_id           uuid,
  materiel_id              uuid,
  salle_id                 uuid,
  prestataire_id           uuid,                   -- organisation_externe
  date_intervention        date not null,
  description              text not null,
  cout                     numeric(12,2) check (cout >= 0),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (organisation_id, id),
  check (num_nonnulls(materiel_id, salle_id) = 1),
  foreign key (organisation_id, maintenance_id) references ressources.maintenance (organisation_id, id),
  foreign key (organisation_id, materiel_id) references ressources.materiel (organisation_id, id),
  foreign key (organisation_id, salle_id) references ressources.salle (organisation_id, id),
  foreign key (organisation_id, prestataire_id) references personnes.organisation_externe (organisation_id, id)
);
create index on ressources.prestation (organisation_id, maintenance_id);
create index on ressources.prestation (organisation_id, materiel_id);
create index on ressources.prestation (organisation_id, salle_id);
create index on ressources.prestation (organisation_id, prestataire_id);

-- Prêt ou location d'un matériel (ou d'une salle). Un même matériel ne peut
-- pas être prêté deux fois sur des périodes qui se chevauchent.
create table ressources.pret (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  materiel_id        uuid,
  salle_id           uuid,
  emprunteur_id      uuid not null,               -- personne
  type               text not null default 'pret' check (type in ('pret', 'location')),
  date_debut         date not null,
  date_fin_prevue    date not null,
  date_retour        date,
  caution            numeric(12,2) check (caution >= 0),
  caution_restituee  boolean not null default false,
  etat_depart        text,
  etat_retour        text,
  facture_id         uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  check (num_nonnulls(materiel_id, salle_id) = 1),
  check (date_fin_prevue >= date_debut),
  check (date_retour is null or date_retour >= date_debut),
  foreign key (organisation_id, materiel_id) references ressources.materiel (organisation_id, id),
  foreign key (organisation_id, salle_id) references ressources.salle (organisation_id, id),
  foreign key (organisation_id, emprunteur_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, facture_id) references finance.facture (organisation_id, id),
  constraint pret_materiel_sans_chevauchement
    exclude using gist (materiel_id with =, daterange(date_debut, coalesce(date_retour, date_fin_prevue), '[]') with &&)
    where (materiel_id is not null)
);
create index on ressources.pret (organisation_id, materiel_id);
create index on ressources.pret (organisation_id, salle_id);
create index on ressources.pret (organisation_id, emprunteur_id);
create index on ressources.pret (organisation_id, facture_id);
create index pret_en_cours_idx on ressources.pret (organisation_id, date_fin_prevue) where date_retour is null;

create table ressources.artiste (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  nom              text not null,
  prenom           text,
  dates            text,                           -- ex. 1685-1750
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id)
);
create index on ressources.artiste (organisation_id, nom);

create table ressources.notice_media (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  type             text not null check (type in ('partition', 'livre', 'enregistrement', 'video', 'methode', 'autre')),
  titre            text not null,
  editeur          text,
  annee_edition    smallint check (annee_edition between 1400 and 2200),
  isbn_ismn        text,
  cote             text,
  formation        text,                            -- instrumentation
  niveau           text,
  resume           text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id)
);
create index notice_titre_trgm on ressources.notice_media using gin (lower(titre) gin_trgm_ops);
create index on ressources.notice_media (organisation_id, cote);

create table ressources.notice_artiste (
  organisation_id  uuid not null,
  notice_media_id  uuid not null,
  artiste_id       uuid not null,
  role             text not null default 'compositeur' check (role in ('compositeur', 'auteur', 'arrangeur', 'interprete', 'editeur_scientifique')),
  primary key (notice_media_id, artiste_id, role),
  foreign key (organisation_id, notice_media_id) references ressources.notice_media (organisation_id, id) on delete cascade,
  foreign key (organisation_id, artiste_id) references ressources.artiste (organisation_id, id)
);
create index on ressources.notice_artiste (organisation_id, artiste_id);

create table ressources.exemplaire (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null,
  notice_media_id   uuid not null,
  site_id           uuid,
  code_barres       text,
  etat              text not null default 'disponible' check (etat in ('disponible', 'abime', 'perdu', 'retire')),
  empruntable       boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, notice_media_id) references ressources.notice_media (organisation_id, id),
  foreign key (organisation_id, site_id) references socle.site (organisation_id, id)
);
create unique index exemplaire_code_barres_uq on ressources.exemplaire (organisation_id, code_barres) where code_barres is not null;
create index on ressources.exemplaire (organisation_id, notice_media_id);
create index on ressources.exemplaire (organisation_id, site_id);

create table ressources.emprunt_media (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  exemplaire_id      uuid not null,
  emprunteur_id      uuid not null,
  date_emprunt       date not null default current_date,
  date_retour_prevue date not null,
  date_retour        date,
  relances           smallint not null default 0 check (relances >= 0),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  check (date_retour_prevue >= date_emprunt),
  check (date_retour is null or date_retour >= date_emprunt),
  foreign key (organisation_id, exemplaire_id) references ressources.exemplaire (organisation_id, id),
  foreign key (organisation_id, emprunteur_id) references personnes.personne (organisation_id, id)
);
-- Un exemplaire ne peut être emprunté qu'une fois à la fois.
create unique index emprunt_en_cours_uq on ressources.emprunt_media (exemplaire_id) where date_retour is null;
create index on ressources.emprunt_media (organisation_id, emprunteur_id);
create index emprunt_retard_idx on ressources.emprunt_media (organisation_id, date_retour_prevue) where date_retour is null;

-- =============================================================================
-- 13. ÉCHANGES
-- =============================================================================

create table echanges.modele_document (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references socle.organisation (id),
  type             text not null check (type in ('courrier', 'email', 'sms', 'facture', 'avoir', 'certificat', 'carte', 'bulletin', 'convocation', 'attestation')),
  code             text not null,
  libelle          text not null,
  sujet            text,
  contenu          text not null,                  -- gabarit avec champs de fusion {{eleve.prenom}}
  actif            boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, code)
);

create table echanges.envoi (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null,
  canal               text not null check (canal in ('courrier', 'email', 'sms', 'notification')),
  modele_document_id  uuid,
  sujet               text,
  contenu             text,
  auteur_id           uuid,
  statut              text not null default 'brouillon' check (statut in ('brouillon', 'planifie', 'en_cours', 'envoye', 'echec')),
  planifie_le         timestamptz,
  envoye_le           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, modele_document_id) references echanges.modele_document (organisation_id, id),
  foreign key (organisation_id, auteur_id) references socle.utilisateur (organisation_id, id)
);
create index on echanges.envoi (organisation_id, created_at);
create index on echanges.envoi (organisation_id, modele_document_id);
create index on echanges.envoi (organisation_id, auteur_id);

create table echanges.destinataire_envoi (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  envoi_id         uuid not null,
  personne_id      uuid,
  foyer_id         uuid,
  adresse          text not null,                  -- e-mail, n° de mobile ou adresse postale utilisée
  statut           text not null default 'en_attente' check (statut in ('en_attente', 'envoye', 'delivre', 'ouvert', 'echec', 'rejete')),
  erreur           text,
  fichier_id       uuid,                           -- document personnalisé généré
  envoye_le        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organisation_id, id),
  check (num_nonnulls(personne_id, foyer_id) >= 1),
  foreign key (organisation_id, envoi_id) references echanges.envoi (organisation_id, id) on delete cascade,
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, foyer_id) references personnes.foyer (organisation_id, id),
  foreign key (organisation_id, fichier_id) references socle.fichier (organisation_id, id)
);
create index on echanges.destinataire_envoi (organisation_id, envoi_id);
create index on echanges.destinataire_envoi (organisation_id, personne_id);
create index on echanges.destinataire_envoi (organisation_id, foyer_id);
create index on echanges.destinataire_envoi (organisation_id, fichier_id);

create table echanges.espace_ent (
  id                 uuid primary key default gen_random_uuid(),
  organisation_id    uuid not null,
  annee_scolaire_id  uuid,
  type               text not null check (type in ('classe', 'cours', 'libre')),
  classe_id          uuid,
  cours_id           uuid,
  libelle            text not null,
  description        text,
  actif              boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (organisation_id, id),
  check (type <> 'classe' or classe_id is not null),
  check (type <> 'cours' or cours_id is not null),
  foreign key (organisation_id, annee_scolaire_id) references socle.annee_scolaire (organisation_id, id),
  foreign key (organisation_id, classe_id) references pedagogie.classe (organisation_id, id),
  foreign key (organisation_id, cours_id) references pedagogie.cours (organisation_id, id)
);
create index on echanges.espace_ent (organisation_id, annee_scolaire_id);
create index on echanges.espace_ent (organisation_id, classe_id);
create index on echanges.espace_ent (organisation_id, cours_id);

create table echanges.membre_espace (
  organisation_id  uuid not null,
  espace_ent_id    uuid not null,
  personne_id      uuid not null,
  role             text not null default 'membre' check (role in ('responsable', 'membre', 'lecteur')),
  created_at       timestamptz not null default now(),
  primary key (espace_ent_id, personne_id),
  foreign key (organisation_id, espace_ent_id) references echanges.espace_ent (organisation_id, id) on delete cascade,
  foreign key (organisation_id, personne_id) references personnes.personne (organisation_id, id)
);
create index on echanges.membre_espace (organisation_id, personne_id);

create table echanges.message (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  espace_ent_id    uuid not null,
  auteur_id        uuid not null,                   -- personne
  parent_id        uuid,                            -- réponse à un message
  contenu          text not null,
  fichier_id       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, espace_ent_id) references echanges.espace_ent (organisation_id, id) on delete cascade,
  foreign key (organisation_id, auteur_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, parent_id) references echanges.message (organisation_id, id),
  foreign key (organisation_id, fichier_id) references socle.fichier (organisation_id, id)
);
create index on echanges.message (organisation_id, espace_ent_id, created_at);
create index on echanges.message (organisation_id, auteur_id);
create index on echanges.message (organisation_id, parent_id);
create index on echanges.message (organisation_id, fichier_id);

create table echanges.exercice_ent (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null,
  espace_ent_id    uuid not null,
  auteur_id        uuid not null,
  titre            text not null,
  consigne         text,
  fichier_id       uuid,
  date_limite      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, espace_ent_id) references echanges.espace_ent (organisation_id, id) on delete cascade,
  foreign key (organisation_id, auteur_id) references personnes.personne (organisation_id, id),
  foreign key (organisation_id, fichier_id) references socle.fichier (organisation_id, id)
);
create index on echanges.exercice_ent (organisation_id, espace_ent_id);
create index on echanges.exercice_ent (organisation_id, auteur_id);
create index on echanges.exercice_ent (organisation_id, fichier_id);

create table echanges.rendu (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null,
  exercice_ent_id   uuid not null,
  eleve_id          uuid not null,
  fichier_id        uuid,
  commentaire       text,
  rendu_le          timestamptz not null default now(),
  correction        text,
  corrige_le        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organisation_id, id),
  unique (exercice_ent_id, eleve_id),
  foreign key (organisation_id, exercice_ent_id) references echanges.exercice_ent (organisation_id, id) on delete cascade,
  foreign key (organisation_id, eleve_id) references personnes.eleve (organisation_id, id),
  foreign key (organisation_id, fichier_id) references socle.fichier (organisation_id, id)
);
create index on echanges.rendu (organisation_id, eleve_id);
create index on echanges.rendu (organisation_id, fichier_id);

-- =============================================================================
-- 14. JOURNAL D'AUDIT
-- =============================================================================

-- Table en ajout seul : identifiant bigint (plus compact, ordre chronologique).
-- À fort volume, on pourra la partitionner par mois sans changer l'application.
create table audit.journal_audit (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null,
  schema_table     text not null,
  enregistrement_id uuid,
  operation        text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  anciennes_valeurs jsonb,
  nouvelles_valeurs jsonb,
  champs_modifies  text[],
  utilisateur_id   uuid,
  transaction_id   bigint not null default txid_current(),
  realise_le       timestamptz not null default now()
);
create index on audit.journal_audit (organisation_id, schema_table, enregistrement_id);
create index on audit.journal_audit (organisation_id, realise_le);
-- Index BRIN : minuscule, idéal pour une colonne qui croît avec le temps.
create index journal_audit_brin on audit.journal_audit using brin (realise_le);

-- SECURITY DEFINER : la fonction s'exécute avec les droits de son propriétaire,
-- ce qui permet d'écrire dans le journal sans donner ce droit à l'application.
create function audit.journaliser() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_champs text[];
begin
  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into v_champs
    from jsonb_each(v_new) n
    where n.key <> 'updated_at' and n.value is distinct from (v_old -> n.key);
    if v_champs is null then
      return null;                     -- rien de réel n'a changé : pas de trace
    end if;
  end if;

  insert into audit.journal_audit (organisation_id, schema_table, enregistrement_id, operation,
                                   anciennes_valeurs, nouvelles_valeurs, champs_modifies, utilisateur_id)
  values (coalesce(v_new ->> 'organisation_id', v_old ->> 'organisation_id')::uuid,
          tg_table_schema || '.' || tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id')::uuid,
          tg_op, v_old, v_new, v_champs,
          nullif(current_setting('app.utilisateur_id', true), '')::uuid);
  return null;
end $$;

-- =============================================================================
-- 15. RÈGLES MÉTIER FINANCIÈRES (déclencheurs)
-- =============================================================================

-- 15.1 Une facture émise est figée : ni modification, ni suppression.
create function finance.proteger_facture_emise() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.statut = 'emise' then
      raise exception 'La facture % est émise : elle ne peut pas être supprimée. Émettez un avoir.', old.numero
        using errcode = 'P0001';
    end if;
    return old;
  end if;

  if old.statut = 'emise' then
    if (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
      raise exception 'La facture % est émise : elle ne peut plus être modifiée. Émettez un avoir.', old.numero
        using errcode = 'P0001';
    end if;
  elsif new.statut = 'emise' and current_setting('app.emission_en_cours', true) is distinct from 'oui' then
    raise exception 'Une facture passe à l''état émis uniquement par finance.emettre_facture().'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger facture_protection
  before update or delete on finance.facture
  for each row execute function finance.proteger_facture_emise();

create trigger facture_creation_brouillon
  before insert on finance.facture
  for each row when (new.statut <> 'brouillon' or new.numero is not null)
  execute function finance.proteger_facture_emise();

-- 15.2 Les lignes d'une facture émise sont figées, et le total suit les lignes.
create function finance.controler_ligne_facture() returns trigger
language plpgsql
as $$
declare
  v_facture uuid := coalesce(new.facture_id, old.facture_id);
  v_statut  text;
begin
  -- FOR UPDATE verrouille la facture : pas d'émission pendant qu'on change ses lignes.
  select statut into v_statut from finance.facture where id = v_facture for update;
  if v_statut = 'emise' then
    raise exception 'Les lignes d''une facture émise ne peuvent pas être modifiées.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and new.facture_id <> old.facture_id then
    raise exception 'Une ligne ne change pas de facture.' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

create trigger ligne_facture_controle
  before insert or update or delete on finance.ligne_facture
  for each row execute function finance.controler_ligne_facture();

create function finance.recalculer_total_facture() returns trigger
language plpgsql
as $$
begin
  update finance.facture f
     set montant_total = coalesce((select sum(l.montant) from finance.ligne_facture l where l.facture_id = f.id), 0)
   where f.id = coalesce(new.facture_id, old.facture_id)
     and f.statut = 'brouillon';
  return null;
end $$;

create trigger ligne_facture_total
  after insert or update or delete on finance.ligne_facture
  for each row execute function finance.recalculer_total_facture();

-- 15.3 Émission : attribue le numéro suivant, sans trou, de façon atomique.
create function finance.emettre_facture(p_facture_id uuid) returns text
language plpgsql
as $$
declare
  f          finance.facture%rowtype;
  v_exercice finance.exercice_comptable%rowtype;
  v_compteur finance.compteur_numerotation%rowtype;
  v_numero   text;
  v_debiteur jsonb;
begin
  select * into f from finance.facture where id = p_facture_id for update;
  if not found then
    raise exception 'Facture % introuvable.', p_facture_id using errcode = 'P0002';
  end if;
  if f.statut <> 'brouillon' then
    raise exception 'La facture % est déjà émise.', f.numero using errcode = 'P0001';
  end if;
  if not exists (select 1 from finance.ligne_facture where facture_id = f.id) then
    raise exception 'Une facture sans ligne ne peut pas être émise.' using errcode = 'P0001';
  end if;
  if f.montant_total < 0 then
    raise exception 'Le total d''une pièce émise ne peut pas être négatif (utiliser un avoir).' using errcode = 'P0001';
  end if;

  select * into v_exercice from finance.exercice_comptable where id = f.exercice_comptable_id;
  if v_exercice.cloture then
    raise exception 'L''exercice % est clôturé.', v_exercice.libelle using errcode = 'P0001';
  end if;

  -- Incrément atomique du compteur : la ligne reste verrouillée jusqu'au COMMIT.
  insert into finance.compteur_numerotation as c (organisation_id, type_piece, exercice_comptable_id, prefixe, dernier_numero)
  values (f.organisation_id, f.type, f.exercice_comptable_id,
          case f.type when 'avoir' then 'AV' else 'FA' end || v_exercice.libelle || '-', 1)
  on conflict (organisation_id, type_piece, exercice_comptable_id)
  do update set dernier_numero = c.dernier_numero + 1, updated_at = now()
  returning * into v_compteur;

  v_numero := v_compteur.prefixe || lpad(v_compteur.dernier_numero::text, 6, '0');

  -- Coordonnées du foyer figées dans la pièce.
  select jsonb_build_object('libelle', fo.libelle, 'adresse_ligne1', fo.adresse_ligne1, 'adresse_ligne2', fo.adresse_ligne2,
                            'code_postal', fo.code_postal, 'ville', fo.ville)
    into v_debiteur
    from personnes.foyer fo where fo.id = f.foyer_id;

  perform set_config('app.emission_en_cours', 'oui', true);
  update finance.facture
     set statut = 'emise', numero = v_numero, date_emission = current_date, debiteur = v_debiteur
   where id = f.id;
  perform set_config('app.emission_en_cours', '', true);

  return v_numero;
end $$;
comment on function finance.emettre_facture(uuid) is 'Seul moyen d''émettre une facture ou un avoir : numérotation continue par établissement, type et exercice.';

-- 15.4 Un règlement ne peut pas être ventilé pour plus que son montant.
create function finance.controler_affectation() returns trigger
language plpgsql
as $$
declare
  v_montant  numeric(12,2);
  v_affecte  numeric(12,2);
begin
  select montant into v_montant from finance.reglement where id = new.reglement_id for update;
  select coalesce(sum(montant), 0) into v_affecte
    from finance.affectation_reglement
   where reglement_id = new.reglement_id and id <> new.id;
  if v_affecte + new.montant > v_montant then
    raise exception 'Ventilation (% €) supérieure au montant du règlement (% €).', v_affecte + new.montant, v_montant
      using errcode = 'P0001';
  end if;
  if new.echeance_id is not null and not exists (
       select 1 from finance.echeance e where e.id = new.echeance_id and e.facture_id = new.facture_id) then
    raise exception 'L''échéance n''appartient pas à la facture indiquée.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger affectation_reglement_controle
  before insert or update on finance.affectation_reglement
  for each row execute function finance.controler_affectation();

-- Vue pratique : reste à payer par facture.
create view finance.solde_facture with (security_invoker = true) as
select f.organisation_id,
       f.id as facture_id,
       f.numero,
       f.foyer_id,
       f.montant_total,
       coalesce(p.regle, 0)::numeric(12,2)                   as montant_regle,
       (f.montant_total - coalesce(p.regle, 0))::numeric(12,2) as reste_a_payer
  from finance.facture f
  left join lateral (
         select sum(a.montant) as regle
           from finance.affectation_reglement a
           join finance.reglement r on r.id = a.reglement_id
          where a.facture_id = f.id and not r.annule
       ) p on true
 where f.statut = 'emise' and f.type = 'facture';
comment on view finance.solde_facture is 'security_invoker : la vue respecte la RLS de la personne qui l''interroge.';

-- =============================================================================
-- 16. MISE EN PLACE AUTOMATIQUE : updated_at, RLS, audit
-- -----------------------------------------------------------------------------
-- Plutôt que de répéter le même code 80 fois (et risquer d'oublier une table),
-- une boucle parcourt le catalogue et applique les règles communes.
-- =============================================================================

do $$
declare
  t record;
begin
  -- 16.1 updated_at tenu à jour automatiquement
  for t in
    select c.table_schema, c.table_name
      from information_schema.columns c
      join information_schema.tables tb using (table_schema, table_name)
     where c.column_name = 'updated_at'
       and tb.table_type = 'BASE TABLE'
       and c.table_schema in ('socle', 'personnes', 'pedagogie', 'finance', 'suivi', 'ressources', 'echanges')
  loop
    execute format('create trigger maj_updated_at before update on %I.%I for each row execute function socle.maj_updated_at()',
                   t.table_schema, t.table_name);
  end loop;

  -- 16.2 Row Level Security sur chaque table qui porte organisation_id.
  --      FORCE : la règle s'applique même au propriétaire des tables.
  for t in
    select c.table_schema, c.table_name
      from information_schema.columns c
      join information_schema.tables tb using (table_schema, table_name)
     where c.column_name = 'organisation_id'
       and tb.table_type = 'BASE TABLE'
       and c.table_schema in ('socle', 'personnes', 'pedagogie', 'finance', 'suivi', 'ressources', 'echanges', 'audit')
  loop
    execute format('alter table %I.%I enable row level security', t.table_schema, t.table_name);
    execute format('alter table %I.%I force row level security', t.table_schema, t.table_name);
    execute format('create policy isolation_organisation on %I.%I
                      using (organisation_id = socle.organisation_courante())
                      with check (organisation_id = socle.organisation_courante())',
                   t.table_schema, t.table_name);
  end loop;
end $$;

-- L'organisation elle-même : on ne voit que la sienne.
alter table socle.organisation enable row level security;
alter table socle.organisation force row level security;
create policy isolation_organisation on socle.organisation
  using (id = socle.organisation_courante())
  with check (id = socle.organisation_courante());

-- 16.3 Audit sur les données sensibles : identité, notes, argent, droits.
do $$
declare
  t text;
begin
  foreach t in array array[
    'personnes.personne', 'personnes.foyer', 'personnes.membre_foyer', 'personnes.foyer_annee',
    'personnes.eleve', 'personnes.autorisation_annuelle',
    'socle.utilisateur', 'socle.attribution_role', 'socle.role_permission', 'socle.demande_modification',
    'pedagogie.inscription', 'pedagogie.inscription_cours',
    'suivi.evaluation', 'suivi.resultat_annuel', 'suivi.candidature', 'suivi.absence', 'suivi.uv_acquise',
    'finance.facture', 'finance.ligne_facture', 'finance.echeance', 'finance.reglement',
    'finance.affectation_reglement', 'finance.mandat_sepa', 'finance.tarif_attribue', 'finance.titre_recette'
  ] loop
    execute format('create trigger journal_audit after insert or update or delete on %s for each row execute function audit.journaliser()', t);
  end loop;
end $$;

-- =============================================================================
-- 17. RÔLES ET DROITS
-- -----------------------------------------------------------------------------
-- scolarite_app : rôle avec lequel l'API NestJS se connecte. Il n'est pas
-- propriétaire des tables, n'a aucun droit de structure (CREATE, DROP, ALTER)
-- et ne peut pas écrire dans le journal d'audit ni le modifier.
-- Les rôles sont créés s'ils n'existent pas (ils sont communs au serveur).
-- =============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'scolarite_app') then
    create role scolarite_app nologin;   -- un utilisateur LOGIN en héritera
  end if;
  if not exists (select 1 from pg_roles where rolname = 'scolarite_lecture') then
    create role scolarite_lecture nologin;   -- exports, statistiques, support
  end if;
end $$;

grant usage on schema socle, personnes, pedagogie, finance, suivi, ressources, echanges to scolarite_app, scolarite_lecture;
grant usage on schema audit to scolarite_app, scolarite_lecture;

grant select, insert, update, delete on all tables in schema socle, personnes, pedagogie, finance, suivi, ressources, echanges to scolarite_app;
grant select on all tables in schema socle, personnes, pedagogie, finance, suivi, ressources, echanges to scolarite_lecture;

-- Tables de référence communes : lecture seule pour l'application.
revoke insert, update, delete on socle.profil, socle.permission from scolarite_app;
-- Le compteur ne s'écrit que via emettre_facture (qui tourne avec les droits de l'appelant,
-- donc l'application garde le droit d'écriture, mais aucune suppression).
revoke delete on finance.compteur_numerotation from scolarite_app;
-- Le journal : lecture seule (il est écrit par le déclencheur SECURITY DEFINER).
grant select on audit.journal_audit to scolarite_app, scolarite_lecture;

grant execute on all functions in schema socle, finance to scolarite_app;

-- =============================================================================
-- 18. DONNÉES DE RÉFÉRENCE (communes à tous les établissements)
-- =============================================================================

insert into socle.profil (code, libelle, modules, vocabulaire) values
  ('artistique', 'Enseignement artistique',
   '["pedagogie", "facturation", "plannings", "extranets", "examens", "parc_materiel", "salles", "mediatheque", "ent", "communication"]',
   '{"classe": "classe", "cycle": "cycle", "eleve": "élève", "enseignant": "professeur"}'),
  ('hors_contrat', 'École hors contrat',
   '["pedagogie", "facturation", "plannings", "extranets", "salles", "ent", "communication"]',
   '{"classe": "atelier", "cycle": "niveau", "eleve": "élève", "enseignant": "enseignant"}');

insert into socle.permission (code, libelle, module) values
  ('personnes.lire',        'Consulter les fiches',                     'personnes'),
  ('personnes.modifier',    'Créer et modifier les fiches',             'personnes'),
  ('inscriptions.gerer',    'Gérer les inscriptions',                   'pedagogie'),
  ('pedagogie.parametrer',  'Paramétrer départements, cycles, classes', 'pedagogie'),
  ('plannings.gerer',       'Gérer cours, séances et salles',           'plannings'),
  ('evaluations.saisir',    'Saisir absences et évaluations',           'suivi'),
  ('examens.gerer',         'Organiser les examens',                    'suivi'),
  ('facturation.lire',      'Consulter factures et règlements',         'finance'),
  ('facturation.emettre',   'Émettre factures et avoirs',               'finance'),
  ('reglements.saisir',     'Saisir les règlements',                    'finance'),
  ('regie.gerer',           'Remises en régie et titres de recette',    'finance'),
  ('validations.traiter',   'Traiter le sas de validation',             'socle'),
  ('communication.envoyer', 'Envoyer courriers, e-mails et SMS',        'echanges'),
  ('materiel.gerer',        'Gérer le parc matériel et les prêts',      'ressources'),
  ('mediatheque.gerer',     'Gérer la médiathèque',                     'ressources'),
  ('administration',        'Comptes, rôles et paramètres',             'socle');

commit;

-- Après la migration, vérifier rapidement :
--   select count(*) from information_schema.tables
--    where table_schema in ('socle','personnes','pedagogie','finance','suivi','ressources','echanges','audit');
