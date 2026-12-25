-- =============================================================================
--  Migration 0007 : académie de l'établissement
-- -----------------------------------------------------------------------------
--  Sert au calendrier scolaire : à la création d'une année, l'API retire les
--  vacances de cette académie pour en faire les périodes d'activité.
--  Noms exacts du jeu « fr-en-calendrier-scolaire » de l'Éducation nationale
--  (champ location) : si le ministère en ajoute ou en renomme, une migration met
--  cette liste à jour.
-- =============================================================================

\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table socle.organisation add column academie text check (academie in (
  'Aix-Marseille', 'Amiens', 'Besançon', 'Bordeaux', 'Clermont-Ferrand', 'Corse', 'Créteil', 'Dijon',
  'Grenoble', 'Guadeloupe', 'Guyane', 'Lille', 'Limoges', 'Lyon', 'Martinique', 'Mayotte', 'Montpellier',
  'Nancy-Metz', 'Nantes', 'Nice', 'Normandie', 'Nouvelle Calédonie', 'Orléans-Tours', 'Paris', 'Poitiers',
  'Polynésie', 'Reims', 'Rennes', 'Réunion', 'Saint Pierre et Miquelon', 'Strasbourg', 'Toulouse',
  'Versailles', 'Wallis et Futuna'));
comment on column socle.organisation.academie is
  'Académie (calendrier scolaire de l''Éducation nationale) : ses vacances sont retirées des périodes d''activité de chaque nouvelle année.';

commit;
