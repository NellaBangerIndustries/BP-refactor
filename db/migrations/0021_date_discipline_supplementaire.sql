-- =============================================================================
--  Migration 0021 : date de début de chaque discipline supplémentaire
-- -----------------------------------------------------------------------------
--  Une discipline ajoutée en cours d'année se paie au prorata des trimestres.
--  Le nombre devient une liste de dates, une par discipline ; NULL = depuis
--  l'inscription (cas des disciplines déjà saisies).
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table finance.situation_tarifaire add column supplements date[] not null default '{}';

-- Tous les établissements : la règle FORCE est levée le temps de la transaction (voir 0008).
alter table finance.situation_tarifaire no force row level security;
alter table audit.journal_audit no force row level security;
update finance.situation_tarifaire set supplements = array_fill(null::date, array[disciplines_sup::int]) where disciplines_sup > 0;
alter table finance.situation_tarifaire force row level security;
alter table audit.journal_audit force row level security;

-- Supprime aussi situation_tarifaire_supplement, qui porte sur cette colonne.
alter table finance.situation_tarifaire
  drop column disciplines_sup,
  add constraint situation_tarifaire_supplements check (cardinality(supplements) <= 5 and (cardinality(supplements) = 0 or formule in ('parcours', 'chamd')));
comment on column finance.situation_tarifaire.supplements is 'Une date de début par discipline supplémentaire ; NULL = depuis l''inscription.';

commit;
