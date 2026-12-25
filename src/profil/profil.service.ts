import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SessionService, type SessionRecord } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { contexte } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { EspaceService } from '../espace/espace.service.js';

/** Coordonnées que chacun tient à jour ; nom, prénom et naissance relèvent de l'établissement. */
export const COORDONNEES = ['email', 'telephone_mobile', 'telephone_fixe', 'adresse_ligne1', 'adresse_ligne2', 'code_postal', 'ville'] as const;
export type Coordonnees = Partial<Record<(typeof COORDONNEES)[number], string | null>>;

@Injectable()
export class ProfilService {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly orgDb: OrganisationDb,
    private readonly sessions: SessionService,
    private readonly espace: EspaceService,
  ) {}

  async lire(compte: Compte) {
    if (compte.type === 'super_admin') return { type: compte.type, email: compte.email, nom: compte.nom, etablissement: null, roles: ['Super administrateur'], personne: null };
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const roles = await tx.execute<{ libelle: string }>(sql`
        select distinct r.libelle from socle.attribution_role ar join socle.role r on r.id = ar.role_id
         where ar.utilisateur_id = ${compte.id} order by 1`);
      const personne = compte.personneId
        ? await tx.execute(sql`
            select civilite, nom, prenom, date_naissance::text as date_naissance, ${sql.join(COORDONNEES.map((c) => sql.identifier(c)), sql`, `)}
              from personnes.personne where id = ${compte.personneId} and deleted_at is null`)
        : null;
      return {
        type: compte.type, email: compte.email, nom: null, etablissement: compte.organisation.nom,
        roles: roles.rows.map((r) => r.libelle), personne: personne?.rows[0] ?? null,
      };
    });
  }

  async modifierNom(compte: Compte, nom: string): Promise<void> {
    if (compte.type !== 'super_admin') throw new ForbiddenException('Votre nom est tenu à jour par l’établissement.');
    await this.db.execute(sql`update authentification.super_administrateur set nom = ${nom} where id = ${compte.id}`);
  }

  /** La requête vise la personne liée au compte connecté, jamais un identifiant reçu. */
  async modifierCoordonnees(compte: Compte, valeurs: Coordonnees): Promise<void> {
    if (compte.type !== 'utilisateur' || !compte.personneId) throw new ForbiddenException('Ce compte n’est lié à aucune fiche personne.');
    const affectations = COORDONNEES.filter((c) => valeurs[c] !== undefined).map((c) => sql`${sql.identifier(c)} = ${valeurs[c] || null}`);
    const r = await this.orgDb.withOrganisation(contexte(compte), (tx) =>
      tx.execute(sql`update personnes.personne set ${sql.join(affectations, sql`, `)} where id = ${compte.personneId} and deleted_at is null`));
    if (!r.rowCount) throw new NotFoundException('Fiche introuvable.');
  }

  async appareils(session: SessionRecord) {
    const liste = await this.sessions.list(session.userId);
    return liste
      .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime())
      .map((s) => ({
        navigateur: typeof s.metadata?.navigateur === 'string' ? s.metadata.navigateur : 'Appareil inconnu',
        connexion: s.createdAt, activite: s.lastActiveAt, actuel: s.id === session.id,
      }));
  }

  deconnecterAutres(session: SessionRecord): Promise<void> {
    return this.sessions.revokeAll(session.userId, { except: session.id });
  }

  /** Copie de ses données (RGPD, articles 15 et 20), dans un format réutilisable. */
  async exporter(compte: Compte, session: SessionRecord) {
    const estLie = compte.type === 'utilisateur' && compte.personneId;
    return {
      exporte_le: new Date().toISOString(),
      compte: await this.lire(compte),
      appareils: await this.appareils(session),
      scolarite: estLie ? await this.espace.lire(contexte(compte), compte.personneId!) : null,
      note: 'Copie des données liées à votre compte dans cette application. Pour le reste de votre dossier (foyer, factures, pièces), adressez-vous à votre établissement.',
    };
  }
}
