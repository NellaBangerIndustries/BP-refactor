/**
 * Outil base de données, sans dépendance à l'application.
 *
 *   node scripts/db.ts migrate   applique les fichiers de db/migrations pas encore passés
 *   node scripts/db.ts test      recrée <base>_test, y applique les migrations, lance db/tests
 *
 * Les fichiers SQL sont exécutés par psql (ils utilisent \set, \echo, begin/commit…).
 * Ce qui a été appliqué est noté dans public.schema_migrations, avec une empreinte
 * du fichier : modifier une migration déjà passée est refusé (en écrire une nouvelle).
 */
import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const ROOT = join(import.meta.dirname, '..');
const MIGRATIONS_DIR = join(ROOT, 'db', 'migrations');
const TESTS_DIR = join(ROOT, 'db', 'tests');
const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;
// Verrou applicatif : deux "migrate" lancés en même temps s'attendent.
const LOCK_ID = 727_001;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variable ${name} absente (voir .env.example).`);
  return value;
}

function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

function databaseName(url: string): string {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!name) throw new Error(`Aucun nom de base dans l'URL ${redact(url)}`);
  return name;
}

function redact(url: string): string {
  const u = new URL(url);
  if (u.password) u.password = '***';
  return u.toString();
}

function sqlFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

/** Empreinte indépendante des fins de ligne (CRLF sous Windows, LF dans Git). */
function checksum(path: string): string {
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  return createHash('sha256').update(text).digest('hex');
}

/** Lance psql sur un fichier. Les identifiants passent par l'environnement, pas par la ligne de commande. */
function runPsql(url: string, file: string): void {
  const u = new URL(url);
  const env = {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: databaseName(url),
    // Les fichiers sont en UTF-8 ; sans ça, psql sous Windows les lit dans l'encodage de la console.
    PGCLIENTENCODING: 'UTF8',
  };
  const psql = process.env.PSQL ?? 'psql';
  const result = spawnSync(psql, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', file], {
    env,
    stdio: 'inherit',
  });
  if (result.error) {
    const hint =
      (result.error as NodeJS.ErrnoException).code === 'ENOENT'
        ? ' psql introuvable : ajoute le dossier bin de PostgreSQL au PATH, ou indique son chemin dans la variable PSQL.'
        : '';
    throw new Error(`Impossible de lancer psql.${hint}`, { cause: result.error });
  }
  if (result.status !== 0) throw new Error(`psql a échoué sur ${file} (code ${result.status}).`);
}

async function migrate(url: string): Promise<void> {
  const files = sqlFiles(MIGRATIONS_DIR);
  const badName = files.find((f) => !MIGRATION_FILE.test(f));
  if (badName) throw new Error(`Nom de migration invalide : ${badName} (attendu : 0002_description.sql).`);

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`
      create table if not exists public.schema_migrations (
        version    text primary key,
        checksum   text not null,
        applied_at timestamptz not null default now()
      )`);
    const { rows } = await client.query<{ version: string; checksum: string }>(
      'select version, checksum from public.schema_migrations',
    );
    const applied = new Map(rows.map((r) => [r.version, r.checksum]));

    for (const version of applied.keys()) {
      if (!files.includes(version)) {
        throw new Error(`La migration ${version} est appliquée en base mais son fichier a disparu.`);
      }
    }

    let count = 0;
    for (const file of files) {
      const path = join(MIGRATIONS_DIR, file);
      const sum = checksum(path);
      const done = applied.get(file);
      if (done !== undefined) {
        if (done !== sum) {
          throw new Error(`${file} a été modifiée après avoir été appliquée. Écris une nouvelle migration.`);
        }
        continue;
      }
      console.log(`→ ${file}`);
      // Le fichier gère sa propre transaction (begin … commit) : en cas d'erreur, rien n'est appliqué.
      runPsql(url, path);
      await client.query('insert into public.schema_migrations (version, checksum) values ($1, $2)', [
        file,
        sum,
      ]);
      count++;
    }
    console.log(count ? `${count} migration(s) appliquée(s) sur ${databaseName(url)}.` : `${databaseName(url)} est à jour.`);
  } finally {
    await client.end();
  }
}

async function testDatabase(): Promise<void> {
  const adminUrl = requireEnv('DATABASE_ADMIN_URL');
  const appUrl = requireEnv('DATABASE_URL');
  const testDb = `${databaseName(adminUrl)}_test`;
  // Garde-fou : cette commande supprime la base, elle ne doit viser qu'une base de test.
  if (!testDb.endsWith('_test')) throw new Error(`Refus de recréer ${testDb}.`);

  const client = new pg.Client({ connectionString: withDatabase(adminUrl, 'postgres') });
  await client.connect();
  try {
    const name = client.escapeIdentifier(testDb);
    await client.query(`drop database if exists ${name} with (force)`);
    await client.query(`create database ${name}`);
  } finally {
    await client.end();
  }
  console.log(`Base ${testDb} recréée.`);

  await migrate(withDatabase(adminUrl, testDb));

  // Les tests tournent avec le rôle de l'API : un propriétaire ou un superutilisateur fausserait la RLS.
  for (const file of sqlFiles(TESTS_DIR)) {
    console.log(`\n=== ${file}`);
    runPsql(withDatabase(appUrl, testDb), join(TESTS_DIR, file));
  }
}

const command = process.argv[2];
try {
  if (command === 'migrate') await migrate(requireEnv('DATABASE_ADMIN_URL'));
  else if (command === 'test') await testDatabase();
  else throw new Error('Usage : node scripts/db.ts migrate|test');
} catch (err) {
  console.error(`\nErreur : ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
