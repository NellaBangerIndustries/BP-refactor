-- =============================================================================
--  Tests de la migration 0004 (statut public ou privé des établissements),
--  avec le rôle de l'API. Lancés par pnpm db:test. Tout est annulé à la fin.
-- =============================================================================
\set ON_ERROR_STOP on
\pset footer off

begin;
set local role scolarite_app;

create function pg_temp.verifier(p_type text, p_statut_attendu text) returns void
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
  v_statut text;
begin
  perform set_config('app.organisation_id', v_id::text, true);
  insert into socle.organisation (id, profil_id, nom, type_structure)
  select v_id, id, 'Établissement ' || p_type, p_type from socle.profil where code = 'artistique'
  returning statut into v_statut;
  if v_statut is distinct from p_statut_attendu then
    raise exception 'ÉCHEC : % donne le statut %, attendu %', p_type, v_statut, p_statut_attendu;
  end if;
  raise notice 'OK % : %', p_type, v_statut;
end $$;

\echo '--- 1. Statut déduit du type de structure'
select pg_temp.verifier('commune', 'public');
select pg_temp.verifier('intercommunalite', 'public');
select pg_temp.verifier('communaute_agglomeration', 'public');
select pg_temp.verifier('metropole', 'public');
select pg_temp.verifier('etablissement_public', 'public');
select pg_temp.verifier('association', 'prive');
select pg_temp.verifier('societe', 'prive');
select pg_temp.verifier('autre', 'prive');

\echo '--- 2. Le statut ne se saisit pas, un type inconnu est refusé'
do $$
declare v_id uuid := current_setting('app.organisation_id')::uuid;
begin
  begin
    update socle.organisation set statut = 'prive' where id = v_id;
    raise exception 'ÉCHEC : statut modifiable';
  exception when generated_always then raise notice 'OK (refus attendu) statut saisi : %', sqlerrm;
  end;
  begin
    update socle.organisation set type_structure = 'departement' where id = v_id;
    raise exception 'ÉCHEC : type inconnu accepté';
  exception when check_violation then raise notice 'OK (refus attendu) type inconnu : %', sqlerrm;
  end;
  update socle.organisation set type_structure = 'metropole' where id = v_id;
  if (select statut from socle.organisation where id = v_id) <> 'public' then
    raise exception 'ÉCHEC : statut non recalculé';
  end if;
  raise notice 'OK statut recalculé après changement de type';
end $$;

rollback;
\echo 'Tests 0004 : tout est passé.'
