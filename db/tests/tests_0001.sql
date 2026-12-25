-- =============================================================================
--  Tests de la migration 0001 : à lancer sur une base de TEST juste créée.
--     pnpm db:test   (recrée scolarite_test, applique les migrations, lance ce fichier)
--  Les tests se connectent avec le rôle applicatif (pas superutilisateur :
--  un superutilisateur ignore toujours la RLS). Tout est annulé à la fin.
-- =============================================================================
\set ON_ERROR_STOP on
\pset footer off

begin;
set local role scolarite_app;

-- Petite aide : vérifie qu'une instruction échoue bien.
create function pg_temp.doit_echouer(p_sql text, p_motif text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'OK (refus attendu) % : %', p_motif, sqlerrm;
    return;
  end;
  raise exception 'ÉCHEC : % aurait dû être refusé', p_motif;
end $$;

-- ---------------------------------------------------------------------------
-- Données : deux établissements A et B
-- ---------------------------------------------------------------------------
select set_config('app.organisation_id', 'aaaaaaaa-0000-0000-0000-000000000001', true);
insert into socle.organisation (id, profil_id, nom, type_structure, regie_publique)
select 'aaaaaaaa-0000-0000-0000-000000000001', id, 'CRI de test', 'commune', true from socle.profil where code = 'artistique';
insert into socle.site (id, organisation_id, nom) values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'Site principal');
insert into socle.annee_scolaire (id, organisation_id, libelle, date_debut, date_fin, etat)
values ('aaaaaaaa-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-000000000001', '2026-2027', '2026-09-01', '2027-07-05', 'en_cours');
insert into personnes.foyer (id, organisation_id, libelle, ville) values ('aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-000000000001', 'Famille Martin', 'Lyon');
insert into personnes.personne (id, organisation_id, nom, prenom) values ('aaaaaaaa-0000-0000-0000-0000000000d1', 'aaaaaaaa-0000-0000-0000-000000000001', 'Martin', 'Léa');
insert into finance.exercice_comptable (id, organisation_id, libelle, date_debut, date_fin)
values ('aaaaaaaa-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-000000000001', '2026', '2026-01-01', '2026-12-31');
insert into ressources.salle (id, organisation_id, site_id, nom) values ('aaaaaaaa-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'Salle 1');

select set_config('app.organisation_id', 'bbbbbbbb-0000-0000-0000-000000000002', true);
insert into socle.organisation (id, profil_id, nom, type_structure)
select 'bbbbbbbb-0000-0000-0000-000000000002', id, 'École associative B', 'association' from socle.profil where code = 'artistique';
insert into personnes.personne (id, organisation_id, nom, prenom) values ('bbbbbbbb-0000-0000-0000-0000000000d2', 'bbbbbbbb-0000-0000-0000-000000000002', 'Durand', 'Paul');

-- ---------------------------------------------------------------------------
-- 1. Cloisonnement (RLS)
-- ---------------------------------------------------------------------------
\echo '--- 1. Cloisonnement entre établissements'
do $$ begin
  if (select count(*) from personnes.personne) <> 1 then raise exception 'B devrait voir 1 personne'; end if;
  if exists (select 1 from personnes.personne where nom = 'Martin') then raise exception 'B voit une personne de A !'; end if;
  raise notice 'OK : B ne voit que ses propres personnes';
end $$;
select pg_temp.doit_echouer($$insert into personnes.personne (organisation_id, nom, prenom) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Intrus', 'X')$$,
                            'écrire chez un autre établissement');
select set_config('app.organisation_id', '', true);
do $$ begin
  if (select count(*) from personnes.personne) <> 0 then raise exception 'sans établissement défini, on ne doit rien voir'; end if;
  raise notice 'OK : sans établissement défini, aucune donnée visible';
end $$;

-- ---------------------------------------------------------------------------
-- 2. Clés étrangères composites
-- ---------------------------------------------------------------------------
\echo '--- 2. Pas de lien entre fiches de deux établissements'
select set_config('app.organisation_id', 'aaaaaaaa-0000-0000-0000-000000000001', true);
select pg_temp.doit_echouer($$insert into personnes.membre_foyer (organisation_id, foyer_id, personne_id, role)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'bbbbbbbb-0000-0000-0000-0000000000d2', 'responsable_1')$$,
  'rattacher une personne de B à un foyer de A');
insert into personnes.membre_foyer (organisation_id, foyer_id, personne_id, role, payeur)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-0000000000d1', 'responsable_1', true);

-- ---------------------------------------------------------------------------
-- 3. Contraintes métier
-- ---------------------------------------------------------------------------
\echo '--- 3. Contraintes métier'
select pg_temp.doit_echouer($$insert into socle.annee_scolaire (organisation_id, libelle, date_debut, date_fin, etat)
  values ('aaaaaaaa-0000-0000-0000-000000000001', '2027-2028', '2027-09-01', '2028-07-05', 'en_cours')$$, 'deux années en cours');
select pg_temp.doit_echouer($$insert into socle.annee_scolaire (organisation_id, libelle, date_debut, date_fin)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'chevauche', '2027-06-01', '2028-06-30')$$, 'années qui se chevauchent');
insert into socle.annee_scolaire (organisation_id, libelle, date_debut, date_fin)
  values ('aaaaaaaa-0000-0000-0000-000000000001', '2027-2028', '2027-09-01', '2028-07-05');
select pg_temp.doit_echouer($$insert into personnes.personne (organisation_id, nom, prenom, email)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'X', 'Y', 'pas-un-email')$$, 'e-mail mal formé');

-- Salle : deux séances qui se chevauchent
insert into pedagogie.seance (organisation_id, type, salle_id, debut, fin)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'evenement', 'aaaaaaaa-0000-0000-0000-0000000000f1', '2026-10-05 17:00+02', '2026-10-05 18:00+02');
select pg_temp.doit_echouer($$insert into pedagogie.seance (organisation_id, type, salle_id, debut, fin)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'evenement', 'aaaaaaaa-0000-0000-0000-0000000000f1', '2026-10-05 17:30+02', '2026-10-05 18:30+02')$$,
  'deux séances au même moment dans la même salle');
insert into pedagogie.seance (organisation_id, type, salle_id, debut, fin)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'evenement', 'aaaaaaaa-0000-0000-0000-0000000000f1', '2026-10-05 18:00+02', '2026-10-05 19:00+02');
\echo 'OK : une séance qui commence quand la précédente finit est acceptée'

-- ---------------------------------------------------------------------------
-- 4. Factures : numérotation, immuabilité, ventilation
-- ---------------------------------------------------------------------------
\echo '--- 4. Factures'
insert into finance.facture (id, organisation_id, foyer_id, exercice_comptable_id)
  values ('aaaaaaaa-0000-0000-0000-00000000f001', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-0000000000e1');
insert into finance.ligne_facture (organisation_id, facture_id, libelle, quantite, prix_unitaire) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000f001', 'Cotisation violon', 1, 240.00),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000f001', 'Réduction 2e enfant', 1, -24.00);
select pg_temp.doit_echouer($$update finance.facture set statut = 'emise', numero = 'X' where id = 'aaaaaaaa-0000-0000-0000-00000000f001'$$,
  'émettre sans passer par emettre_facture');
select finance.emettre_facture('aaaaaaaa-0000-0000-0000-00000000f001') as numero_facture_1;

insert into finance.facture (id, organisation_id, foyer_id, exercice_comptable_id)
  values ('aaaaaaaa-0000-0000-0000-00000000f002', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-0000000000e1');
insert into finance.ligne_facture (organisation_id, facture_id, libelle, prix_unitaire)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000f002', 'Location instrument', 60);
select finance.emettre_facture('aaaaaaaa-0000-0000-0000-00000000f002') as numero_facture_2;

do $$ begin
  if (select montant_total from finance.facture where id = 'aaaaaaaa-0000-0000-0000-00000000f001') <> 216.00 then
    raise exception 'total attendu 216.00';
  end if;
  raise notice 'OK : total recalculé à partir des lignes (240 - 24 = 216)';
end $$;
select pg_temp.doit_echouer($$update finance.facture set montant_total = 1 where id = 'aaaaaaaa-0000-0000-0000-00000000f001'$$, 'modifier une facture émise');
select pg_temp.doit_echouer($$delete from finance.facture where id = 'aaaaaaaa-0000-0000-0000-00000000f001'$$, 'supprimer une facture émise');
select pg_temp.doit_echouer($$update finance.ligne_facture set prix_unitaire = 1 where facture_id = 'aaaaaaaa-0000-0000-0000-00000000f001'$$, 'modifier une ligne de facture émise');

-- Règlement et ventilation
insert into finance.reglement (id, organisation_id, foyer_id, mode, montant, date_reglement)
  values ('aaaaaaaa-0000-0000-0000-00000000a001', 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'cheque', 100, current_date);
insert into finance.affectation_reglement (organisation_id, reglement_id, facture_id, montant)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000a001', 'aaaaaaaa-0000-0000-0000-00000000f001', 80);
select pg_temp.doit_echouer($$insert into finance.affectation_reglement (organisation_id, reglement_id, facture_id, montant)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000a001', 'aaaaaaaa-0000-0000-0000-00000000f002', 30)$$,
  'ventiler plus que le montant du chèque');
select numero, montant_total, montant_regle, reste_a_payer from finance.solde_facture order by numero;

-- ---------------------------------------------------------------------------
-- 5. Journal d'audit
-- ---------------------------------------------------------------------------
\echo '--- 5. Journal d audit'
select set_config('app.utilisateur_id', 'aaaaaaaa-0000-0000-0000-0000000000ff', true);
update personnes.personne set prenom = 'Léana' where id = 'aaaaaaaa-0000-0000-0000-0000000000d1';
select schema_table, operation, champs_modifies, anciennes_valeurs ->> 'prenom' as avant, nouvelles_valeurs ->> 'prenom' as apres, utilisateur_id is not null as auteur_connu
  from audit.journal_audit where schema_table = 'personnes.personne' and operation = 'UPDATE';
select pg_temp.doit_echouer($$delete from audit.journal_audit$$, 'effacer le journal d''audit');

\echo '=== Tous les tests sont passés ==='
rollback;
