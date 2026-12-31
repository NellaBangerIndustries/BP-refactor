-- =============================================================================
--  Migration 0024 : interventions réalisées, cohérentes avec les prêts
-- -----------------------------------------------------------------------------
--  - ressources.prestation.date_realisation : vide tant que l'intervention n'est
--    pas faite (comme date_retour pour un prêt).
--  - Un matériel ou une salle n'est pas à la fois en intervention et sorti. Une
--    intervention non réalisée l'occupe de sa date jusqu'à aujourd'hui (ce jour-là
--    seulement si elle est à venir) ; un prêt non rendu, jusqu'à sa fin prévue, ou
--    aujourd'hui s'il est en retard. Ce qui est terminé se saisit librement.
--  - Le retour d'un prêt ne peut pas être dans le futur.
--  Les interventions déjà passées sont réputées réalisées : elles l'étaient par
--  définition jusqu'ici, et aucun rappel ne doit partir pour elles.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table ressources.prestation add column date_realisation date;
comment on column ressources.prestation.date_realisation is 'Jour où l''intervention a été faite ; NULL = pas encore réalisée.';

-- Tous les établissements : la règle FORCE est levée le temps de la transaction (voir 0008).
alter table ressources.prestation no force row level security;
update ressources.prestation set date_realisation = date_intervention where date_intervention < current_date;
alter table ressources.prestation force row level security;

create function ressources.verifier_pret_disponible() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  i record;
begin
  if new.date_retour > current_date then
    raise exception 'La date de retour ne peut pas être dans le futur : laissez-la vide tant que rien n''est revenu.';
  end if;
  if new.date_retour is not null then
    return new;
  end if;
  -- Un prêt et une intervention saisis au même instant passent l'un après l'autre.
  perform 1 from ressources.materiel where id = new.materiel_id for no key update;
  perform 1 from ressources.salle where id = new.salle_id for no key update;
  select p.description, p.date_intervention into i from ressources.prestation p
   where p.date_realisation is null and (p.materiel_id = new.materiel_id or p.salle_id = new.salle_id)
     and p.date_intervention <= greatest(new.date_fin_prevue, current_date)
     and greatest(p.date_intervention, current_date) >= new.date_debut
   order by p.date_intervention limit 1;
  if found then
    raise exception 'Indisponible : l''intervention « % » du % n''est pas réalisée. Marquez-la réalisée, ou choisissez d''autres dates.',
      left(i.description, 60), to_char(i.date_intervention, 'DD/MM/YYYY');
  end if;
  return new;
end $$;
create trigger verifier_pret_disponible before insert or update of materiel_id, salle_id, date_debut, date_fin_prevue, date_retour on ressources.pret
  for each row execute function ressources.verifier_pret_disponible();

create function ressources.verifier_intervention() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  p record;
begin
  if new.date_realisation > current_date then
    raise exception 'La date de réalisation ne peut pas être dans le futur : laissez-la vide tant que l''intervention n''est pas faite.';
  end if;
  if new.date_realisation is not null then
    return new;
  end if;
  perform 1 from ressources.materiel where id = new.materiel_id for no key update;
  perform 1 from ressources.salle where id = new.salle_id for no key update;
  select x.date_debut, x.date_fin_prevue into p from ressources.pret x
   where x.date_retour is null and (x.materiel_id = new.materiel_id or x.salle_id = new.salle_id)
     and x.date_debut <= greatest(new.date_intervention, current_date)
     and greatest(x.date_fin_prevue, current_date) >= new.date_intervention
   order by x.date_debut limit 1;
  if found then
    raise exception 'Indisponible : un prêt ou une location est enregistré du % au %. Enregistrez d''abord son retour, ou choisissez une autre date.',
      to_char(p.date_debut, 'DD/MM/YYYY'), to_char(p.date_fin_prevue, 'DD/MM/YYYY');
  end if;
  return new;
end $$;
create trigger verifier_intervention before insert or update of materiel_id, salle_id, date_intervention, date_realisation on ressources.prestation
  for each row execute function ressources.verifier_intervention();

commit;
