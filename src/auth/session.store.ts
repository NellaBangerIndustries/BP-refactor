import { Injectable } from '@nestjs/common';
import { AuthenticationStorage, type SessionRecord, type SessionStore } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

type LigneSession = {
  id: string;
  compte: string;
  organisation_active_id: string | null;
  created_at: Date;
  expires_at: Date;
  last_active_at: Date;
  mfa: 'pending' | 'verified' | null;
  metadata: Record<string, unknown> | null;
};

/**
 * Sessions dans PostgreSQL (authentification.session). Contrat : SessionStore de
 * @nestjs/authentication, vérifié par sa suite authenticationStoreContract()
 * (test/session.store.e2e-spec.ts). Les champs optionnels reviennent absents, jamais null.
 */
@Injectable()
export class PgSessionStore implements SessionStore {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ sessions: this });
  }

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const { rows } = await this.db.execute<LigneSession>(
      sql`select * from authentification.session where id = ${id}`,
    );
    if (!rows[0]) return undefined;
    return { ...versRecord(rows[0]), extra: { organisationActiveId: rows[0].organisation_active_id } };
  }

  async createSession(record: SessionRecord): Promise<void> {
    // Ménage des sessions expirées, avec l'horloge du module (jamais celle de la base).
    await this.db.execute(sql`delete from authentification.session where expires_at < ${record.createdAt}`);
    await this.db.execute(sql`
      insert into authentification.session (id, compte, created_at, expires_at, last_active_at, mfa, metadata)
      values (${record.id}, ${record.userId}, ${record.createdAt}, ${record.expiresAt}, ${record.lastActiveAt},
              ${record.mfa ?? null}, ${record.metadata === undefined ? null : JSON.stringify(record.metadata)}::jsonb)`);
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    // Une seule écriture conditionnelle : ne ressuscite jamais une session supprimée.
    await this.db.execute(sql`
      update authentification.session set last_active_at = ${lastActiveAt}
       where id = ${id} and last_active_at < ${lastActiveAt}`);
  }

  async deleteSession(id: string): Promise<boolean> {
    const result = await this.db.execute(sql`delete from authentification.session where id = ${id}`);
    return (result.rowCount ?? 0) > 0;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const { rows } = await this.db.execute<LigneSession>(
      sql`select * from authentification.session where compte = ${userId}`,
    );
    return rows.map(versRecord);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.db.execute(sql`delete from authentification.session where compte = ${userId}`);
  }

  /** Établissement de travail d'un super administrateur, propre à cette session. */
  async changerOrganisationActive(sessionId: string, organisationId: string | null): Promise<boolean> {
    const result = await this.db.execute(sql`
      update authentification.session set organisation_active_id = ${organisationId} where id = ${sessionId}`);
    return (result.rowCount ?? 0) > 0;
  }
}

function versRecord(ligne: LigneSession): SessionRecord {
  const record: SessionRecord = {
    id: ligne.id,
    userId: ligne.compte,
    createdAt: new Date(ligne.created_at),
    expiresAt: new Date(ligne.expires_at),
    lastActiveAt: new Date(ligne.last_active_at),
  };
  if (ligne.mfa) record.mfa = ligne.mfa;
  if (ligne.metadata) record.metadata = ligne.metadata;
  return record;
}
