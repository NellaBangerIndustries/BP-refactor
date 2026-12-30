import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Interval, Timeout } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DESTINATAIRES } from '../appel/validation-absences.service.js';
import { OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { CourrielsService } from '../mail/courriels.service.js';
import { lireRappels, lireReglages, type Rappel } from './rappels.js';

type Destinataire = 'secretariat' | 'emprunteur';
interface Message { destinataire: Destinataire; rappels: Rappel[]; adresses: string[]; envoyer: (adresse: string) => Promise<unknown> }

const UNE_HEURE = 3_600_000;

/**
 * Rappels par e-mail : un récapitulatif des nouvelles échéances au secrétariat, un message à chaque
 * emprunteur avant la fin de son prêt. Vérifié toutes les heures et au démarrage : un hébergement qui
 * s'endort rattrape ce qui manque à son réveil. `ressources.rappel_envoye` empêche tout doublon.
 */
@Injectable()
export class EnvoiRappelsService {
  private readonly logger = new Logger(EnvoiRappelsService.name);
  private enCours = false;

  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly orgDb: OrganisationDb,
    private readonly courriels: CourrielsService,
  ) {}

  @Timeout(60_000)
  auDemarrage() {
    return this.verifier();
  }

  @Interval(UNE_HEURE)
  chaqueHeure() {
    return this.verifier();
  }

  private async verifier() {
    // Les tests appellent envoyer() eux-mêmes : aucun envoi ne part tout seul pendant ce temps.
    if (this.enCours || process.env.NODE_ENV === 'test') return;
    this.enCours = true;
    try {
      const { rows } = await this.db.execute<{ id: string }>(sql`select id from authentification.lister_organisations()`);
      for (const { id } of rows) {
        // Un établissement en erreur ne prive pas les autres de leurs rappels.
        await this.envoyer(id, true).catch((erreur: unknown) => this.signaler(erreur));
      }
    } catch (erreur) {
      this.signaler(erreur);
    } finally {
      this.enCours = false;
    }
  }

  /** Envoie les rappels pas encore partis d'un établissement ; `enJournee` : seulement entre 7 h et 20 h, heure locale. */
  async envoyer(organisationId: string, enJournee = false): Promise<Record<Destinataire, number>> {
    const ctx = { organisationId };
    // Réservés avant l'envoi : deux serveurs, ou un arrêt en plein envoi, n'écrivent jamais deux fois.
    const messages = await this.orgDb.withOrganisation(ctx, (tx) => this.preparer(tx, enJournee));
    const partis = { secretariat: 0, emprunteur: 0 };
    for (const m of messages) {
      const envois = await Promise.allSettled(m.adresses.map((a) => m.envoyer(a)));
      for (const r of envois) if (r.status === 'rejected') this.signaler(r.reason);
      if (envois.some((r) => r.status === 'fulfilled')) partis[m.destinataire]++;
      // Personne ne l'a reçu : le rappel est rendu, il sera retenté dans une heure.
      else await this.orgDb.withOrganisation(ctx, (tx) => tx.execute(sql`
        delete from ressources.rappel_envoye where destinataire = ${m.destinataire} and (type, objet_id, echeance) in (${this.cles(m.rappels)})`));
    }
    return partis;
  }

  private async preparer(tx: Tx, enJournee: boolean): Promise<Message[]> {
    const { rows: [org] } = await tx.execute<{ nom: string; demo: boolean; heure: number; telephone: string | null; email: string | null }>(sql`
      select o.nom, coalesce(o.parametres ->> 'donnees_de_demonstration', '') = 'true' as demo, extract(hour from now())::int as heure, s.telephone, s.email
        from socle.organisation o
        left join lateral (select telephone, email from socle.site where actif and deleted_at is null and coalesce(telephone, email) is not null order by created_at, id limit 1) s on true
       where o.id = socle.organisation_courante()`);
    // Données fictives : leurs adresses n'existent pas.
    if (!org || (org.demo && this.courriels.reel)) return [];
    if (enJournee && (org.heure < 7 || org.heure >= 20)) return [];

    const reglages = await lireReglages(tx);
    const rappels = await lireRappels(tx, reglages);
    const messages: Message[] = [];

    if (reglages.email_secretariat === 'oui') {
      const adresses = await this.secretariat(tx);
      const nouveaux = adresses.length ? await this.reserver(tx, 'secretariat', rappels) : [];
      if (nouveaux.length) messages.push({ destinataire: 'secretariat', rappels: nouveaux, adresses, envoyer: (a) => this.courriels.rappelsMateriel(a, org.nom, nouveaux) });
    }
    if (reglages.email_emprunteur === 'oui') {
      // Un rappel, pas une relance : une échéance déjà passée est laissée au secrétariat.
      const prets = rappels.filter((r) => (r.type === 'pret' || r.type === 'location') && r.jours >= 0);
      const adresses = await this.emprunteurs(tx, prets);
      for (const pret of await this.reserver(tx, 'emprunteur', prets.filter((p) => adresses.get(p.id)?.length))) {
        messages.push({ destinataire: 'emprunteur', rappels: [pret], adresses: adresses.get(pret.id)!, envoyer: (a) => this.courriels.finDePret(a, pret, { etablissement: org.nom, telephone: org.telephone, email: org.email }) });
      }
    }
    return messages;
  }

  private cles(rappels: Rappel[]) {
    return sql.join(rappels.map((r) => sql`(${r.type}::text, ${r.id}::uuid, ${r.echeance}::date)`), sql`, `);
  }

  /** Note les rappels comme envoyés et renvoie ceux qui ne l'étaient pas encore. */
  private async reserver(tx: Tx, destinataire: Destinataire, rappels: Rappel[]): Promise<Rappel[]> {
    if (!rappels.length) return [];
    const { rows } = await tx.execute<{ type: string; objet_id: string }>(sql`
      insert into ressources.rappel_envoye (organisation_id, destinataire, type, objet_id, echeance)
      select socle.organisation_courante(), ${destinataire}, v.* from (values ${this.cles(rappels)}) v
      on conflict do nothing returning type, objet_id`);
    const nouveaux = new Set(rows.map((r) => `${r.type}:${r.objet_id}`));
    return rappels.filter((r) => nouveaux.has(`${r.type}:${r.id}`));
  }

  /** Comptes du secrétariat ; à défaut, tous ceux qui gèrent le matériel. */
  private async secretariat(tx: Tx): Promise<string[]> {
    const { rows } = await tx.execute<{ email: string; secretariat: boolean }>(sql`
      select u.email, bool_or(r.code = 'secretariat') as secretariat
        from socle.utilisateur u
        join socle.attribution_role a on a.utilisateur_id = u.id
        join socle.role r on r.id = a.role_id
        join socle.role_permission p on p.role_id = r.id and p.permission_code = 'materiel.gerer'
       where u.actif and u.deleted_at is null
       group by u.email order by u.email`);
    const comptes = rows.filter((r) => r.secretariat);
    return (comptes.length ? comptes : rows).map((r) => r.email);
  }

  private async emprunteurs(tx: Tx, prets: Rappel[]): Promise<Map<string, string[]>> {
    if (!prets.length) return new Map();
    const { rows } = await tx.execute<{ id: string; adresses: string[] }>(sql`
      select t.id, ${DESTINATAIRES} as adresses
        from ressources.pret t join personnes.personne p on p.id = t.emprunteur_id and p.deleted_at is null
       where t.id in (${sql.join(prets.map((r) => sql`${r.id}::uuid`), sql`, `)})`);
    return new Map(rows.map((r) => [r.id, r.adresses]));
  }

  /** Sans adresse e-mail dans le journal du serveur. */
  private signaler(erreur: unknown) {
    this.logger.error(`Rappels du matériel : ${erreur instanceof Error ? erreur.message.replace(/\S+@\S+/g, '…') : 'erreur inconnue'}`);
  }
}
