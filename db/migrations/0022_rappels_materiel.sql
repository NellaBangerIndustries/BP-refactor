-- =============================================================================
--  Migration 0022 : rappels du matériel par e-mail, entretiens périodiques
-- -----------------------------------------------------------------------------
--  - ressources.rappel_envoye : un rappel ne part qu'une fois par échéance et par
--    destinataire. Une date changée est une nouvelle échéance.
--  - Un entretien périodique marqué réalisé crée le suivant.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

create table ressources.rappel_envoye (
  organisation_id  uuid not null references socle.organisation (id),
  destinataire     text not null check (destinataire in ('secretariat', 'emprunteur')),
  type             text not null check (type in ('entretien', 'intervention', 'pret', 'location')),
  objet_id         uuid not null,
  echeance         date not null,
  envoye_le        timestamptz not null default now(),
  primary key (organisation_id, destinataire, type, objet_id, echeance)
);
comment on table ressources.rappel_envoye is 'Rappels déjà partis par e-mail (src/materiel). Ni adresse ni contenu.';
comment on column ressources.rappel_envoye.objet_id is 'Entretien, intervention ou prêt, selon le type ; sans clé étrangère, la fiche peut être supprimée.';

alter table ressources.rappel_envoye enable row level security;
alter table ressources.rappel_envoye force row level security;
create policy isolation_organisation on ressources.rappel_envoye
  using (organisation_id = socle.organisation_courante()) with check (organisation_id = socle.organisation_courante());
grant select, insert, update, delete on ressources.rappel_envoye to scolarite_app;
grant select on ressources.rappel_envoye to scolarite_lecture;

-- Fait en avance : le rythme est gardé (date prévue + période). Fait en retard : on repart d'aujourd'hui.
create function ressources.creer_entretien_suivant() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  insert into ressources.maintenance (organisation_id, materiel_id, salle_id, libelle, periodicite_mois, date_prevue)
  select new.organisation_id, new.materiel_id, new.salle_id, new.libelle, new.periodicite_mois,
         (greatest(new.date_prevue, current_date) + make_interval(months => new.periodicite_mois))::date
   where not exists (select 1 from ressources.materiel m where m.id = new.materiel_id and m.deleted_at is not null)
     and not exists (select 1 from ressources.salle s where s.id = new.salle_id and s.deleted_at is not null)
     -- Déjà prévu (saisi à la main, ou case décochée puis recochée) : pas de doublon.
     and not exists (select 1 from ressources.maintenance x
                      where x.organisation_id = new.organisation_id and x.id <> new.id and not x.realisee
                        and x.materiel_id is not distinct from new.materiel_id and x.salle_id is not distinct from new.salle_id
                        and lower(x.libelle) = lower(new.libelle));
  return null;
end $$;

create trigger creer_entretien_suivant after update of realisee on ressources.maintenance
  for each row when (new.realisee and not old.realisee and new.periodicite_mois is not null)
  execute function ressources.creer_entretien_suivant();

commit;
