-- =============================================================================
--  Migration 0010 : jetons envoyés par e-mail, profil du super administrateur
-- -----------------------------------------------------------------------------
--  - authentification.jeton : liens à usage unique (mot de passe oublié,
--    invitation d'un nouveau compte, confirmation d'une nouvelle adresse).
--    Seule l'empreinte SHA-256 du jeton est stockée, jamais le jeton.
--    compte : même format que authentification.session.compte.
--  - L'API peut modifier le nom d'un super administrateur (son profil), pas son
--    e-mail ni son état : cela reste réservé à la ligne de commande.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

create table authentification.jeton (
  id          text primary key check (id ~ '^[0-9a-f]{64}$'),
  compte      text not null check (compte <> ''),
  objet       text not null check (objet in ('mot_de_passe', 'invitation', 'email')),
  email       text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  check (expires_at > created_at)
);
comment on table authentification.jeton is 'Liens à usage unique envoyés par e-mail. id = SHA-256 du jeton ; email = adresse visée par le lien.';
create index on authentification.jeton (compte);
create index on authentification.jeton (expires_at);

grant select, insert, delete on authentification.jeton to scolarite_app;
grant update (nom) on authentification.super_administrateur to scolarite_app;

commit;
