import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { DESTINATAIRES } from './validation-absences.service.js';

/** Qui fait l'appel. */
export interface Auteur {
  /** Le secrétariat voit toutes les séances ; un enseignant, seulement les siennes. */
  toutes: boolean;
  personneId: string | null;
  /** Compte à inscrire comme auteur ; null pour un super administrateur, qui n'est pas de l'établissement. */
  utilisateurId: string | null;
}
export interface Ligne {
  inscriptionCoursId: string;
  /** Minutes de retard ; null = absent. */
  retard: number | null;
}

const ETATS = {
  a_valider: sql`and ab.validee_le is null`,
  non_justifiees: sql`and ab.validee_le is not null and not ab.justifiee`,
  justifiees: sql`and ab.justifiee`,
};

/** Un appel oublié est rappelé pendant ce nombre de jours. */
const JOURS_RAPPEL = 14;
const NOM_COURS = sql`coalesce(s.libelle, c.libelle, cl.libelle)`;
/** Élève attendu à la séance (alias ic, i, s) : inscrit à cette date, et pas démissionnaire. */
const ATTENDU = sql`(s.debut::date >= ic.date_entree and (ic.date_sortie is null or ic.date_sortie > s.debut::date)
  and i.statut not in ('non_reinscrit', 'demission', 'annule'))`;

@Injectable()
export class AppelService {
  constructor(private readonly orgDb: OrganisationDb) {}

  /** Séances d'un jour, et appels oubliés des jours précédents. */
  jour(ctx: ContexteOrganisation, auteur: Auteur, date?: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: [{ jour, aujourdhui }] } = await tx.execute<{ jour: string; aujourdhui: string }>(sql`
        select coalesce(${date ?? null}::date, current_date)::text as jour, current_date::text as aujourdhui`);
      const attendus = sql`from pedagogie.inscription_cours ic join pedagogie.inscription i on i.id = ic.inscription_id where ic.cours_id = s.cours_id and ${ATTENDU}`;
      const colonnes = sql`
        select s.id, s.debut::date::text as date, to_char(s.debut, 'HH24:MI') as debut, to_char(s.fin, 'HH24:MI') as fin, ${NOM_COURS} as cours,
               sa.nom as salle, s.statut, s.appel_le is not null as fait, nullif(trim(concat_ws(' ', p.prenom, p.nom)), '') as enseignant,
               (select count(*)::int ${attendus}) as eleves,
               (select count(*)::int from suivi.absence ab where ab.seance_id = s.id and ab.retard_minutes is null) as absents,
               (select count(*)::int from suivi.absence ab where ab.seance_id = s.id and ab.retard_minutes is not null) as retards
          ${this.seances(auteur)}`;
      const { rows: seances } = await tx.execute(sql`${colonnes} and s.debut >= ${jour}::date and s.debut < ${jour}::date + 1 order by s.debut, cours`);
      const { rows: oublies } = await tx.execute(sql`
        ${colonnes} and s.debut >= current_date - ${JOURS_RAPPEL}::int and s.debut < current_date and s.appel_le is null and s.statut = 'prevue'
         and exists (select 1 ${attendus})
         order by s.debut desc, cours limit 100`);
      // Compte enseignant relié à aucune fiche : l'écran doit le dire, pas afficher « aucune séance ».
      const relie = auteur.toutes || (await tx.execute(sql`
        select 1 from personnes.enseignant where personne_id = ${auteur.personneId}::uuid and deleted_at is null`)).rows.length > 0;
      return { jour, aujourdhui, toutes: auteur.toutes, relie, seances, oublies };
    });
  }

  lire(ctx: ContexteOrganisation, auteur: Auteur, id: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => ({ seance: await this.seance(tx, auteur, id), eleves: await this.eleves(tx, auteur, id) }));
  }

  /** Remplace l'appel de la séance : tout élève absent de `lignes` est présent. */
  valider(ctx: ContexteOrganisation, auteur: Auteur, id: string, lignes: Ligne[]) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const seance = await this.seance(tx, auteur, id, true);
      if (seance.statut === 'annulee' || seance.statut === 'reportee') throw new ConflictException('Cette séance est annulée ou reportée : il n’y a pas d’appel à faire.');
      if (seance.future) throw new ConflictException('L’appel se fait le jour de la séance, pas avant.');
      const eleves = await this.eleves(tx, auteur, id);
      const connus = new Map(eleves.map((e) => [e.id, e]));
      const recues = new Map(lignes.map((l) => [l.inscriptionCoursId, l]));
      if (recues.size !== lignes.length) throw new BadRequestException('Un élève figure deux fois dans l’appel.');
      if (lignes.some((l) => !connus.has(l.inscriptionCoursId))) throw new ConflictException('La liste des élèves a changé. Rechargez la page et refaites l’appel.');

      // Une absence déjà validée ou justifiée par le secrétariat n'est plus modifiable par l'enseignant.
      const presents = eleves.filter((e) => !recues.has(e.id) && e.etat !== 'present' && !e.verrouille).map((e) => e.id);
      if (presents.length) {
        await tx.execute(sql`delete from suivi.absence where seance_id = ${id} and inscription_cours_id in (${sql.join(presents.map((x) => sql`${x}::uuid`), sql`, `)})`);
      }
      for (const l of lignes) {
        if (connus.get(l.inscriptionCoursId)!.verrouille) continue;
        // Une correction (absent → en retard) garde la justification et le motif.
        await tx.execute(sql`
          insert into suivi.absence (organisation_id, inscription_cours_id, seance_id, retard_minutes, saisie_par)
          values (${ctx.organisationId}, ${l.inscriptionCoursId}, ${id}, ${l.retard}, ${auteur.utilisateurId})
          on conflict (inscription_cours_id, seance_id) do update set retard_minutes = excluded.retard_minutes, saisie_par = excluded.saisie_par
           where suivi.absence.retard_minutes is distinct from excluded.retard_minutes`);
      }
      await tx.execute(sql`update pedagogie.seance set statut = 'realisee', appel_le = now(), appel_par = ${auteur.utilisateurId} where id = ${id}`);
      const apres = await this.eleves(tx, auteur, id);
      return { eleves: apres.length, absents: apres.filter((e) => e.etat === 'absent').length, retards: apres.filter((e) => e.etat === 'retard').length };
    });
  }

  /** Absences et retards à suivre par le secrétariat, les plus récents d'abord. */
  absences(ctx: ContexteOrganisation, f: { du?: string; au?: string; etat?: keyof typeof ETATS }) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: [bornes] } = await tx.execute<{ du: string; au: string }>(sql`
        select coalesce(${f.du ?? null}::date, current_date - 30)::text as du, coalesce(${f.au ?? null}::date, current_date)::text as au`);
      const { rows } = await tx.execute<{ total: number } & Record<string, unknown>>(sql`
        select ab.id, s.debut::date::text as date, to_char(s.debut, 'HH24:MI') as heure, ${NOM_COURS} as cours, e.id as eleve_id,
               trim(concat_ws(' ', p.nom, p.prenom)) as eleve, ab.retard_minutes as retard, ab.justifiee, ab.motif_id, ab.commentaire,
               ab.validee_le is not null as validee, ab.notifiee_le::date::text as prevenue_le, cardinality(${DESTINATAIRES}) as destinataires,
               m.libelle as motif, count(*) over ()::int as total
          from suivi.absence ab join pedagogie.seance s on s.id = ab.seance_id
          join pedagogie.inscription_cours ic on ic.id = ab.inscription_cours_id join pedagogie.inscription i on i.id = ic.inscription_id
          join personnes.eleve e on e.id = i.eleve_id join personnes.personne p on p.id = e.personne_id
          join pedagogie.cours c on c.id = ic.cours_id join pedagogie.classe cl on cl.id = c.classe_id
          left join socle.liste_valeur m on m.id = ab.motif_id
         where s.debut >= ${bornes.du}::date and s.debut < ${bornes.au}::date + 1
           ${f.etat ? ETATS[f.etat] : sql``}
         order by s.debut desc, eleve limit 300`);
      const { rows: motifs } = await tx.execute(sql`
        select id, libelle from socle.liste_valeur where type_liste = 'motif_absence' and actif order by ordre, libelle`);
      return { ...bornes, total: rows[0]?.total ?? 0, absences: rows.map(({ total: _total, ...r }) => r), motifs };
    });
  }

  /** Justifier vaut validation, sans e-mail : la famille s'est déjà manifestée. */
  justifier(ctx: ContexteOrganisation, auteurId: string | null, id: string, v: { justifiee: boolean; motifId: string | null; commentaire: string | null }) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      if (v.motifId && !(await tx.execute(sql`select 1 from socle.liste_valeur where id = ${v.motifId} and type_liste = 'motif_absence'`)).rows.length) {
        throw new BadRequestException('Motif d’absence inconnu.');
      }
      const { rowCount } = await tx.execute(sql`
        update suivi.absence set justifiee = ${v.justifiee}, motif_id = ${v.motifId}, commentaire = ${v.commentaire},
               validee_par = case when validee_le is null and ${v.justifiee}::boolean then ${auteurId}::uuid else validee_par end,
               validee_le = case when ${v.justifiee}::boolean then coalesce(validee_le, now()) else validee_le end where id = ${id}`);
      if (!rowCount) throw new NotFoundException('Absence introuvable : l’appel a peut-être été corrigé.');
    });
  }

  /** Séances de cours visibles par l'auteur. Un remplaçant noté sur la séance passe avant le professeur du cours. */
  private seances(auteur: Auteur): SQL {
    return sql`
      from pedagogie.seance s join pedagogie.cours c on c.id = s.cours_id join pedagogie.classe cl on cl.id = c.classe_id
      left join ressources.salle sa on sa.id = coalesce(s.salle_id, c.salle_id)
      left join personnes.enseignant en on en.id = coalesce(s.enseignant_id, c.enseignant_id)
      left join personnes.personne p on p.id = en.personne_id
     where s.type = 'cours' ${auteur.toutes ? sql`` : sql`and en.personne_id = ${auteur.personneId}::uuid and en.deleted_at is null`}`;
  }

  private async seance(tx: Tx, auteur: Auteur, id: string, verrou = false) {
    const { rows: [seance] } = await tx.execute<{ statut: string; future: boolean } & Record<string, unknown>>(sql`
      select s.id, s.debut::date::text as date, to_char(s.debut, 'HH24:MI') as debut, to_char(s.fin, 'HH24:MI') as fin, ${NOM_COURS} as cours,
             sa.nom as salle, s.statut, s.appel_le is not null as fait, s.debut::date > current_date as future,
             nullif(trim(concat_ws(' ', p.prenom, p.nom)), '') as enseignant
        ${this.seances(auteur)} and s.id = ${id} ${verrou ? sql`for no key update of s` : sql``}`);
    // Même réponse pour la séance d'un collègue : on ne confirme pas qu'elle existe.
    if (!seance) throw new NotFoundException('Séance introuvable, ou confiée à un autre enseignant.');
    return seance;
  }

  private async eleves(tx: Tx, auteur: Auteur, seanceId: string) {
    // Un élève déjà noté absent reste dans la liste, même s'il a quitté le cours depuis.
    const { rows } = await tx.execute<{ id: string; etat: 'present' | 'absent' | 'retard'; verrouille: boolean } & Record<string, unknown>>(sql`
      select ic.id, p.nom, p.prenom, to_char(ic.heure_passage, 'HH24:MI') as passage, ab.retard_minutes as retard,
             case when ab.id is null then 'present' when ab.retard_minutes is null then 'absent' else 'retard' end as etat,
             coalesce(ab.justifiee or ab.validee_le is not null, false) and not ${auteur.toutes}::boolean as verrouille
        from pedagogie.seance s join pedagogie.inscription_cours ic on ic.cours_id = s.cours_id
        join pedagogie.inscription i on i.id = ic.inscription_id join personnes.eleve e on e.id = i.eleve_id
        join personnes.personne p on p.id = e.personne_id
        left join suivi.absence ab on ab.inscription_cours_id = ic.id and ab.seance_id = s.id
       where s.id = ${seanceId} and (${ATTENDU} or ab.id is not null)
       order by ic.heure_passage nulls last, p.nom, p.prenom, ic.id`);
    return rows;
  }
}

/** Le suivi des absences montre des noms et des motifs : il faut aussi pouvoir lire les fiches. */
export function exigerSecretariat(toutes: boolean): void {
  if (!toutes) throw new ForbiddenException('Réservé au secrétariat.');
}
