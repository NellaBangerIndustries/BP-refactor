import type { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { PgSessionStore } from '../src/auth/session.store.js';

// Suite officielle de @nestjs/authentication : règles du contrat SessionStore, concurrence comprise.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
const db = drizzle({ client: pool });
const storageFactice = { registerSource: () => undefined } as unknown as AuthenticationStorage;

afterAll(() => pool.end());

describe('PgSessionStore (contrat @nestjs/authentication)', () => {
  for (const cas of authenticationStoreContract(() => ({ sessions: new PgSessionStore(db, storageFactice) }), {
    contracts: ['sessions'],
    concurrent: true,
  })) {
    it(cas.name, () => cas.run());
  }
});
