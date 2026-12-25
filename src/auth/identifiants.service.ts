import { BadRequestException, Injectable, Logger, NotFoundException, type OnModuleDestroy } from '@nestjs/common';
import { PasswordHasher, SessionService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { CourrielsService } from '../mail/courriels.service.js';
import { type Compte, decoderIdentifiant, encoderIdentifiant, type IdentifiantSession } from './compte.js';
import { ComptesService } from './comptes.service.js';
import { JetonsService } from './jetons.service.js';
import { defautMotDePasse } from './mot-de-passe.js';

const LIEN_INVALIDE = 'Ce lien n’est plus valable : il a expiré ou a déjà servi. Demandez-en un nouveau.';

const identifiantDe = (compte: Compte): IdentifiantSession =>
  compte.type === 'super_admin' ? { type: 'super_admin', id: compte.id } : { type: 'utilisateur', organisationId: compte.organisation.id, id: compte.id };

/**
 * Mot de passe et adresse de connexion : oubli, invitation, changement.
 * PasswordResetService de @nestjs/authentication ne convient pas ici : il suppose un compte par
 * e-mail, alors qu'une même adresse peut avoir un compte dans plusieurs établissements.
 */
@Injectable()
export class IdentifiantsService implements OnModuleDestroy {
  private readonly logger = new Logger(IdentifiantsService.name);
  private readonly enCours = new Set<Promise<void>>();

  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly orgDb: OrganisationDb,
    private readonly comptes: ComptesService,
    private readonly jetons: JetonsService,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly courriels: CourrielsService,
  ) {}

  /** À l'arrêt, laisse partir les e-mails en cours. */
  async onModuleDestroy() {
    await Promise.allSettled(this.enCours);
  }

  /**
   * Rend la main tout de suite, avant même de chercher le compte : ni la réponse ni sa durée
   * ne disent si l'adresse est connue.
   */
  demanderReinitialisation(email: string): void {
    this.enArrierePlan(async () => {
      for (const c of await this.comptes.candidats(email)) {
        const compte = encoderIdentifiant(c.identifiant);
        if (await this.jetons.recent(compte, 'mot_de_passe')) continue;
        const jeton = await this.jetons.creer(compte, 'mot_de_passe', email);
        // Plateforme : le jeton ne sert qu'à espacer les messages, il n'est jamais envoyé.
        if (c.identifiant.type === 'super_admin') await this.courriels.plateforme(email);
        else await this.courriels.reinitialisation(email, c.libelle, jeton);
      }
    });
  }

  /** Lien d'invitation (nouveau compte) ou nouveau lien demandé par l'administration. */
  async inviter(ctx: ContexteOrganisation, utilisateurId: string): Promise<void> {
    const u = await this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows } = await tx.execute<{ email: string; nom: string }>(sql`
        select u.email, o.nom from socle.utilisateur u join socle.organisation o on o.id = u.organisation_id
         where u.id = ${utilisateurId} and u.actif and u.deleted_at is null`);
      return rows[0];
    });
    if (!u) throw new NotFoundException('Utilisateur introuvable ou désactivé.');
    const compte = encoderIdentifiant({ type: 'utilisateur', organisationId: ctx.organisationId, id: utilisateurId });
    await this.courriels.invitation(u.email, u.nom, await this.jetons.creer(compte, 'invitation', u.email));
  }

  async reinitialiser(jeton: string, motDePasse: string): Promise<void> {
    const lu = await this.jetons.lire(jeton);
    const id = lu && lu.objet !== 'email' ? decoderIdentifiant(lu.compte) : null;
    if (!lu || id?.type !== 'utilisateur') throw new BadRequestException(LIEN_INVALIDE);
    this.exiger(motDePasse, lu.email);
    const hash = await this.hasher.hash(motDePasse);
    await this.orgDb.withOrganisation({ organisationId: id.organisationId, utilisateurId: id.id }, async (tx) => {
      if (!(await this.jetons.consommer(tx, jeton))) throw new BadRequestException(LIEN_INVALIDE);
      // Seulement si le compte est actif et que l'adresse est toujours celle qui a reçu le lien.
      const r = await tx.execute(sql`
        update socle.utilisateur set mot_de_passe_hash = ${hash}
         where id = ${id.id} and actif and deleted_at is null and lower(email) = lower(${lu.email})`);
      if (!r.rowCount) throw new BadRequestException(LIEN_INVALIDE);
      await this.jetons.supprimerDuCompte(tx, lu.compte);
    });
    await this.sessions.revokeAll(lu.compte);
    this.prevenir(lu.email, 'mot_de_passe');
  }

  /** Changement par la personne connectée ; ses autres appareils sont déconnectés. */
  async changerMotDePasse(compte: Compte, sessionId: string, actuel: string, nouveau: string): Promise<void> {
    await this.verifierActuel(compte, actuel);
    if (actuel === nouveau) throw new BadRequestException('Le nouveau mot de passe est identique à l’actuel.');
    this.exiger(nouveau, compte.email);
    const hash = await this.hasher.hash(nouveau);
    const id = identifiantDe(compte);
    const cle = encoderIdentifiant(id);
    await this.dansSonEspace(id, async (tx) => {
      await tx.execute(id.type === 'super_admin'
        ? sql`update authentification.super_administrateur set mot_de_passe_hash = ${hash} where id = ${id.id}`
        : sql`update socle.utilisateur set mot_de_passe_hash = ${hash} where id = ${id.id}`);
      await this.jetons.supprimerDuCompte(tx, cle);
    });
    await this.sessions.revokeAll(cle, { except: sessionId });
    this.prevenir(compte.email, 'mot_de_passe');
  }

  /** L'adresse ne change qu'une fois confirmée depuis la nouvelle boîte. */
  async demanderChangementEmail(compte: Compte, actuel: string, email: string): Promise<void> {
    if (compte.type === 'super_admin') throw new BadRequestException('L’adresse d’un super administrateur se change sur le serveur.');
    await this.verifierActuel(compte, actuel);
    if (email.toLowerCase() === compte.email.toLowerCase()) throw new BadRequestException('C’est déjà votre adresse.');
    const jeton = await this.jetons.creer(encoderIdentifiant(identifiantDe(compte)), 'email', email);
    await this.courriels.confirmationAdresse(email, compte.organisation.nom, jeton);
  }

  async confirmerEmail(jeton: string): Promise<void> {
    const lu = await this.jetons.lire(jeton);
    const id = lu?.objet === 'email' ? decoderIdentifiant(lu.compte) : null;
    if (!lu || id?.type !== 'utilisateur') throw new BadRequestException(LIEN_INVALIDE);
    const ancienne = await this.orgDb.withOrganisation({ organisationId: id.organisationId, utilisateurId: id.id }, async (tx) => {
      if (!(await this.jetons.consommer(tx, jeton))) throw new BadRequestException(LIEN_INVALIDE);
      const { rows } = await tx.execute<{ email: string }>(sql`
        select email from socle.utilisateur where id = ${id.id} and actif and deleted_at is null for update`);
      if (!rows[0]) throw new BadRequestException(LIEN_INVALIDE);
      await tx.execute(sql`update socle.utilisateur set email = ${lu.email} where id = ${id.id}`);
      await this.jetons.supprimerDuCompte(tx, lu.compte);
      return rows[0].email;
    });
    this.prevenir(ancienne, 'email');
  }

  private async verifierActuel(compte: Compte, motDePasse: string): Promise<void> {
    const id = identifiantDe(compte);
    const hash = await this.dansSonEspace(id, async (tx) => {
      const { rows } = await tx.execute<{ hash: string | null }>(id.type === 'super_admin'
        ? sql`select mot_de_passe_hash as hash from authentification.super_administrateur where id = ${id.id}`
        : sql`select mot_de_passe_hash as hash from socle.utilisateur where id = ${id.id}`);
      return rows[0]?.hash;
    });
    // 400 et non 401 : la session reste bonne, l’interface ne doit pas renvoyer à la connexion.
    if (!(await this.hasher.verify(motDePasse, hash))) throw new BadRequestException('Le mot de passe actuel est incorrect.');
  }

  private exiger(motDePasse: string, email: string): void {
    const defaut = defautMotDePasse(motDePasse, email);
    if (defaut) throw new BadRequestException(defaut);
  }

  private dansSonEspace<T>(id: IdentifiantSession, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return id.type === 'super_admin'
      ? this.db.transaction(fn)
      : this.orgDb.withOrganisation({ organisationId: id.organisationId, utilisateurId: id.id }, fn);
  }

  private prevenir(email: string, evenement: 'mot_de_passe' | 'email'): void {
    this.enArrierePlan(async () => {
      await this.courriels.alerte(email, evenement);
    });
  }

  private enArrierePlan(action: () => Promise<void>): void {
    // Le message d'erreur du transport peut citer une adresse : seul son type est journalisé.
    const tache = action().catch((e: unknown) => this.logger.error(`E-mail non envoyé (${e instanceof Error ? e.name : 'erreur'})`));
    this.enCours.add(tache);
    void tache.finally(() => this.enCours.delete(tache));
  }
}
