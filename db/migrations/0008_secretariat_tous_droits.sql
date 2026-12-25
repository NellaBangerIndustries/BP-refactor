-- =============================================================================
--  Migration 0008 : le secrétariat modifie tout dans son établissement
-- -----------------------------------------------------------------------------
--  « administration » couvrait à la fois les comptes et les paramètres de
--  l'établissement. Elle est scindée :
--   - etablissement.parametrer (nouvelle) : informations de l'établissement,
--     sites, années scolaires, calendrier, jours fermés, listes, communes, zones
--     tarifaires, pièces requises ;
--   - administration : comptes, rôles et journal d'audit seulement.
--  Le rôle livré « secretariat » reçoit toutes les permissions sauf
--  administration, dans chaque établissement ; « administration » reçoit la
--  nouvelle permission. Les rôles créés par les établissements ne changent pas.
--  Rappel : un compte (socle.utilisateur) appartient à un seul établissement,
--  pour toujours ; la RLS l'empêche de lire ou d'écrire ailleurs.
-- =============================================================================

\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

insert into socle.permission (code, libelle, module) values
  ('etablissement.parametrer', 'Paramétrer l''établissement : informations, sites, années, calendrier, listes', 'socle');
update socle.permission set libelle = 'Comptes, rôles et journal d''audit' where code = 'administration';

-- Rôles livrés de tous les établissements : la règle FORCE est levée le temps de cette
-- transaction (le propriétaire des tables y est soumis sinon), puis rétablie. Le journal
-- d'audit aussi : chaque droit ajouté y est tracé, avec l'établissement de son rôle.
alter table socle.role no force row level security;
alter table socle.role_permission no force row level security;
alter table audit.journal_audit no force row level security;

insert into socle.role_permission (organisation_id, role_id, permission_code)
select r.organisation_id, r.id, 'etablissement.parametrer'
  from socle.role r
 where r.code = 'administration' and r.systeme
on conflict do nothing;

insert into socle.role_permission (organisation_id, role_id, permission_code)
select r.organisation_id, r.id, p.code
  from socle.role r
 cross join socle.permission p
 where r.code = 'secretariat' and r.systeme and p.code <> 'administration'
on conflict do nothing;

alter table socle.role force row level security;
alter table socle.role_permission force row level security;
alter table audit.journal_audit force row level security;

commit;
