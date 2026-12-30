-- =============================================================================
--  Migration 0023 : cohérence des emprunts de la médiathèque
-- -----------------------------------------------------------------------------
--  La disponibilité n'est pas stockée : elle se déduit des emprunts non rendus
--  (src/fiches/catalogue.ts). Ces règles gardent les emprunts dignes de foi :
--   - ni emprunt ni retour daté dans le futur ;
--   - un exemplaire n'a jamais deux emprunts aux mêmes dates, même passés
--     (rendu et réemprunté le même jour : permis) ;
--   - un exemplaire sorti ne se retire pas, sa notice ne se supprime pas.
--     « Perdu » reste permis : c'est souvent l'emprunteur qui l'a perdu.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table ressources.emprunt_media add constraint emprunt_sans_chevauchement
  exclude using gist (exemplaire_id with =, daterange(date_emprunt, date_retour, '[)') with &&);

create function ressources.verifier_dates_emprunt() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if new.date_emprunt > current_date then
    raise exception 'La date d''emprunt ne peut pas être dans le futur.';
  end if;
  if new.date_retour > current_date then
    raise exception 'La date de retour ne peut pas être dans le futur : laissez-la vide tant que le document n''est pas rendu.';
  end if;
  return new;
end $$;
create trigger verifier_dates_emprunt before insert or update of date_emprunt, date_retour on ressources.emprunt_media
  for each row execute function ressources.verifier_dates_emprunt();

create function ressources.verifier_retrait_exemplaire() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from ressources.emprunt_media where exemplaire_id = new.id and date_retour is null) then
    raise exception 'Cet exemplaire est emprunté : enregistrez d''abord son retour, ou notez-le « Perdu ».';
  end if;
  return new;
end $$;
create trigger verifier_retrait_exemplaire before update of etat on ressources.exemplaire
  for each row when (new.etat = 'retire' and old.etat <> 'retire') execute function ressources.verifier_retrait_exemplaire();

create function ressources.verifier_suppression_notice() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from ressources.exemplaire x join ressources.emprunt_media e on e.exemplaire_id = x.id and e.date_retour is null
              where x.notice_media_id = new.id) then
    raise exception 'Un exemplaire de « % » est emprunté : enregistrez d''abord son retour.', new.titre;
  end if;
  return new;
end $$;
create trigger verifier_suppression_notice before update of deleted_at on ressources.notice_media
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function ressources.verifier_suppression_notice();

commit;
