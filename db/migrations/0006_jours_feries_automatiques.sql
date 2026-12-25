-- =============================================================================
--  Migration 0006 : jours fériés ajoutés d'office aux jours fermés
-- -----------------------------------------------------------------------------
--  - Une année scolaire créée reçoit, en jours fermés (tous sites), les jours
--    fériés compris entre ses dates de début et de fin.
--  - Si ses dates changent, seuls les fériés de la période nouvellement couverte
--    sont ajoutés : un férié retiré à la main ne revient pas.
--  - Ce sont des jours fermés ordinaires : libellé modifiable, suppression possible.
--  - Établissement en Alsace-Moselle (Bas-Rhin, Haut-Rhin, Moselle) : Vendredi
--    saint et 26 décembre en plus ; cocher le réglage plus tard les ajoute aux
--    années existantes (le décocher ne retire rien).
--  Calcul identique à src/calendrier/jours-feries.ts (Pâques par l'algorithme de
--  Meeus/Jones/Butcher) ; un test e2e compare les deux sur deux siècles.
-- =============================================================================

\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

alter table socle.organisation add column alsace_moselle boolean not null default false;
comment on column socle.organisation.alsace_moselle is
  'Bas-Rhin, Haut-Rhin ou Moselle : Vendredi saint et Saint-Étienne (26 décembre) fériés en plus.';

-- Jours fériés en France entre deux dates (incluses).
create function socle.jours_feries(p_debut date, p_fin date, p_alsace_moselle boolean default false)
returns table (jour date, nom text)
language plpgsql immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  a int; b int; c int; d int; e int; f int; g int; h int; i int; k int; l int; m int;
  paques date;
begin
  if p_debut is null or p_fin is null or p_fin < p_debut then
    return;
  end if;
  for annee in extract(year from p_debut)::int .. extract(year from p_fin)::int loop
    -- Dimanche de Pâques (calendrier grégorien) ; valeurs positives : / et % comme en JavaScript.
    a := annee % 19;
    b := annee / 100;
    c := annee % 100;
    d := b / 4;
    e := b % 4;
    f := (b + 8) / 25;
    g := (b - f + 1) / 3;
    h := (19 * a + b - d - g + 15) % 30;
    i := c / 4;
    k := c % 4;
    l := (32 + 2 * e + 2 * i - h - k) % 7;
    m := (a + 11 * h + 22 * l) / 451;
    paques := make_date(annee, (h + l - 7 * m + 114) / 31, (h + l - 7 * m + 114) % 31 + 1);

    return query
      select v.jour, v.nom
        from (values
          (make_date(annee, 1, 1),   'Jour de l’an', false),
          (paques - 2,               'Vendredi saint', true),
          (paques + 1,               'Lundi de Pâques', false),
          (make_date(annee, 5, 1),   'Fête du Travail', false),
          (make_date(annee, 5, 8),   'Victoire 1945', false),
          (paques + 39,              'Ascension', false),
          (paques + 50,              'Lundi de Pentecôte', false),
          (make_date(annee, 7, 14),  'Fête nationale', false),
          (make_date(annee, 8, 15),  'Assomption', false),
          (make_date(annee, 11, 1),  'Toussaint', false),
          (make_date(annee, 11, 11), 'Armistice 1918', false),
          (make_date(annee, 12, 25), 'Noël', false),
          (make_date(annee, 12, 26), 'Saint-Étienne', true)
        ) as v (jour, nom, alsace_moselle)
       where v.jour between p_debut and p_fin
         and (p_alsace_moselle or not v.alsace_moselle)
       order by v.jour;
  end loop;
end $$;
comment on function socle.jours_feries(date, date, boolean) is
  'Jours fériés en France entre deux dates incluses (Alsace-Moselle : Vendredi saint et 26 décembre en plus).';

-- Année créée ou dates changées : fériés de la période (nouvellement) couverte, sans doublon.
create function socle.fermer_jours_feries() returns trigger
language plpgsql
as $$
begin
  insert into socle.jour_ferme (organisation_id, annee_scolaire_id, date_fermeture, libelle)
  select new.organisation_id, new.id, f.jour, f.nom
    from socle.jours_feries(new.date_debut, new.date_fin,
           coalesce((select o.alsace_moselle from socle.organisation o where o.id = new.organisation_id), false)) f
   where tg_op = 'INSERT' or f.jour not between old.date_debut and old.date_fin
  on conflict do nothing;  -- index unique (année, site, date) : un jour déjà fermé est laissé tel quel
  return null;
end $$;

create trigger fermer_jours_feries after insert on socle.annee_scolaire
  for each row execute function socle.fermer_jours_feries();
create trigger fermer_jours_feries_dates after update of date_debut, date_fin on socle.annee_scolaire
  for each row when (old.date_debut is distinct from new.date_debut or old.date_fin is distinct from new.date_fin)
  execute function socle.fermer_jours_feries();

-- Passage en Alsace-Moselle : les deux fériés locaux s'ajoutent aux années existantes.
create function socle.fermer_jours_feries_alsace_moselle() returns trigger
language plpgsql
as $$
begin
  insert into socle.jour_ferme (organisation_id, annee_scolaire_id, date_fermeture, libelle)
  select a.organisation_id, a.id, f.jour, f.nom
    from socle.annee_scolaire a
    cross join lateral socle.jours_feries(a.date_debut, a.date_fin, true) f
   where a.organisation_id = new.id
     and f.nom in ('Vendredi saint', 'Saint-Étienne')
  on conflict do nothing;
  return null;
end $$;

create trigger fermer_jours_feries_alsace_moselle after update of alsace_moselle on socle.organisation
  for each row when (new.alsace_moselle and not old.alsace_moselle)
  execute function socle.fermer_jours_feries_alsace_moselle();

-- Années déjà créées : on les complète une fois, sans doublon. Tous les établissements
-- sont concernés : la règle FORCE est levée le temps de cette transaction (le propriétaire
-- des tables y est soumis sinon) puis rétablie avant le COMMIT.
alter table socle.organisation no force row level security;
alter table socle.annee_scolaire no force row level security;
alter table socle.jour_ferme no force row level security;

insert into socle.jour_ferme (organisation_id, annee_scolaire_id, date_fermeture, libelle)
select a.organisation_id, a.id, f.jour, f.nom
  from socle.annee_scolaire a
  join socle.organisation o on o.id = a.organisation_id
 cross join lateral socle.jours_feries(a.date_debut, a.date_fin, o.alsace_moselle) f
on conflict do nothing;

alter table socle.organisation force row level security;
alter table socle.annee_scolaire force row level security;
alter table socle.jour_ferme force row level security;

commit;
