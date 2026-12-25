-- =============================================================================
--  Migration 0005 : numéro d'élève attribué automatiquement
-- -----------------------------------------------------------------------------
--  Format AANNNNN : AA = année scolaire de l'inscription (26 pour 2026-2027,
--  d'août à juillet), NNNNN = rang dans cette année, de 00001 à 99999.
--  Ex. 2600001, 2600002… puis 2700001 à l'année suivante.
--  L'année vient de date_premiere_inscription si elle est remplie, sinon de la
--  date du jour (à Paris).
--  Un numéro saisi (reprise d'un ancien logiciel) est gardé tel quel ; s'il
--  occupe déjà un numéro de la suite, celui-ci est sauté.
--  Compteur par établissement et par année, verrouillé jusqu'au COMMIT (comme la
--  numérotation des factures) : deux créations simultanées n'ont jamais le même
--  numéro.
-- =============================================================================

\set ON_ERROR_STOP on

begin;
set local lock_timeout = '10s';

create table personnes.compteur_eleve (
  organisation_id  uuid not null references socle.organisation (id),
  annee            smallint not null check (annee between 2000 and 2099),  -- début de l'année scolaire
  dernier_numero   integer not null default 0 check (dernier_numero between 0 and 99999),
  updated_at       timestamptz not null default now(),
  primary key (organisation_id, annee)
);
comment on table personnes.compteur_eleve is 'Dernier numéro d''élève attribué automatiquement, par établissement et par année scolaire.';

alter table personnes.compteur_eleve enable row level security;
alter table personnes.compteur_eleve force row level security;
create policy isolation_organisation on personnes.compteur_eleve
  using (organisation_id = socle.organisation_courante())
  with check (organisation_id = socle.organisation_courante());
create trigger maj_updated_at before update on personnes.compteur_eleve
  for each row execute function socle.maj_updated_at();
-- Pas de suppression : la suite d'une année ne doit pas repartir de zéro.
grant select, insert, update on personnes.compteur_eleve to scolarite_app;
grant select on personnes.compteur_eleve to scolarite_lecture;

create function personnes.numeroter_eleve() returns trigger
language plpgsql
as $$
declare
  v_jour   date := coalesce(new.date_premiere_inscription, (now() at time zone 'Europe/Paris')::date);
  -- Année scolaire : à partir d'août, c'est celle qui commence.
  v_annee  smallint := extract(year from v_jour)::int - case when extract(month from v_jour) >= 8 then 0 else 1 end;
  v_numero integer;
  v_texte  text;
begin
  if nullif(btrim(new.numero_eleve), '') is not null then
    return new;
  end if;
  if v_annee not between 2000 and 2099 then
    raise exception 'Année d''inscription hors des années 2000 à 2099 : %.', v_jour using errcode = 'P0001';
  end if;
  loop
    insert into personnes.compteur_eleve as c (organisation_id, annee, dernier_numero)
    values (new.organisation_id, v_annee, 1)
    on conflict (organisation_id, annee) do update set dernier_numero = c.dernier_numero + 1
    returning dernier_numero into v_numero;
    -- Au-delà de 99999, la contrainte du compteur refuse l'incrément (le format reste sur 7 chiffres).
    v_texte := lpad((v_annee % 100)::text, 2, '0') || lpad(v_numero::text, 5, '0');
    exit when not exists (select 1 from personnes.eleve where organisation_id = new.organisation_id and numero_eleve = v_texte);
  end loop;
  new.numero_eleve := v_texte;
  return new;
end $$;

create trigger numeroter before insert on personnes.eleve
  for each row execute function personnes.numeroter_eleve();

comment on column personnes.eleve.numero_eleve is
  'Laissé vide à la création : attribué automatiquement, AANNNNN (année scolaire d''inscription + rang), par établissement.';

commit;
