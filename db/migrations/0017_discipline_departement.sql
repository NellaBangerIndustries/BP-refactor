-- =============================================================================
--  Migration 0017 : discipline d'un département (musique, danse, théâtre)
-- -----------------------------------------------------------------------------
--  Sert aux statistiques. Préremplie quand le nom du département ne laisse pas de
--  doute ; sinon laissée vide, à choisir sur la fiche du département.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table pedagogie.departement
  add column discipline text check (discipline in ('musique', 'danse', 'theatre', 'autre'));
comment on column pedagogie.departement.discipline is 'Grande discipline artistique, pour les statistiques. NULL = à préciser.';

-- Tous les établissements : la règle FORCE est levée le temps de la transaction (voir 0008).
alter table pedagogie.departement no force row level security;

update pedagogie.departement
   set discipline = case
     when libelle ~* '(danse|ballet|chorégraph)' then 'danse'
     when libelle ~* '(théâtre|theatre|dramatique)' then 'theatre'
     when libelle ~* '(musi|\mcordes?\M|\mvents?\M|\mbois\M|cuivres?|claviers?|percussion|piano|instrument|\mchant\M|\mvoix\M|vocal|jazz|orchestre|pratiques? collectives?)' then 'musique'
   end;

alter table pedagogie.departement force row level security;

commit;
