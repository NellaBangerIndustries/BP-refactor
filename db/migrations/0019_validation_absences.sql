-- =============================================================================
--  Migration 0019 : le secrétariat valide les absences
-- -----------------------------------------------------------------------------
--  Une absence saisie à l'appel est visible du personnel tout de suite, et de
--  l'élève le lendemain ou dès sa validation. La valider prévient la famille par
--  e-mail (notifiee_le, déjà présente, n'est remplie que si un message est parti).
--  Les absences déjà en base sont réputées validées : aucun e-mail pour le passé.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table suivi.absence
  add column validee_le  timestamptz,
  add column validee_par uuid,
  add constraint absence_validee_par_fkey foreign key (organisation_id, validee_par) references socle.utilisateur (organisation_id, id),
  add constraint absence_validation_coherente check (validee_par is null or validee_le is not null);
create index on suivi.absence (organisation_id, validee_par);
create index absence_a_valider_idx on suivi.absence (organisation_id) where validee_le is null;
comment on column suivi.absence.validee_le is 'Validation par le secrétariat ; NULL = pas encore relue.';

-- Tous les établissements : la règle FORCE est levée le temps de la transaction (voir 0008).
alter table suivi.absence no force row level security;
alter table audit.journal_audit no force row level security;
update suivi.absence set validee_le = created_at;
alter table suivi.absence force row level security;
alter table audit.journal_audit force row level security;

commit;
