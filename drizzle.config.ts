import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

// La structure de la base vient des fichiers SQL de db/migrations (pnpm db:migrate).
// drizzle-kit ne sert ici qu'à `pnpm db:studio` (explorateur de la base).
// Ne pas utiliser `drizzle-kit generate` / `migrate` / `push` : ils ignorent la RLS,
// les déclencheurs et les contraintes d'exclusion écrits en SQL.
// Ni `drizzle-kit pull` : en 0.31 il génère un schéma faux pour cette base
// (clés étrangères composites inversées, défaut '' cassé, relations en double).
export default defineConfig({
  dialect: 'postgresql',
  schemaFilter: ['socle', 'personnes', 'pedagogie', 'finance', 'suivi', 'ressources', 'echanges', 'audit'],
  dbCredentials: { url: process.env.DATABASE_ADMIN_URL! },
  strict: true,
  verbose: true,
});
