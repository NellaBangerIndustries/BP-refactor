import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { type Compte, encoderIdentifiant, type IdentifiantSession } from './compte.js';

/** Espace dans lequel se connecter : la plateforme (super administrateur) ou un établissement. */
export const ESPACE_PLATEFORME = 'plateforme';

export interface Espace {
  cle: string;
  libelle: string;
}

export type ResultatConnexion =
  | { statut: 'ok'; identifiant: string }
  | { statut: 'invalide' }
  /** Le mot de passe ouvre plusieurs comptes (même e-mail dans plusieurs espaces) : choisir. */
  | { statut: 'choix'; espaces: Espace[] };

interface Candidat extends Espace {
  identifiant: IdentifiantSession;
  hash: string;
}

@Injectable()
export class ComptesService {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly orgDb: OrganisationDb,
    private readonly hasher: PasswordHasher,
  ) {}

  async verifierConnexion(email: string, motDePasse: string, espace?: string): Promise<ResultatConnexion> {
    let candidats = await this.candidats(email);
    if (espace) candidats = candidats.filter((c) => c.cle === espace);

    if (candidats.length === 0) {
      // Même durée qu'un mauvais mot de passe : la réponse ne révèle pas si l'e-mail existe.
      await this.hasher.verify(motDePasse, undefined);
      return { statut: 'invalide' };
    }

    const valides: Candidat[] = [];
    for (const candidat of candidats) {
      if (await this.hasher.verify(motDePasse, candidat.hash)) valides.push(candidat);
    }
    if (valides.length === 0) return { statut: 'invalide' };
    if (valides.length > 1) return { statut: 'choix', espaces: valides.map(({ cle, libelle }) => ({ cle, libelle })) };

    const [compte] = valides;
    await this.apresConnexion(compte, motDePasse);
    return { statut: 'ok', identifiant: encoderIdentifiant(compte.identifiant) };
  }

  /** Charge le compte d'une session ; `null` s'il a été désactivé ou supprimé (la session se ferme). */
  async charger(identifiant: IdentifiantSession, organisationActiveId: string | null): Promise<Compte | null> {
    if (identifiant.type === 'super_admin') {
      const { rows } = await this.db.execute<{ id: string; email: string; nom: string }>(sql`
        select id, email, nom from authentification.super_administrateur where id = ${identifiant.id} and actif`);
      if (!rows[0]) return null;
      const organisation = organisationActiveId ? await this.organisation(organisationActiveId, rows[0].id) : null;
      return { type: 'super_admin', ...rows[0], organisation };
    }

    return this.orgDb.withOrganisation({ organisationId: identifiant.organisationId }, async (tx) => {
      const { rows } = await tx.execute<{ id: string; email: string; organisation_nom: string; personne_id: string | null; personnel: boolean; eleve: boolean }>(sql`
        select u.id, u.email, o.nom as organisation_nom, u.personne_id,
               exists (select 1 from socle.attribution_role ar where ar.utilisateur_id = u.id) as personnel,
               exists (select 1 from personnes.eleve e where e.personne_id = u.personne_id and e.deleted_at is null) as eleve
          from socle.utilisateur u join socle.organisation o on o.id = u.organisation_id
         where u.id = ${identifiant.id} and u.actif and u.deleted_at is null and o.deleted_at is null`);
      if (!rows[0]) return null;
      const permissions = await tx.execute<{ code: string }>(sql`
        select distinct rp.permission_code as code
          from socle.attribution_role ar
          join socle.role_permission rp on rp.role_id = ar.role_id
         where ar.utilisateur_id = ${identifiant.id}
         order by 1`);
      return {
        type: 'utilisateur',
        id: rows[0].id,
        email: rows[0].email,
        organisation: { id: identifiant.organisationId, nom: rows[0].organisation_nom },
        permissions: permissions.rows.map((r) => r.code),
        personnel: rows[0].personnel,
        personneId: rows[0].personne_id,
        eleve: rows[0].eleve,
      };
    });
  }

  /** L'établissement s'il existe (et n'est pas supprimé), lu sous la RLS de cet établissement. */
  async organisation(organisationId: string, utilisateurId: string): Promise<{ id: string; nom: string } | null> {
    return this.orgDb.withOrganisation({ organisationId, utilisateurId }, async (tx) => {
      const { rows } = await tx.execute<{ id: string; nom: string }>(
        sql`select id, nom from socle.organisation where id = ${organisationId} and deleted_at is null`,
      );
      return rows[0] ?? null;
    });
  }

  /** Comptes actifs de cette adresse, tous espaces confondus. */
  async candidats(email: string): Promise<Candidat[]> {
    const plateforme = await this.db.execute<{ id: string; mot_de_passe_hash: string }>(sql`
      select id, mot_de_passe_hash from authentification.super_administrateur
       where lower(email) = lower(trim(${email})) and actif`);
    const etablissements = await this.db.execute<{
      organisation_id: string;
      organisation_nom: string;
      utilisateur_id: string;
      mot_de_passe_hash: string;
    }>(sql`select * from authentification.comptes_par_email(${email})`);

    return [
      ...plateforme.rows.map((r) => ({
        cle: ESPACE_PLATEFORME,
        libelle: 'Plateforme (super administrateur)',
        identifiant: { type: 'super_admin', id: r.id } as const,
        hash: r.mot_de_passe_hash,
      })),
      ...etablissements.rows.map((r) => ({
        cle: r.organisation_id,
        libelle: r.organisation_nom,
        identifiant: { type: 'utilisateur', organisationId: r.organisation_id, id: r.utilisateur_id } as const,
        hash: r.mot_de_passe_hash,
      })),
    ];
  }

  /** Date de dernière connexion, et nouvelle empreinte si les paramètres de hachage ont changé. */
  private async apresConnexion(compte: Candidat, motDePasse: string): Promise<void> {
    const nouveauHash = this.hasher.needsRehash(compte.hash) ? await this.hasher.hash(motDePasse) : null;
    const id = compte.identifiant;
    if (id.type === 'super_admin') {
      await this.db.execute(sql`
        update authentification.super_administrateur
           set derniere_connexion = now(), mot_de_passe_hash = coalesce(${nouveauHash}, mot_de_passe_hash)
         where id = ${id.id}`);
      return;
    }
    await this.orgDb.withOrganisation({ organisationId: id.organisationId, utilisateurId: id.id }, (tx) =>
      tx.execute(sql`
        update socle.utilisateur
           set derniere_connexion = now(), mot_de_passe_hash = coalesce(${nouveauHash}, mot_de_passe_hash)
         where id = ${id.id}`),
    );
  }
}
