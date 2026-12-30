-- =============================================================================
--  Migration 0020 : grille tarifaire et situation de chaque élève
-- -----------------------------------------------------------------------------
--  La grille d'une année est rangée dans les tables existantes (barème, tranches,
--  tarifs, montants, réductions), sous des codes qui commencent par GRILLE_.
--  - finance.reduction.sens : un pourcentage peut aussi être une majoration.
--  - finance.zone_tarif.hors_territoire : ses habitants paient la majoration.
--  - finance.situation_tarifaire : ce que le secrétariat choisit pour une
--    inscription. Le montant n'est pas stocké : il est calculé (src/tarifs).
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table finance.reduction add column sens text not null default 'reduction' check (sens in ('reduction', 'majoration'));
alter table finance.zone_tarif add column hors_territoire boolean not null default false;
comment on column finance.zone_tarif.hors_territoire is 'Communes hors de la collectivité : majoration de la grille tarifaire.';

-- Zone « extérieur » du jeu de démonstration (règle FORCE levée le temps de la transaction, voir 0008).
alter table finance.zone_tarif no force row level security;
update finance.zone_tarif set hors_territoire = true where code = 'EXTERIEUR';
alter table finance.zone_tarif force row level security;

create table finance.situation_tarifaire (
  id                    uuid primary key default gen_random_uuid(),
  organisation_id       uuid not null,
  inscription_id        uuid not null,
  formule               text not null check (formule in ('initiation', 'parcours', 'atelier', 'inclusif', 'chamd')),
  disciplines_sup       smallint not null default 0 check (disciplines_sup between 0 and 5),
  location              boolean not null default false,
  trajet                boolean not null default false,
  premiere_inscription  boolean,
  mdph_vue_le           date,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organisation_id, id),
  unique (inscription_id),
  constraint situation_tarifaire_supplement check (disciplines_sup = 0 or formule in ('parcours', 'chamd')),
  constraint situation_tarifaire_mdph check (mdph_vue_le is null or formule = 'inclusif'),
  foreign key (organisation_id, inscription_id) references pedagogie.inscription (organisation_id, id) on delete cascade
);
create index on finance.situation_tarifaire (organisation_id, inscription_id);
comment on column finance.situation_tarifaire.trajet is 'Tous ses cours sont dans une commune à plus de 10 km de son domicile.';
comment on column finance.situation_tarifaire.premiere_inscription is 'NULL = déduit des inscriptions précédentes.';
comment on column finance.situation_tarifaire.mdph_vue_le is 'Date à laquelle l''attestation a été présentée. Le document n''est pas conservé (donnée de santé).';

create trigger maj_updated_at before update on finance.situation_tarifaire for each row execute function socle.maj_updated_at();
create trigger journal_audit after insert or update or delete on finance.situation_tarifaire for each row execute function audit.journaliser();
alter table finance.situation_tarifaire enable row level security;
alter table finance.situation_tarifaire force row level security;
create policy isolation_organisation on finance.situation_tarifaire
  using (organisation_id = socle.organisation_courante()) with check (organisation_id = socle.organisation_courante());
grant select, insert, update, delete on finance.situation_tarifaire to scolarite_app;
grant select on finance.situation_tarifaire to scolarite_lecture;

commit;
