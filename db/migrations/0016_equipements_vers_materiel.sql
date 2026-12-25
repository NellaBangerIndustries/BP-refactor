-- =============================================================================
--  Migration 0016 : les anciens équipements des salles rejoignent l'inventaire
-- -----------------------------------------------------------------------------
--  Chaque ligne de ressources.equipement devient un matériel (salle, site et quantité
--  gardés), sauf si l'inventaire a déjà, dans la même salle, un matériel du même nom et
--  de même quantité : elle y est alors seulement rattachée, pour ne pas créer de doublon.
--  Rien n'est effacé : les anciennes lignes sont marquées supprimées, et materiel_id dit
--  ce qu'elles sont devenues.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table ressources.equipement
  add column materiel_id uuid,
  add column deleted_at timestamptz,
  add foreign key (organisation_id, materiel_id) references ressources.materiel (organisation_id, id);

-- Tous les établissements : la règle FORCE est levée le temps de la transaction (voir 0008).
alter table ressources.equipement no force row level security;
alter table ressources.materiel no force row level security;
alter table ressources.salle no force row level security;

-- 1. Déjà dans l'inventaire : un équipement pour un matériel (deux lignes identiques ne visent pas le même).
with e as (
  select id, organisation_id, salle_id, quantite, lower(trim(libelle)) nom,
         row_number() over (partition by salle_id, lower(trim(libelle)), quantite order by created_at, id) rang
    from ressources.equipement
), m as (
  select id, organisation_id, salle_id, quantite, lower(trim(libelle)) nom,
         row_number() over (partition by salle_id, lower(trim(libelle)), quantite order by created_at, id) rang
    from ressources.materiel where deleted_at is null and salle_id is not null
)
update ressources.equipement x set materiel_id = m.id
  from e join m using (organisation_id, salle_id, quantite, nom, rang)
 where x.id = e.id;

-- 2. Les autres : un nouveau matériel.
create temporary table a_creer on commit drop as
  select e.id equipement_id, gen_random_uuid() materiel_id, e.organisation_id, s.site_id, e.salle_id, trim(e.libelle) libelle, e.quantite
    from ressources.equipement e join ressources.salle s on s.id = e.salle_id
   where e.materiel_id is null;
insert into ressources.materiel (id, organisation_id, site_id, salle_id, libelle, quantite)
  select materiel_id, organisation_id, site_id, salle_id, libelle, quantite from a_creer;
update ressources.equipement e set materiel_id = a.materiel_id from a_creer a where a.equipement_id = e.id;

update ressources.equipement set deleted_at = now();

alter table ressources.equipement force row level security;
alter table ressources.materiel force row level security;
alter table ressources.salle force row level security;

comment on table ressources.equipement is 'Ancienne saisie du matériel des salles, transférée dans ressources.materiel (materiel_id) ; n''est plus utilisée.';

commit;
