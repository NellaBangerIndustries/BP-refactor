-- =============================================================================
--  Migration 0012 : département de l'élève
-- -----------------------------------------------------------------------------
--  Un élève peut être attribué à un département (Cordes, Vents…), choisi sur sa
--  fiche. Pour les élèves existants, il est repris de leur discipline dominante.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table personnes.eleve
  add column departement_id uuid,
  add constraint eleve_departement_fk foreign key (organisation_id, departement_id)
      references pedagogie.departement (organisation_id, id);
create index on personnes.eleve (organisation_id, departement_id);
comment on column personnes.eleve.departement_id is 'Département auquel l''élève est rattaché ; indépendant de ses cours, qui peuvent relever d''autres départements.';

-- Tous les établissements : la règle FORCE est levée le temps de la transaction (voir 0008).
alter table personnes.eleve no force row level security;
alter table pedagogie.classe no force row level security;
alter table audit.journal_audit no force row level security;

update personnes.eleve e
   set departement_id = c.departement_id
  from pedagogie.classe c
 where c.organisation_id = e.organisation_id and c.id = e.dominante_classe_id;

alter table personnes.eleve force row level security;
alter table pedagogie.classe force row level security;
alter table audit.journal_audit force row level security;

commit;
