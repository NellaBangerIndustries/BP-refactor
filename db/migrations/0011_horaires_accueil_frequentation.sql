-- =============================================================================
--  Migration 0011 : deux types d'horaires par site
-- -----------------------------------------------------------------------------
--  - horaires_accueil : quand l'accueil reçoit le public.
--  - horaires_frequentation : quand les élèves peuvent être présents sur le site.
--  La colonne horaires devient horaires_accueil (rien n'est perdu) ; la fréquentation
--  part vide. Format des deux : {"lundi": "9h-12h, 14h-18h30"}, un jour absent = fermé.
--  Contrôle posé en NOT VALID : une ancienne saisie libre ne bloque pas la migration,
--  elle est à corriger à la prochaine modification du site.
-- =============================================================================
\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

create function socle.horaires_valides(p jsonb) returns boolean
language sql immutable parallel safe as $$
  select case when jsonb_typeof(p) <> 'object' then false else not exists (
    select 1 from jsonb_each(p) as j (jour, plages)
     where jour not in ('lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche')
        or jsonb_typeof(plages) <> 'string'
        or plages #>> '{}' !~ '^((1?\d|2[0-3])h([0-5]\d)?-((1?\d|2[0-3])h([0-5]\d)?|24h))(, (1?\d|2[0-3])h([0-5]\d)?-((1?\d|2[0-3])h([0-5]\d)?|24h))*$'
  ) end
$$;
comment on function socle.horaires_valides(jsonb) is 'Horaires de la semaine : {"lundi": "9h-12h, 14h-18h30"}. Jour absent = fermé.';

alter table socle.site rename column horaires to horaires_accueil;
alter table socle.site add column horaires_frequentation jsonb not null default '{}'::jsonb;
alter table socle.site
  add constraint site_horaires_accueil_valides check (socle.horaires_valides(horaires_accueil)) not valid,
  add constraint site_horaires_frequentation_valides check (socle.horaires_valides(horaires_frequentation)) not valid;

comment on column socle.site.horaires_accueil is 'Quand l''accueil du site reçoit le public (familles, visiteurs).';
comment on column socle.site.horaires_frequentation is 'Quand les élèves peuvent être présents sur le site (cours, répétitions).';

commit;
