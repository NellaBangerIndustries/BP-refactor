-- =============================================================================
--  Migration 0013 : une période d'activité pour plusieurs sites
-- -----------------------------------------------------------------------------
--  site_id (un site, ou NULL = tous) devient site_ids (un ou plusieurs sites, ou
--  NULL = tous). Les périodes existantes gardent exactement le même effet.
--  Un tableau n'a pas de clé étrangère : deux déclencheurs tiennent ce rôle.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table socle.periode_activite
  add column site_ids uuid[],
  add constraint periode_activite_sites_non_vide check (cardinality(site_ids) > 0);

-- Tous les établissements : la règle FORCE est levée le temps de la transaction (voir 0008).
alter table socle.periode_activite no force row level security;
alter table audit.journal_audit no force row level security;
update socle.periode_activite set site_ids = array[site_id] where site_id is not null;
alter table socle.periode_activite force row level security;
alter table audit.journal_audit force row level security;

alter table socle.periode_activite drop column site_id;
create index on socle.periode_activite using gin (site_ids);
comment on column socle.periode_activite.site_ids is 'Sites concernés ; NULL = tous les sites, y compris ceux créés plus tard.';

create function socle.periode_activite_sites() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  -- Sans doublon, et seulement des sites de l'établissement.
  new.site_ids := array(select distinct x from unnest(new.site_ids) x order by x);
  if exists (select 1 from unnest(new.site_ids) x
              where not exists (select 1 from socle.site s where s.id = x and s.organisation_id = new.organisation_id)) then
    raise exception 'Un des sites choisis n''existe pas dans cet établissement.';
  end if;
  return new;
end $$;
create trigger periode_activite_sites before insert or update of site_ids on socle.periode_activite
  for each row when (new.site_ids is not null and cardinality(new.site_ids) > 0) execute function socle.periode_activite_sites();

create function socle.site_utilise_par_periode() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from socle.periode_activite p where p.organisation_id = old.organisation_id and p.site_ids @> array[old.id]) then
    raise exception 'Suppression impossible : des périodes d''activité concernent ce site.';
  end if;
  return old;
end $$;
create trigger site_utilise_par_periode before delete on socle.site
  for each row execute function socle.site_utilise_par_periode();

commit;
