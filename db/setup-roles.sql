-- =============================================================================
--  Installation du serveur : rôles et base. Une fois par serveur, en superutilisateur.
--     psql -U postgres -v owner_password='...' -v api_password='...' -f db/setup-roles.sql
--  Rejouable : crée ce qui manque et remet les attributs des rôles à l'état attendu.
--  Ensuite : pnpm db:migrate (crée les tables, avec scolarite_owner).
--
--  scolarite_owner : propriétaire de la base et des tables, lance les migrations.
--                    Pas superutilisateur. CREATEDB sert à pnpm db:test (base _test).
--  scolarite_app   : droits de l'API (accordés par la migration 0001). NOLOGIN.
--  scolarite_lecture : lecture seule (exports, statistiques). NOLOGIN.
--  api             : compte de connexion de l'API, hérite de scolarite_app.
--                    Ni propriétaire, ni superutilisateur, ni BYPASSRLS : la RLS s'applique.
-- =============================================================================
\set ON_ERROR_STOP on

\if :{?owner_password}
\else
  do $$ begin raise exception 'Paramètre manquant : -v owner_password=...'; end $$;
\endif
\if :{?api_password}
\else
  do $$ begin raise exception 'Paramètre manquant : -v api_password=...'; end $$;
\endif

select 'create role ' || r from unnest(array['scolarite_owner', 'scolarite_app', 'scolarite_lecture', 'api']) r
 where not exists (select 1 from pg_roles where rolname = r)
\gexec

alter role scolarite_owner with login createdb nosuperuser nocreaterole nobypassrls password :'owner_password';
alter role scolarite_app with nologin nosuperuser nocreatedb nocreaterole nobypassrls;
alter role scolarite_lecture with nologin nosuperuser nocreatedb nocreaterole nobypassrls;
alter role api with login inherit nosuperuser nocreatedb nocreaterole nobypassrls password :'api_password';

select 'grant scolarite_app to api'
 where not exists (select 1 from pg_auth_members
                    where roleid = 'scolarite_app'::regrole and member = 'api'::regrole)
\gexec

select 'create database scolarite owner scolarite_owner'
 where not exists (select 1 from pg_database where datname = 'scolarite')
\gexec
