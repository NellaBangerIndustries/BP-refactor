-- =============================================================================
--  Tests de la migration 0006 (jours fériés ajoutés d'office aux jours fermés),
--  avec le rôle de l'API. Lancés par pnpm db:test. Tout est annulé à la fin.
-- =============================================================================
\set ON_ERROR_STOP on
\pset footer off

begin;
set local role scolarite_app;

create function pg_temp.jours(p_annee uuid) returns text
language sql as $$
  select coalesce(string_agg(to_char(date_fermeture, 'MM-DD'), ',' order by date_fermeture), '')
    from socle.jour_ferme where annee_scolaire_id = p_annee
$$;

select set_config('app.organisation_id', 'ffffffff-0000-0000-0000-000000000006', true);
insert into socle.organisation (id, profil_id, nom, type_structure)
select 'ffffffff-0000-0000-0000-000000000006', id, 'Établissement G', 'association' from socle.profil where code = 'artistique';

\echo '--- 1. Calcul : Pâques et les 11 fériés nationaux (13 en Alsace-Moselle)'
do $$
declare v text;
begin
  select string_agg(to_char(jour, 'MM-DD') || ' ' || nom, ' | ' order by jour) into v
    from socle.jours_feries('2026-01-01', '2026-12-31');
  if v <> '01-01 Jour de l’an | 04-06 Lundi de Pâques | 05-01 Fête du Travail | 05-08 Victoire 1945 | 05-14 Ascension | '
        || '05-25 Lundi de Pentecôte | 07-14 Fête nationale | 08-15 Assomption | 11-01 Toussaint | 11-11 Armistice 1918 | 12-25 Noël' then
    raise exception 'ÉCHEC : fériés 2026 : %', v;
  end if;
  if (select count(*) from socle.jours_feries('2026-01-01', '2026-12-31', true)) <> 13 then
    raise exception 'ÉCHEC : 13 fériés attendus en Alsace-Moselle';
  end if;
  -- Pâques aux dates extrêmes : 22 mars 2285, 25 avril 2038 (lundi = lendemain).
  if (select jour from socle.jours_feries('2285-01-01', '2285-12-31') where nom = 'Lundi de Pâques') <> '2285-03-23'
     or (select jour from socle.jours_feries('2038-01-01', '2038-12-31') where nom = 'Lundi de Pâques') <> '2038-04-26' then
    raise exception 'ÉCHEC : Pâques aux dates extrêmes';
  end if;
  raise notice 'OK : calcul des fériés';
end $$;

\echo '--- 2. Année créée : ses fériés deviennent des jours fermés'
insert into socle.annee_scolaire (id, organisation_id, libelle, date_debut, date_fin)
values ('ffffffff-0000-0000-0000-0000000000a1', 'ffffffff-0000-0000-0000-000000000006', '2026-2027', '2026-09-01', '2027-07-02');
do $$
declare v text := pg_temp.jours('ffffffff-0000-0000-0000-0000000000a1');
begin
  if v <> '11-01,11-11,12-25,01-01,03-29,05-01,05-06,05-08,05-17' then raise exception 'ÉCHEC : jours fermés %', v; end if;
  raise notice 'OK : %', v;
end $$;

\echo '--- 3. Modifiables : libellé changé et férié retiré restent tels quels quand les dates changent'
update socle.jour_ferme set libelle = 'Fermeture : 11 novembre'
 where annee_scolaire_id = 'ffffffff-0000-0000-0000-0000000000a1' and date_fermeture = '2026-11-11';
delete from socle.jour_ferme where annee_scolaire_id = 'ffffffff-0000-0000-0000-0000000000a1' and date_fermeture = '2027-05-08';
-- Fin repoussée au 31 juillet : seul le 14 juillet, nouvellement couvert, s'ajoute.
update socle.annee_scolaire set date_fin = '2027-07-31' where id = 'ffffffff-0000-0000-0000-0000000000a1';
do $$
declare v text := pg_temp.jours('ffffffff-0000-0000-0000-0000000000a1');
begin
  if v <> '11-01,11-11,12-25,01-01,03-29,05-01,05-06,05-17,07-14' then raise exception 'ÉCHEC : après changement de dates %', v; end if;
  if (select libelle from socle.jour_ferme where annee_scolaire_id = 'ffffffff-0000-0000-0000-0000000000a1' and date_fermeture = '2026-11-11')
     <> 'Fermeture : 11 novembre' then
    raise exception 'ÉCHEC : libellé modifié écrasé';
  end if;
  raise notice 'OK : %', v;
end $$;

\echo '--- 4. Une autre année reçoit ses propres fériés (Pâques 2028 : 16 avril)'
insert into socle.annee_scolaire (id, organisation_id, libelle, date_debut, date_fin)
values ('ffffffff-0000-0000-0000-0000000000a2', 'ffffffff-0000-0000-0000-000000000006', '2027-2028', '2027-09-02', '2028-07-03');
do $$
begin
  if (select count(*) from socle.jour_ferme where annee_scolaire_id = 'ffffffff-0000-0000-0000-0000000000a2') <> 9 then
    raise exception 'ÉCHEC : 9 fériés attendus en 2027-2028, % trouvés',
      (select count(*) from socle.jour_ferme where annee_scolaire_id = 'ffffffff-0000-0000-0000-0000000000a2');
  end if;
  raise notice 'OK : 2027-2028 : %', pg_temp.jours('ffffffff-0000-0000-0000-0000000000a2');
end $$;

\echo '--- 5. Passage en Alsace-Moselle : Vendredi saint et 26 décembre ajoutés aux années existantes'
update socle.organisation set alsace_moselle = true where id = 'ffffffff-0000-0000-0000-000000000006';
do $$
declare v text := pg_temp.jours('ffffffff-0000-0000-0000-0000000000a1');
begin
  if v <> '11-01,11-11,12-25,12-26,01-01,03-26,03-29,05-01,05-06,05-17,07-14' then raise exception 'ÉCHEC : Alsace-Moselle %', v; end if;
  raise notice 'OK : %', v;
end $$;
-- Le décocher ne retire rien.
update socle.organisation set alsace_moselle = false where id = 'ffffffff-0000-0000-0000-000000000006';
do $$
begin
  if not exists (select 1 from socle.jour_ferme where annee_scolaire_id = 'ffffffff-0000-0000-0000-0000000000a1' and libelle = 'Vendredi saint') then
    raise exception 'ÉCHEC : Vendredi saint retiré en décochant';
  end if;
  raise notice 'OK : décocher Alsace-Moselle ne retire rien';
end $$;

rollback;
\echo 'Tests 0006 : tout est passé.'
