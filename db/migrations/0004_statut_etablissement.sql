-- =============================================================================
--  Migration 0004 : statut public ou privé des établissements
-- -----------------------------------------------------------------------------
--  type_structure reste la seule source : un établissement public est rattaché à
--  une collectivité (commune, intercommunalité, communauté d'agglomération,
--  métropole) ou est un établissement public autonome ; association, société et
--  autre sont privés. La colonne statut en est déduite par la base : les deux ne
--  peuvent pas se contredire.
-- =============================================================================

\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table socle.organisation drop constraint organisation_type_structure_check;
alter table socle.organisation add constraint organisation_type_structure_check check (type_structure in (
  'commune', 'intercommunalite', 'communaute_agglomeration', 'metropole', 'etablissement_public',
  'association', 'societe', 'autre'));

alter table socle.organisation add column statut text not null generated always as (
  case when type_structure in ('association', 'societe', 'autre') then 'prive' else 'public' end) stored;

comment on column socle.organisation.type_structure is
  'Public : commune, intercommunalite, communaute_agglomeration, metropole (collectivité de rattachement) ou etablissement_public. Privé : association, societe, autre.';
comment on column socle.organisation.statut is 'public ou prive, déduit de type_structure.';

commit;
