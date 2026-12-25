// Chargé avant chaque fichier e2e : les tests visent la base <nom>_test créée par `pnpm db:test`,
// jamais la base de travail. dotenv ne remplace pas une variable déjà posée, @nestjs/config non plus.
import { config } from 'dotenv';

config({ quiet: true });

for (const nom of ['DATABASE_URL', 'DATABASE_ADMIN_URL']) {
  const valeur = process.env[nom];
  if (!valeur) throw new Error(`${nom} absente : copiez .env.example en .env.`);
  const url = new URL(valeur);
  if (!url.pathname.endsWith('_test')) url.pathname = `${url.pathname}_test`;
  process.env[nom] = url.toString();
}
