-- =============================================================================
--  Migration 0002 : authentification (comptes plateforme, sessions, connexion)
-- -----------------------------------------------------------------------------
--  - authentification.super_administrateur : comptes de la plateforme, hors de
--    tout établissement. Ils voient tous les établissements et y ont tous les
--    droits. Créés uniquement en ligne de commande (pnpm admin:creer), jamais
--    par l'API, qui n'a pas le droit d'y insérer.
--  - authentification.session : sessions de connexion (@nestjs/authentication).
--    Seule l'empreinte SHA-256 du jeton est stockée, jamais le jeton.
--  - Deux fonctions SECURITY DEFINER, seules exceptions à la RLS, en lecture :
--    trouver les comptes d'un e-mail à la connexion (l'établissement n'est pas
--    encore connu) et lister les établissements pour le super administrateur.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

create schema authentification;
comment on schema authentification is 'Connexion : comptes plateforme et sessions. Pas de RLS (hors établissement).';

-- Empreintes calculées par PasswordHasher de @nestjs/authentication (scrypt,
-- paramètres OWASP, format auto-décrit $scrypt$ln=…). Le modèle initial
-- prévoyait argon2id ; scrypt est l'algorithme du module officiel.
comment on column socle.utilisateur.mot_de_passe_hash is
  'Empreinte scrypt calculée par l''application (PasswordHasher). Jamais le mot de passe en clair.';

create table authentification.super_administrateur (
  id                  uuid primary key default gen_random_uuid(),
  email               text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  nom                 text not null check (length(trim(nom)) > 0),
  mot_de_passe_hash   text not null,
  actif               boolean not null default true,
  derniere_connexion  timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create unique index super_administrateur_email_uq on authentification.super_administrateur (lower(email));
create trigger maj_updated_at before update on authentification.super_administrateur
  for each row execute function socle.maj_updated_at();

-- compte : "sa:<id super administrateur>" ou "u:<organisation_id>:<id utilisateur>",
-- format vérifié par l'application à chaque requête (un compte illisible ferme la
-- session). La table reste générique : la suite de tests du module y écrit ses ids.
-- organisation_active_id : établissement dans lequel le super administrateur travaille.
create table authentification.session (
  id                      text primary key check (id <> ''),
  compte                  text not null check (compte <> ''),
  organisation_active_id  uuid references socle.organisation (id) on delete set null,
  created_at              timestamptz not null,
  expires_at              timestamptz not null,
  last_active_at          timestamptz not null,
  mfa                     text check (mfa in ('pending', 'verified')),
  metadata                jsonb check (metadata is null or jsonb_typeof(metadata) = 'object'),
  check (expires_at > created_at)
);
create index on authentification.session (compte);
create index on authentification.session (expires_at);
create index on authentification.session (organisation_active_id);

-- -----------------------------------------------------------------------------
-- Lectures hors RLS, strictement bornées.
-- Les tables étant en FORCE ROW LEVEL SECURITY, même leur propriétaire est
-- filtré. Ces politiques ne s'appliquent qu'au propriétaire (le rôle qui lance
-- cette migration), et seulement quand app.authentification = 'oui', réglage que
-- les fonctions ci-dessous posent pour la seule durée de leur exécution (SET de
-- la fonction). Le rôle de l'API ne peut pas en profiter : la politique ne le
-- vise pas.
-- -----------------------------------------------------------------------------
do $$
begin
  execute format($p$create policy lecture_authentification on socle.utilisateur for select to %I
                    using (current_setting('app.authentification', true) = 'oui')$p$, current_user);
  execute format($p$create policy lecture_authentification on socle.organisation for select to %I
                    using (current_setting('app.authentification', true) = 'oui')$p$, current_user);
end $$;

-- Le réglage est posé puis remis à vide dans le corps : une clause SET de
-- fonction sur un paramètre personnalisé est réservée aux superutilisateurs.
-- En cas d'erreur, l'annulation du bloc remet aussi le réglage.

-- Comptes d'établissement actifs pour un e-mail (un même e-mail peut exister
-- dans plusieurs établissements). Sert uniquement à la connexion.
create function authentification.comptes_par_email(p_email text)
returns table (organisation_id uuid, organisation_nom text, utilisateur_id uuid, mot_de_passe_hash text)
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform set_config('app.authentification', 'oui', true);
  return query
    select u.organisation_id, o.nom, u.id, u.mot_de_passe_hash
      from socle.utilisateur u
      join socle.organisation o on o.id = u.organisation_id
     where lower(u.email) = lower(trim(p_email))
       and u.actif
       and u.deleted_at is null
       and u.mot_de_passe_hash is not null
       and o.deleted_at is null;
  perform set_config('app.authentification', '', true);
end $$;

-- Tous les établissements. L'API ne l'appelle que pour un super administrateur.
create function authentification.lister_organisations()
returns table (id uuid, nom text, type_structure text, profil_code text, created_at timestamptz)
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform set_config('app.authentification', 'oui', true);
  return query
    select o.id, o.nom, o.type_structure, p.code, o.created_at
      from socle.organisation o
      join socle.profil p on p.id = o.profil_id
     where o.deleted_at is null
     order by o.nom, o.id;
  perform set_config('app.authentification', '', true);
end $$;

revoke execute on function authentification.comptes_par_email(text), authentification.lister_organisations() from public;
grant execute on function authentification.comptes_par_email(text), authentification.lister_organisations() to scolarite_app;

-- -----------------------------------------------------------------------------
-- Droits de l'API : sessions en lecture/écriture ; comptes plateforme en
-- lecture, avec seulement la dernière connexion et le rehachage du mot de passe.
-- -----------------------------------------------------------------------------
grant usage on schema authentification to scolarite_app;
grant select, insert, update, delete on authentification.session to scolarite_app;
grant select, update (mot_de_passe_hash, derniere_connexion) on authentification.super_administrateur to scolarite_app;

-- -----------------------------------------------------------------------------
-- Journal d'audit (correctif de 0001) : socle.utilisateur y recopiait l'empreinte
-- du mot de passe, lisible par l'API et le rôle de lecture. Elle est désormais
-- masquée (le changement reste tracé dans champs_modifies), et une mise à jour
-- qui ne touche que derniere_connexion (chaque connexion) n'est plus journalisée.
-- -----------------------------------------------------------------------------
create or replace function audit.journaliser() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_champs text[];
  v_sensible text;
begin
  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into v_champs
    from jsonb_each(v_new) n
    where n.key not in ('updated_at', 'derniere_connexion') and n.value is distinct from (v_old -> n.key);
    if v_champs is null then
      return null;                     -- rien de réel n'a changé : pas de trace
    end if;
  end if;

  foreach v_sensible in array array['mot_de_passe_hash'] loop
    if v_old ? v_sensible and v_old ->> v_sensible is not null then
      v_old := jsonb_set(v_old, array[v_sensible], '"[masqué]"');
    end if;
    if v_new ? v_sensible and v_new ->> v_sensible is not null then
      v_new := jsonb_set(v_new, array[v_sensible], '"[masqué]"');
    end if;
  end loop;

  insert into audit.journal_audit (organisation_id, schema_table, enregistrement_id, operation,
                                   anciennes_valeurs, nouvelles_valeurs, champs_modifies, utilisateur_id)
  values (coalesce(v_new ->> 'organisation_id', v_old ->> 'organisation_id')::uuid,
          tg_table_schema || '.' || tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id')::uuid,
          tg_op, v_old, v_new, v_champs,
          nullif(current_setting('app.utilisateur_id', true), '')::uuid);
  return null;
end $$;

commit;
