-- =============================================================================
--  Tests de la migration 0002 (authentification), avec le rôle de l'API.
--  Lancés par pnpm db:test. Tout est annulé à la fin.
-- =============================================================================
\set ON_ERROR_STOP on
\pset footer off

begin;
set local role scolarite_app;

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

-- Deux établissements, chacun avec un compte au même e-mail.
select set_config('app.organisation_id', 'aaaaaaaa-0000-0000-0000-000000000001', true);
insert into socle.organisation (id, profil_id, nom, type_structure)
select 'aaaaaaaa-0000-0000-0000-000000000001', id, 'Établissement A', 'association' from socle.profil where code = 'artistique';
insert into socle.utilisateur (id, organisation_id, email, mot_de_passe_hash)
values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'Commun@Exemple.fr', 'hash-a');

select set_config('app.organisation_id', 'bbbbbbbb-0000-0000-0000-000000000002', true);
insert into socle.organisation (id, profil_id, nom, type_structure)
select 'bbbbbbbb-0000-0000-0000-000000000002', id, 'Établissement B', 'association' from socle.profil where code = 'artistique';
insert into socle.utilisateur (id, organisation_id, email, mot_de_passe_hash, actif)
values ('bbbbbbbb-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000002', 'commun@exemple.fr', 'hash-b', true),
       ('bbbbbbbb-0000-0000-0000-0000000000b2', 'bbbbbbbb-0000-0000-0000-000000000002', 'inactif@exemple.fr', 'hash-c', false);

\echo '--- 1. Recherche de compte à la connexion'
select set_config('app.organisation_id', '', true);
do $$ begin
  if (select count(*) from authentification.comptes_par_email('  COMMUN@exemple.fr ')) <> 2 then
    raise exception 'les deux comptes (A et B) doivent être trouvés, sans établissement défini';
  end if;
  if exists (select 1 from authentification.comptes_par_email('inactif@exemple.fr')) then
    raise exception 'un compte inactif ne doit pas pouvoir se connecter';
  end if;
  raise notice 'OK : comptes trouvés dans tous les établissements, comptes inactifs exclus';
end $$;

\echo '--- 2. La RLS reste fermée en dehors des fonctions'
do $$ begin
  perform set_config('app.authentification', 'oui', true);
  if exists (select 1 from socle.utilisateur) or exists (select 1 from socle.organisation) then
    raise exception 'le rôle de l''API ne doit pas profiter de app.authentification';
  end if;
  perform set_config('app.authentification', '', true);
  raise notice 'OK : poser app.authentification ne donne rien au rôle de l''API';
end $$;
do $$ begin
  if (select count(*) from authentification.lister_organisations()) <> 2 then
    raise exception 'lister_organisations doit voir les 2 établissements';
  end if;
  if current_setting('app.authentification', true) is distinct from '' and current_setting('app.authentification', true) is not null then
    raise exception 'le réglage de la fonction ne doit pas rester après l''appel';
  end if;
  raise notice 'OK : lister_organisations voit tout, et son réglage ne déborde pas';
end $$;

\echo '--- 3. Comptes plateforme : l API ne peut ni en créer ni en modifier l e-mail'
select pg_temp.doit_echouer($$insert into authentification.super_administrateur (email, nom, mot_de_passe_hash)
  values ('pirate@exemple.fr', 'Pirate', 'x')$$, 'créer un super administrateur depuis l''API');
select pg_temp.doit_echouer($$update authentification.super_administrateur set email = 'pirate@exemple.fr'$$,
  'changer l''e-mail d''un super administrateur depuis l''API');

\echo '--- 4. Sessions'
insert into authentification.session (id, compte, created_at, expires_at, last_active_at)
values (repeat('a', 64), 'u:aaaaaaaa-0000-0000-0000-000000000001:aaaaaaaa-0000-0000-0000-0000000000a1', now(), now() + interval '1 day', now());
select pg_temp.doit_echouer($$insert into authentification.session (id, compte, created_at, expires_at, last_active_at)
  values (repeat('b', 64), 'sa:x', now(), now() - interval '1 day', now())$$, 'session qui expire avant sa création');
\echo 'OK : session enregistrée'

\echo '--- 5. Journal d audit : empreinte masquée, connexions non journalisées'
select set_config('app.organisation_id', 'aaaaaaaa-0000-0000-0000-000000000001', true);
update socle.utilisateur set derniere_connexion = now() where id = 'aaaaaaaa-0000-0000-0000-0000000000a1';
update socle.utilisateur set mot_de_passe_hash = 'hash-a2' where id = 'aaaaaaaa-0000-0000-0000-0000000000a1';
do $$ begin
  if exists (select 1 from audit.journal_audit
              where schema_table = 'socle.utilisateur'
                and (anciennes_valeurs::text like '%hash-a%' or nouvelles_valeurs::text like '%hash-a%')) then
    raise exception 'une empreinte de mot de passe est lisible dans le journal';
  end if;
  if (select count(*) from audit.journal_audit where schema_table = 'socle.utilisateur' and operation = 'UPDATE') <> 1 then
    raise exception 'attendu : 1 UPDATE journalisé (le mot de passe), pas la dernière connexion';
  end if;
  if not exists (select 1 from audit.journal_audit where operation = 'UPDATE' and champs_modifies = '{mot_de_passe_hash}'
                    and nouvelles_valeurs ->> 'mot_de_passe_hash' = '[masqué]') then
    raise exception 'le changement de mot de passe doit rester tracé, valeur masquée';
  end if;
  raise notice 'OK : empreintes masquées, changement de mot de passe tracé, connexion non journalisée';
end $$;

\echo '=== Tous les tests 0002 sont passés ==='
rollback;
