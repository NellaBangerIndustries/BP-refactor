/**
 * Durée de conservation du journal d'audit, des sessions et des liens expirés.
 *   pnpm rgpd:purger                          compte ce qui serait effacé (rien n'est modifié)
 *   pnpm rgpd:purger --mois 12 --appliquer    efface définitivement
 * Par défaut 12 mois ; la durée retenue est une décision du responsable de traitement.
 */
import 'dotenv/config';
import { parseArgs } from 'node:util';
import pg from 'pg';

const { values } = parseArgs({ options: { mois: { type: 'string', default: '12' }, appliquer: { type: 'boolean', default: false } } });
const mois = Number(values.mois);
if (!Number.isInteger(mois) || mois < 6 || mois > 120) throw new Error('--mois : un nombre entier de 6 à 120.');
if (!process.env.DATABASE_ADMIN_URL) throw new Error('DATABASE_ADMIN_URL absente (voir .env.example).');

const client = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await client.connect();
try {
  await client.query('begin');
  const effacer = async (table: string, condition: string, valeurs: unknown[] = []) =>
    (await client.query(`delete from ${table} where ${condition}`, valeurs)).rowCount ?? 0;
  let audit = 0;
  const { rows } = await client.query<{ id: string }>('select id from authentification.lister_organisations()');
  for (const { id } of rows) {
    await client.query(`select set_config('app.organisation_id', $1, true)`, [id]);
    audit += await effacer('audit.journal_audit', 'organisation_id = $1 and realise_le < now() - make_interval(months => $2)', [id, mois]);
  }
  const sessions = await effacer('authentification.session', 'expires_at < now()');
  const jetons = await effacer('authentification.jeton', 'expires_at < now()');
  await client.query(values.appliquer ? 'commit' : 'rollback');
  console.log(`${values.appliquer ? 'Effacé' : 'Serait effacé (ajoutez --appliquer)'} : ${audit} lignes d’audit de plus de ${mois} mois, ${sessions} sessions et ${jetons} liens expirés.`);
} catch (erreur) {
  await client.query('rollback');
  throw erreur;
} finally {
  await client.end();
}
