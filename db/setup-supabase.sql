-- =============================================================================
--  Installation sur Supabase : équivalent de setup-roles.sql pour un projet
--  Supabase, avec le compte « postgres » du projet (pas superutilisateur, mais
--  CREATEROLE). Une fois par projet ; rejouable.
--     psql "<URL Session pooler, utilisateur postgres.xxx>" \
--          -v owner_password='...' -v api_password='...' -f db/setup-supabase.sql
--  Ensuite : pnpm db:migrate avec DATABASE_ADMIN_URL = scolarite_owner.<ref>@…
--
--  Différences avec setup-roles.sql :
--   - pas de base « scolarite » : Supabase sert la base « postgres » ; nos tables y
--     vivent dans leurs propres schémas (socle, personnes…), à côté de ceux de
--     Supabase (auth, storage…) ;
--   - btree_gist et pg_trgm sont installées dans le schéma « extensions », d'où le
--     search_path des rôles ;
--   - scolarite_owner sans CREATEDB : les bases de test restent en local.
--  Les droits automatiques de Supabase (anon, authenticated) ne visent que les
--  objets créés par supabase_admin et postgres : nos tables, créées par
--  scolarite_owner, n'en reçoivent pas (vérifié après installation).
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

alter role scolarite_owner with login nocreatedb nocreaterole nobypassrls password :'owner_password';
alter role scolarite_app with nologin nocreatedb nocreaterole nobypassrls;
alter role scolarite_lecture with nologin nocreatedb nocreaterole nobypassrls;
alter role api with login inherit nocreatedb nocreaterole nobypassrls password :'api_password';

select 'grant scolarite_app to api'
 where not exists (select 1 from pg_auth_members
                    where roleid = 'scolarite_app'::regrole and member = 'api'::regrole)
\gexec

-- Le propriétaire crée ses schémas dans la base, et la table des migrations dans public.
grant connect, create on database postgres to scolarite_owner;
grant connect on database postgres to api;
grant usage, create on schema public to scolarite_owner;

-- Extensions utilisées par la migration 0001 (index trigrammes, contraintes d'exclusion).
create extension if not exists btree_gist with schema extensions;
create extension if not exists pg_trgm with schema extensions;
-- Le schéma « extensions » n'est lisible que par les rôles de Supabase : sans USAGE,
-- gin_trgm_ops et les fonctions de pg_trgm sont introuvables pour nos rôles.
grant usage on schema extensions to scolarite_owner, scolarite_app, scolarite_lecture;
alter role scolarite_owner set search_path = public, extensions;
alter role api set search_path = public, extensions;
