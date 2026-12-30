import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb } from '../db/organisation-db.service.js';
import { type AbsenceSignalee, CourrielsService } from '../mail/courriels.service.js';

/**
 * Adresses à prévenir pour une personne (alias p) : lui-même s'il est majeur, sinon les
 * responsables de tous ses foyers. Date de naissance inconnue : un élève est traité comme mineur, les
 * autres (enseignant, parent) comme majeurs.
 */
export const DESTINATAIRES = sql`(
  select coalesce(array_agg(distinct r.email), '{}') from personnes.personne r
   where r.email like '%@%' and r.deleted_at is null
     and case when p.date_naissance <= current_date - interval '18 years'
                or (p.date_naissance is null and not exists (select 1 from personnes.eleve el where el.personne_id = p.id and el.deleted_at is null)) then r.id = p.id
              else r.id <> p.id and r.id in (
                select autre.personne_id from personnes.membre_foyer m
                  join personnes.foyer f on f.id = m.foyer_id and f.deleted_at is null
                  join personnes.membre_foyer autre on autre.foyer_id = f.id
                 where m.personne_id = p.id and autre.role in ('responsable_1', 'responsable_2')) end)`;

/** Messages envoyés en même temps. */
const PARALLELE = 5;

@Injectable()
export class ValidationAbsencesService {
  private readonly logger = new Logger(ValidationAbsencesService.name);

  constructor(
    private readonly orgDb: OrganisationDb,
    private readonly courriels: CourrielsService,
  ) {}

  /**
   * Valide des absences, puis prévient les familles : un message par élève et par destinataire.
   * Ni un retard ni une absence déjà justifiée ne donnent lieu à un e-mail. Seule la demande qui valide
   * une absence écrit à la famille ; `renvoyer` sert aux messages qui ne sont pas partis.
   */
  async valider(ctx: ContexteOrganisation, auteurId: string | null, ids: string[], renvoyer: boolean) {
    const liste = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    const { validees, aPrevenir } = await this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        update suivi.absence set validee_le = now(), validee_par = ${auteurId}
         where id in (${liste}) and validee_le is null returning id`);
      const cibles = renvoyer ? liste : rows.length ? sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `) : null;
      if (!cibles) return { validees: 0, aPrevenir: [] };
      const { rows: eleves } = await tx.execute<{
        ids: string[]; eleve: string; prenom: string; absences: AbsenceSignalee[]; destinataires: string[];
        etablissement: string; telephone: string | null; email: string | null;
      }>(sql`
        select array_agg(ab.id::text order by s.debut) as ids, trim(concat_ws(' ', p.prenom, p.nom)) as eleve, p.prenom,
               json_agg(json_build_object('date', s.debut::date, 'heure', to_char(s.debut, 'HH24:MI'), 'cours', coalesce(s.libelle, cl.libelle)) order by s.debut) as absences,
               ${DESTINATAIRES} as destinataires, o.nom as etablissement,
               (array_agg(si.telephone order by s.debut desc))[1] as telephone, (array_agg(si.email order by s.debut desc))[1] as email
          from suivi.absence ab join pedagogie.seance s on s.id = ab.seance_id
          join pedagogie.inscription_cours ic on ic.id = ab.inscription_cours_id join pedagogie.inscription i on i.id = ic.inscription_id
          join personnes.eleve e on e.id = i.eleve_id join personnes.personne p on p.id = e.personne_id
          join pedagogie.cours c on c.id = ic.cours_id join pedagogie.classe cl on cl.id = c.classe_id
          join socle.site si on si.id = c.site_id join socle.organisation o on o.id = ab.organisation_id
         where ab.id in (${cibles}) and ab.notifiee_le is null and ab.retard_minutes is null and not ab.justifiee
         group by p.id, o.id order by eleve`);
      return { validees: rows.length, aPrevenir: eleves };
    });

    const prevenus: string[] = [];
    const echecs: string[] = [];
    /** Un responsable prévenu, pas l'autre : renvoyer doublerait le premier message, le secrétariat doit appeler. */
    const partiels: string[] = [];
    const sansAdresse = aPrevenir.filter((e) => !e.destinataires.length).map((e) => e.eleve);
    const file = aPrevenir.filter((e) => e.destinataires.length);
    const suivant = async (): Promise<void> => {
      for (let e = file.shift(); e; e = file.shift()) {
        const { destinataires, eleve, ids: absences, ...message } = e;
        const envois = await Promise.allSettled(destinataires.map((a) => this.courriels.absences(a, message)));
        const partis = envois.filter((r) => r.status === 'fulfilled').length;
        // L'adresse n'est pas écrite dans le journal du serveur.
        for (const r of envois) if (r.status === 'rejected') this.logger.error(`E-mail d'absence non parti : ${r.reason instanceof Error ? r.reason.message.replace(/\S+@\S+/g, '…') : 'erreur inconnue'}`);
        if (!partis) {
          echecs.push(eleve);
          continue;
        }
        prevenus.push(eleve);
        if (partis < destinataires.length) partiels.push(eleve);
        // Sans serveur d'e-mails, le message est resté dans un fichier : la famille n'est pas prévenue.
        if (this.courriels.reel) await this.noter(ctx, absences);
      }
    };
    await Promise.all(Array.from({ length: PARALLELE }, suivant));
    return { validees, prevenus: prevenus.length, echecs: echecs.sort(), partiels: partiels.sort(), sansAdresse, reel: this.courriels.reel };
  }

  private async noter(ctx: ContexteOrganisation, ids: string[]) {
    await this.orgDb.withOrganisation(ctx, (tx) =>
      tx.execute(sql`update suivi.absence set notifiee_le = now() where id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`));
  }
}
