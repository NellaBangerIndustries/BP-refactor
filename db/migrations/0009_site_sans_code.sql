-- =============================================================================
--  Migration 0009 : les sites n'ont plus de code
-- -----------------------------------------------------------------------------
--  La colonne socle.site.code (et son index d'unicité site_code_uq) disparaît :
--  un site se désigne par son nom. Les valeurs déjà saisies sont perdues ; elles
--  restent lisibles dans le journal d'audit (anciennes valeurs).
-- =============================================================================

\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table socle.site drop column code;

commit;
