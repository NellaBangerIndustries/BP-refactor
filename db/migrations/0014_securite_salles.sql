-- =============================================================================
--  Migration 0014 : informations de sécurité des salles
-- -----------------------------------------------------------------------------
--  Surface et capacité existaient déjà. Tout est facultatif : NULL = non renseigné,
--  à ne pas confondre avec « non » ou zéro. Ces champs sont un aide-mémoire ; ils ne
--  remplacent ni le registre de sécurité ni l'avis de la commission de sécurité.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table ressources.salle
  add column nombre_sorties           smallint constraint salle_nombre_sorties_positif check (nombre_sorties > 0),
  add column accessible_pmr           boolean,
  add column espace_attente_securise  boolean,
  add column nombre_extincteurs       smallint constraint salle_nombre_extincteurs_positif check (nombre_extincteurs >= 0),
  add column date_controle_securite   date,
  add column consignes_securite       text;

comment on column ressources.salle.capacite is 'Capacité d''accueil : nombre maximal de personnes présentes en même temps.';
comment on column ressources.salle.nombre_sorties is 'Sorties utilisables pour évacuer la salle.';
comment on column ressources.salle.espace_attente_securise is 'Espace d''attente sécurisé (règlement de sécurité des ERP, art. CO 59) dans la salle ou à proximité directe.';
comment on column ressources.salle.date_controle_securite is 'Dernière vérification des équipements de sécurité de la salle.';

commit;
