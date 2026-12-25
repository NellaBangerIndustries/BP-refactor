import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Tx } from '../db/organisation-db.service.js';

export type ObjetJeton = 'mot_de_passe' | 'invitation' | 'email';
export interface Jeton {
  compte: string;
  objet: ObjetJeton;
  email: string;
}

const HEURE = 3600_000;
export const DUREES: Record<ObjetJeton, number> = { mot_de_passe: HEURE, email: 24 * HEURE, invitation: 72 * HEURE };

const empreinte = (jeton: string) => createHash('sha256').update(jeton).digest('hex');

/** Liens à usage unique : 256 bits aléatoires, seule leur empreinte est en base. */
@Injectable()
export class JetonsService {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  /** Nouveau jeton ; les précédents du même objet ne valent plus rien. */
  async creer(compte: string, objet: ObjetJeton, email: string): Promise<string> {
    const jeton = randomBytes(32).toString('base64url');
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`delete from authentification.jeton where expires_at < now() or (compte = ${compte} and objet = ${objet})`);
      await tx.execute(sql`
        insert into authentification.jeton (id, compte, objet, email, expires_at)
        values (${empreinte(jeton)}, ${compte}, ${objet}, ${email}, now() + ${DUREES[objet]}::bigint * interval '1 millisecond')`);
    });
    return jeton;
  }

  /** Un jeton de cet objet a-t-il été créé il y a moins de deux minutes ? (évite d'inonder une boîte) */
  async recent(compte: string, objet: ObjetJeton): Promise<boolean> {
    const { rows } = await this.db.execute(sql`
      select 1 from authentification.jeton
       where compte = ${compte} and objet = ${objet} and created_at > now() - interval '2 minutes'`);
    return rows.length > 0;
  }

  async lire(jeton: string): Promise<Jeton | null> {
    const { rows } = await this.db.execute<Jeton & Record<string, unknown>>(sql`
      select compte, objet, email from authentification.jeton where id = ${empreinte(jeton)} and expires_at > now()`);
    return rows[0] ?? null;
  }

  /** Brûle le jeton dans la transaction de l'appelant : faux s'il vient d'être utilisé. */
  async consommer(tx: Tx, jeton: string): Promise<boolean> {
    const r = await tx.execute(sql`delete from authentification.jeton where id = ${empreinte(jeton)} and expires_at > now()`);
    return (r.rowCount ?? 0) > 0;
  }

  async supprimerDuCompte(tx: Tx, compte: string): Promise<void> {
    await tx.execute(sql`delete from authentification.jeton where compte = ${compte}`);
  }
}
