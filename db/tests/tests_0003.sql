-- =============================================================================
--  Tests de la migration 0003 (règles du matériel, des salles, de la médiathèque),
--  avec le rôle de l'API. Lancés par pnpm db:test. Tout est annulé à la fin.
-- =============================================================================
\set ON_ERROR_STOP on
\pset footer off

begin;
set local role scolarite_app;

-- Refus attendu, avec un message qui contient p_message.
create function pg_temp.doit_echouer(p_sql text, p_motif text, p_message text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_message in sqlerrm) = 0 then
      raise exception 'ÉCHEC : % refusé, mais avec un autre message : %', p_motif, sqlerrm;
    end if;
    raise notice 'OK (refus attendu) % : %', p_motif, sqlerrm;
    return;
  end;
  raise exception 'ÉCHEC : % aurait dû être refusé', p_motif;
end $$;

select set_config('app.organisation_id', 'cccccccc-0000-0000-0000-000000000003', true);
insert into socle.organisation (id, profil_id, nom, type_structure)
select 'cccccccc-0000-0000-0000-000000000003', id, 'Établissement C', 'association' from socle.profil where code = 'artistique';
insert into socle.site (id, organisation_id, nom)
values ('cccccccc-0000-0000-0000-0000000000f1', 'cccccccc-0000-0000-0000-000000000003', 'Site');
insert into personnes.personne (id, organisation_id, nom, prenom)
values ('cccccccc-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-000000000003', 'Martin', 'Léa');

insert into ressources.materiel (id, organisation_id, libelle, empruntable, louable, etat) values
  ('cccccccc-0000-0000-0000-0000000000b1', 'cccccccc-0000-0000-0000-000000000003', 'Violon 3/4', true, false, 'bon'),
  ('cccccccc-0000-0000-0000-0000000000b2', 'cccccccc-0000-0000-0000-000000000003', 'Violoncelle', true, true, 'hors_service'),
  ('cccccccc-0000-0000-0000-0000000000b3', 'cccccccc-0000-0000-0000-000000000003', 'Piano numérique', false, true, 'bon');
insert into ressources.salle (id, organisation_id, site_id, nom, reservable, louable)
values ('cccccccc-0000-0000-0000-0000000000c1', 'cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000f1', 'Auditorium', true, false);

\echo '--- 1. Prêt et location de matériel'
insert into ressources.pret (id, organisation_id, materiel_id, emprunteur_id, date_debut, date_fin_prevue)
values ('cccccccc-0000-0000-0000-0000000000d1', 'cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000b1',
        'cccccccc-0000-0000-0000-0000000000a1', '2026-09-01', '2027-06-30');
select pg_temp.doit_echouer($$
  insert into ressources.pret (organisation_id, materiel_id, emprunteur_id, date_debut, date_fin_prevue)
  values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000b2', 'cccccccc-0000-0000-0000-0000000000a1', '2026-09-01', '2026-10-01')
$$, 'prêter un matériel hors service', 'hors service');
select pg_temp.doit_echouer($$
  insert into ressources.pret (organisation_id, materiel_id, emprunteur_id, date_debut, date_fin_prevue)
  values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000b3', 'cccccccc-0000-0000-0000-0000000000a1', '2026-09-01', '2026-10-01')
$$, 'prêter un matériel non empruntable', 'ouvert au prêt');
insert into ressources.pret (organisation_id, materiel_id, emprunteur_id, type, date_debut, date_fin_prevue)
values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000b3', 'cccccccc-0000-0000-0000-0000000000a1', 'location', '2026-09-01', '2026-10-01');
select pg_temp.doit_echouer($$
  insert into ressources.pret (organisation_id, materiel_id, emprunteur_id, date_debut, date_fin_prevue)
  values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000b1', 'cccccccc-0000-0000-0000-0000000000a1', '2027-01-01', '2027-02-01')
$$, 'prêter deux fois le même matériel sur la même période', 'pret_materiel_sans_chevauchement');

-- Le matériel tombe en panne pendant le prêt : son retour s'enregistre quand même.
update ressources.materiel set etat = 'a_reparer' where id = 'cccccccc-0000-0000-0000-0000000000b1';
update ressources.pret set date_retour = '2026-12-15' where id = 'cccccccc-0000-0000-0000-0000000000d1';
do $$ begin
  if (select date_retour from ressources.pret where id = 'cccccccc-0000-0000-0000-0000000000d1') <> '2026-12-15' then
    raise exception 'le retour d''un matériel devenu à réparer doit s''enregistrer';
  end if;
  raise notice 'OK : prêt et location possibles, matériel hors service ou fermé au prêt refusé, retour toujours possible';
end $$;

\echo '--- 2. Prêt et location de salle'
insert into ressources.pret (organisation_id, salle_id, emprunteur_id, date_debut, date_fin_prevue)
values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000c1', 'cccccccc-0000-0000-0000-0000000000a1', '2026-11-01', '2026-11-01');
select pg_temp.doit_echouer($$
  insert into ressources.pret (organisation_id, salle_id, emprunteur_id, type, date_debut, date_fin_prevue)
  values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000c1', 'cccccccc-0000-0000-0000-0000000000a1', 'location', '2026-11-02', '2026-11-02')
$$, 'louer une salle non louable', 'pas louable');
do $$ begin raise notice 'OK : salle réservable prêtée, salle non louable refusée à la location'; end $$;

\echo '--- 3. Médiathèque'
insert into ressources.notice_media (id, organisation_id, type, titre)
values ('cccccccc-0000-0000-0000-0000000000e0', 'cccccccc-0000-0000-0000-000000000003', 'partition', 'Suites pour violoncelle');
insert into ressources.exemplaire (id, organisation_id, notice_media_id, etat, empruntable) values
  ('cccccccc-0000-0000-0000-0000000000e1', 'cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000e0', 'disponible', true),
  ('cccccccc-0000-0000-0000-0000000000e2', 'cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000e0', 'perdu', true),
  ('cccccccc-0000-0000-0000-0000000000e3', 'cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000e0', 'disponible', false);
insert into ressources.emprunt_media (organisation_id, exemplaire_id, emprunteur_id, date_retour_prevue)
values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000e1', 'cccccccc-0000-0000-0000-0000000000a1', current_date + 21);
select pg_temp.doit_echouer($$
  insert into ressources.emprunt_media (organisation_id, exemplaire_id, emprunteur_id, date_retour_prevue)
  values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000e2', 'cccccccc-0000-0000-0000-0000000000a1', current_date + 21)
$$, 'emprunter un exemplaire perdu', 'perdu');
select pg_temp.doit_echouer($$
  insert into ressources.emprunt_media (organisation_id, exemplaire_id, emprunteur_id, date_retour_prevue)
  values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000e3', 'cccccccc-0000-0000-0000-0000000000a1', current_date + 21)
$$, 'emprunter un exemplaire en consultation sur place', 'sur place');
select pg_temp.doit_echouer($$
  insert into ressources.emprunt_media (organisation_id, exemplaire_id, emprunteur_id, date_retour_prevue)
  values ('cccccccc-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-0000000000e1', 'cccccccc-0000-0000-0000-0000000000a1', current_date + 21)
$$, 'emprunter un exemplaire déjà sorti', 'emprunt_en_cours_uq');
do $$ begin raise notice 'OK : exemplaire disponible emprunté, perdu / sur place / déjà sorti refusés'; end $$;

\echo '--- 4. Journal d''audit'
do $$ begin
  if (select count(*) from audit.journal_audit where schema_table = 'ressources.pret' and operation = 'INSERT') <> 3
     or not exists (select 1 from audit.journal_audit where schema_table = 'ressources.pret' and operation = 'UPDATE')
     or (select count(*) from audit.journal_audit where schema_table = 'ressources.emprunt_media') <> 1 then
    raise exception 'prêts (3 créés, 1 retour) et emprunt (1) doivent être journalisés';
  end if;
  raise notice 'OK : prêts, retours et emprunts tracés dans le journal';
end $$;

\echo '=== Tous les tests 0003 sont passés ==='
rollback;
