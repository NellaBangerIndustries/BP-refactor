-- =============================================================================
--  Migration 0003 : règles du matériel, des salles et de la médiathèque
-- -----------------------------------------------------------------------------
--  Ce que la structure (0001) n'imposait pas encore :
--   - un prêt ou une location ne porte que sur un matériel en état de servir et
--     ouvert au prêt (empruntable) ou à la location (louable), ou sur une salle
--     active, réservable (prêt) ou louable (location) ;
--   - un exemplaire perdu, retiré ou réservé à la consultation sur place ne
--     s'emprunte pas ;
--   - prêts et emprunts concernent des personnes : ils entrent au journal d'audit.
--  Les refus sont des exceptions (SQLSTATE P0001) au message fait pour
--  l'utilisateur : l'API les affiche tels quels.
-- =============================================================================

\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

-- Les lectures passent par la RLS de l'appelant : la fiche lue est forcément du
-- même établissement (la clé étrangère composite le garantit aussi).
create function ressources.verifier_pret() returns trigger
language plpgsql
as $$
declare
  m record;
  s record;
begin
  if new.materiel_id is not null then
    select libelle, empruntable, louable, etat, deleted_at into m
      from ressources.materiel where id = new.materiel_id;
    if not found then
      return new; -- la clé étrangère refusera la ligne
    end if;
    if m.deleted_at is not null then
      raise exception 'Le matériel « % » a été supprimé : il ne peut plus être prêté.', m.libelle;
    end if;
    if m.etat in ('a_reparer', 'hors_service', 'reforme') then
      raise exception 'Le matériel « % » est % : il ne peut pas sortir.', m.libelle,
        case m.etat when 'a_reparer' then 'à réparer' when 'hors_service' then 'hors service' else 'réformé' end;
    end if;
    if new.type = 'pret' and not m.empruntable then
      raise exception 'Le matériel « % » n''est pas ouvert au prêt (cochez « Empruntable » sur sa fiche).', m.libelle;
    end if;
    if new.type = 'location' and not m.louable then
      raise exception 'Le matériel « % » n''est pas ouvert à la location (cochez « Louable » sur sa fiche).', m.libelle;
    end if;
  elsif new.salle_id is not null then
    select nom, reservable, louable, actif, deleted_at into s
      from ressources.salle where id = new.salle_id;
    if not found then
      return new;
    end if;
    if s.deleted_at is not null or not s.actif then
      raise exception 'La salle « % » n''est pas active.', s.nom;
    end if;
    if new.type = 'pret' and not s.reservable then
      raise exception 'La salle « % » n''est pas réservable.', s.nom;
    end if;
    if new.type = 'location' and not s.louable then
      raise exception 'La salle « % » n''est pas louable.', s.nom;
    end if;
  end if;
  return new;
end $$;
comment on function ressources.verifier_pret() is 'Refuse le prêt ou la location d''un matériel ou d''une salle qui ne peut pas sortir.';

-- Seulement quand l'objet du prêt change : enregistrer un retour reste toujours possible.
create trigger verifier_pret
  before insert or update of materiel_id, salle_id, type on ressources.pret
  for each row execute function ressources.verifier_pret();

create function ressources.verifier_emprunt() returns trigger
language plpgsql
as $$
declare
  x record;
begin
  select e.etat, e.empruntable, n.titre, n.deleted_at into x
    from ressources.exemplaire e
    join ressources.notice_media n on n.id = e.notice_media_id
   where e.id = new.exemplaire_id;
  if not found then
    return new; -- la clé étrangère refusera la ligne
  end if;
  if x.deleted_at is not null then
    raise exception 'La notice « % » a été supprimée : ses exemplaires ne s''empruntent plus.', x.titre;
  end if;
  if x.etat in ('perdu', 'retire') then
    raise exception 'Cet exemplaire de « % » est % : il ne peut pas être emprunté.', x.titre,
      case x.etat when 'perdu' then 'perdu' else 'retiré' end;
  end if;
  if not x.empruntable then
    raise exception 'Cet exemplaire de « % » se consulte sur place : il ne s''emprunte pas.', x.titre;
  end if;
  return new;
end $$;
comment on function ressources.verifier_emprunt() is 'Refuse l''emprunt d''un exemplaire perdu, retiré ou réservé à la consultation.';

create trigger verifier_emprunt
  before insert or update of exemplaire_id on ressources.emprunt_media
  for each row execute function ressources.verifier_emprunt();

-- Prêts et emprunts : qui a eu quoi, et quand.
create trigger journal_audit after insert or update or delete on ressources.pret
  for each row execute function audit.journaliser();
create trigger journal_audit after insert or update or delete on ressources.emprunt_media
  for each row execute function audit.journaliser();

commit;
