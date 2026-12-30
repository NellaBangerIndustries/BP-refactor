-- =============================================================================
--  Migration 0018 : l'appel
-- -----------------------------------------------------------------------------
--  - seance.appel_le / appel_par : sans elles, « aucun absent » et « appel pas
--    encore fait » seraient indiscernables.
--  - Rôle livré « enseignant », dans chaque établissement : saisir l'appel de ses
--    propres séances. Il ne donne ni les fiches des personnes, ni la facturation.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table pedagogie.seance
  add column appel_le  timestamptz,
  add column appel_par uuid,
  add constraint seance_appel_par_fkey foreign key (organisation_id, appel_par) references socle.utilisateur (organisation_id, id),
  add constraint seance_appel_coherent check (appel_par is null or appel_le is not null);
create index on pedagogie.seance (organisation_id, appel_par);
comment on column pedagogie.seance.appel_le is 'Dernière validation de l''appel ; NULL = appel pas encore fait.';
comment on column pedagogie.seance.appel_par is 'Compte qui a validé l''appel ; NULL pour un super administrateur.';

-- Tous les établissements : la règle FORCE est levée le temps de la transaction (voir 0008).
alter table socle.organisation no force row level security;
alter table socle.role no force row level security;
alter table socle.role_permission no force row level security;
alter table audit.journal_audit no force row level security;

insert into socle.role (organisation_id, code, libelle, systeme)
select o.id, 'enseignant', 'Enseignant', true from socle.organisation o
on conflict (organisation_id, code) do nothing;

-- Un rôle « enseignant » créé par l'établissement lui-même (systeme = false) garde ses droits.
insert into socle.role_permission (organisation_id, role_id, permission_code)
select r.organisation_id, r.id, 'evaluations.saisir' from socle.role r where r.code = 'enseignant' and r.systeme
on conflict do nothing;

alter table socle.organisation force row level security;
alter table socle.role force row level security;
alter table socle.role_permission force row level security;
alter table audit.journal_audit force row level security;

commit;
