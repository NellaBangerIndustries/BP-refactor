-- =============================================================================
--  Tests de la migration 0005 (numéro d'élève automatique AANNNNN), avec le
--  rôle de l'API. Lancés par pnpm db:test. Tout est annulé à la fin.
-- =============================================================================
\set ON_ERROR_STOP on
\pset footer off

begin;
set local role scolarite_app;

select set_config('app.organisation_id', 'eeeeeeee-0000-0000-0000-000000000005', true);
insert into socle.organisation (id, profil_id, nom, type_structure)
select 'eeeeeeee-0000-0000-0000-000000000005', id, 'Établissement E', 'association' from socle.profil where code = 'artistique';
insert into personnes.personne (id, organisation_id, nom, prenom)
select ('eeeeeeee-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'eeeeeeee-0000-0000-0000-000000000005', 'Élève', 'n° ' || i
  from generate_series(1, 8) i;

\echo '--- 1. Année scolaire de l''inscription + rang ; numéro saisi gardé ; numéro pris sauté'
-- 1 et 2 : 2026-2027 (septembre, puis juillet suivant) ; 3 : saisi ; 4 : saisi dans la suite ;
-- 5 : vide (blancs) en 2026-2027 ; 6 : 2027-2028 (août = nouvelle année).
insert into personnes.eleve (organisation_id, personne_id, date_premiere_inscription) values
  ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000001', '2026-09-14'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000002', '2027-07-01');
insert into personnes.eleve (organisation_id, personne_id, numero_eleve) values
  ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000003', 'ANCIEN-42'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000004', '2600003');
insert into personnes.eleve (organisation_id, personne_id, numero_eleve, date_premiere_inscription) values
  ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000005', '  ', '2026-11-02'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000006', null, '2027-08-20');
do $$
declare v text;
begin
  select string_agg(numero_eleve, ',' order by personne_id) into v from personnes.eleve;
  if v <> '2600001,2600002,ANCIEN-42,2600003,2600004,2700001' then raise exception 'ÉCHEC : numéros obtenus %', v; end if;
  raise notice 'OK : %', v;
end $$;

\echo '--- 2. Sans date de première inscription : l''année scolaire en cours'
insert into personnes.eleve (organisation_id, personne_id)
values ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000007');
do $$
declare
  v_jour  date := (now() at time zone 'Europe/Paris')::date;
  v_annee int := extract(year from v_jour)::int - case when extract(month from v_jour) >= 8 then 0 else 1 end;
  v       text := (select numero_eleve from personnes.eleve where personne_id = 'eeeeeeee-0000-0000-0000-000000000007');
begin
  if left(v, 2) <> lpad((v_annee % 100)::text, 2, '0') or length(v) <> 7 then
    raise exception 'ÉCHEC : % pour l''année scolaire %', v, v_annee;
  end if;
  raise notice 'OK : % (année scolaire %)', v, v_annee;
end $$;

\echo '--- 3. Plus de 99999 dans une année : refus, pas de numéro à 8 chiffres'
update personnes.compteur_eleve set dernier_numero = 99999 where annee = 2026;
do $$
begin
  begin
    insert into personnes.eleve (organisation_id, personne_id, date_premiere_inscription)
    values ('eeeeeeee-0000-0000-0000-000000000005', 'eeeeeeee-0000-0000-0000-000000000008', '2026-10-01');
    raise exception 'ÉCHEC : 100000e élève de l''année accepté';
  exception when check_violation then raise notice 'OK (refus attendu) suite épuisée : %', sqlerrm;
  end;
end $$;

\echo '--- 4. Autre établissement : sa propre suite, compteurs cloisonnés'
select set_config('app.organisation_id', 'eeeeeeee-0000-0000-0000-0000000000f5', true);
insert into socle.organisation (id, profil_id, nom, type_structure)
select 'eeeeeeee-0000-0000-0000-0000000000f5', id, 'Établissement F', 'association' from socle.profil where code = 'artistique';
insert into personnes.personne (id, organisation_id, nom, prenom)
values ('eeeeeeee-0000-0000-0000-0000000000f6', 'eeeeeeee-0000-0000-0000-0000000000f5', 'Autre', 'Élève');
insert into personnes.eleve (organisation_id, personne_id, date_premiere_inscription)
values ('eeeeeeee-0000-0000-0000-0000000000f5', 'eeeeeeee-0000-0000-0000-0000000000f6', '2026-09-14');
do $$
begin
  if (select numero_eleve from personnes.eleve) <> '2600001' then raise exception 'ÉCHEC : la suite n''est pas propre à l''établissement'; end if;
  if (select count(*) from personnes.compteur_eleve) <> 1 then raise exception 'ÉCHEC : compteur d''un autre établissement visible'; end if;
  raise notice 'OK : suite propre à chaque établissement, compteurs cloisonnés';
end $$;

rollback;
\echo 'Tests 0005 : tout est passé.'
