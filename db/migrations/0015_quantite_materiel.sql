-- =============================================================================
--  Migration 0015 : quantité dans l'inventaire du matériel
-- -----------------------------------------------------------------------------
--  Le matériel d'une salle se saisit désormais dans l'inventaire (ressources.materiel),
--  et non plus dans ressources.equipement, qui n'y apparaissait pas. Il faut donc pouvoir
--  y noter « 20 chaises ». Un matériel qui se prête ou se loue reste suivi à l'unité.
--  Les équipements déjà saisis ne sont ni convertis ni supprimés.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table ressources.materiel
  add column quantite integer not null default 1
    constraint materiel_quantite_positive check (quantite > 0),
  add constraint materiel_quantite_pret check (quantite = 1 or not (empruntable or louable));

comment on column ressources.materiel.quantite is 'Nombre d''objets identiques ; toujours 1 pour un matériel empruntable ou louable, suivi à l''unité.';
comment on table ressources.equipement is 'Ancienne saisie du matériel des salles : consultable et modifiable, plus de création (voir ressources.materiel).';

commit;
