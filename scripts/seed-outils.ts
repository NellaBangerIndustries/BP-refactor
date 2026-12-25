/**
 * Outils communs aux scripts de données de démonstration (seed.ts, seed-complement.ts) :
 * hasard reproductible, dates, texte, connexion et insertion. L'état (graine, connexion,
 * établissement, comptage) est propre au processus : un script = un établissement.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// --- Hasard reproductible (mulberry32) ----------------------------------------------------

let etat = 2026;
export function semer(graine: number) {
  etat = graine >>> 0;
}
export function hasard(): number {
  etat = (etat + 0x6d2b79f5) >>> 0;
  let t = etat;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const entier = (min: number, max: number) => min + Math.floor(hasard() * (max - min + 1));
export const choisir = <T>(liste: readonly T[]): T => liste[Math.floor(hasard() * liste.length)];
export const proba = (p: number) => hasard() < p;
export function pondere<T>(liste: readonly T[], poids: (x: T) => number): T {
  const total = liste.reduce((s, x) => s + poids(x), 0);
  let r = hasard() * total;
  for (const x of liste) if ((r -= poids(x)) < 0) return x;
  return liste[liste.length - 1];
}
export function melanger<T>(liste: T[]): T[] {
  for (let i = liste.length - 1; i > 0; i--) {
    const j = Math.floor(hasard() * (i + 1));
    [liste[i], liste[j]] = [liste[j], liste[i]];
  }
  return liste;
}

// --- Dates (jours calendaires en UTC, heures locales de l'établissement) --------------------

const JOUR = 86_400_000;
export const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const iso = (x: Date) => x.toISOString().slice(0, 10);
export const plus = (x: Date, jours: number) => new Date(x.getTime() + jours * JOUR);
export const jourSemaine = (x: Date) => ((x.getUTCDay() + 6) % 7) + 1; // 1 = lundi (ISO)
export const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
/** « 14:30:00 » → 870 minutes. */
export const minutes = (heure: string) => Number(heure.slice(0, 2)) * 60 + Number(heure.slice(3, 5));
export const maintenant = new Date();
export const AUJ = d(`${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, '0')}-${String(maintenant.getDate()).padStart(2, '0')}`);
/** Année de la rentrée en cours : à partir d'août, la nouvelle année scolaire est là. */
export const Y = maintenant.getMonth() >= 7 ? maintenant.getFullYear() : maintenant.getFullYear() - 1;
/** Instant local (fuseau de la machine, celui de l'établissement) d'un jour et d'une heure. */
export const instant = (jour: Date, mn: number) => new Date(`${iso(jour)}T${hhmm(mn)}:00`);

/** Fenêtres d'ouverture des cours (minutes depuis minuit) : soirées en semaine, mercredi après-midi, samedi. */
export const FENETRES: Record<number, [number, number][]> = {
  1: [[16 * 60 + 30, 21 * 60]], 2: [[16 * 60 + 30, 21 * 60]], 3: [[13 * 60 + 30, 21 * 60]],
  4: [[16 * 60 + 30, 21 * 60]], 5: [[16 * 60 + 30, 20 * 60]], 6: [[9 * 60, 13 * 60], [14 * 60, 18 * 60]],
};

// --- Texte ----------------------------------------------------------------------------------

export const sansAccent = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’'\s]+/g, '-').toLowerCase();
const emailsPris = new Set<string>();
/** prenom.nom@domaine, suffixé (prenom.nom2@…) si l'adresse est déjà prise : une adresse = une personne. */
export function email(prenom: string, nom: string, domaine = 'exemple.test') {
  const base = `${sansAccent(prenom)}.${sansAccent(nom)}`;
  let adresse = `${base}@${domaine}`;
  for (let n = 2; emailsPris.has(adresse); n++) adresse = `${base}${n}@${domaine}`;
  emailsPris.add(adresse);
  return adresse;
}
export const telephone = () => `06 ${Array.from({ length: 4 }, () => String(entier(0, 99)).padStart(2, '0')).join(' ')}`;
export const chiffres = (n: number) => Array.from({ length: n }, () => entier(0, 9)).join('');
export const euros = (x: number) => Math.round(x * 100) / 100;

// --- Accès à la base --------------------------------------------------------------------------

let client: pg.Client;
let organisation = '';
/** Lignes insérées, par table. */
export const comptes = new Map<string, number>();

/** Connexion en propriétaire des tables (DATABASE_ADMIN_URL), sur la base <nom>_test si demandé. */
export function connecter(test: boolean): { client: pg.Client; url: URL } {
  const brute = process.env.DATABASE_ADMIN_URL;
  if (!brute) throw new Error('Variable DATABASE_ADMIN_URL absente (voir .env.example).');
  const url = new URL(brute);
  if (test) url.pathname = `${url.pathname}_test`;
  client = new pg.Client({ connectionString: url.toString() });
  return { client, url };
}

/** Établissement des insertions suivantes, et de la RLS de la transaction en cours. */
export async function travaillerDans(organisationId: string) {
  organisation = organisationId;
  await client.query(`select set_config('app.organisation_id', $1, true)`, [organisationId]);
}

/** Tables dont la clé n'est pas une colonne id (clé composite). */
const SANS_ID = new Set(['socle.role_permission', 'pedagogie.enseignant_discipline', 'ressources.notice_artiste', 'echanges.membre_espace']);

/** Insère une ligne (organisation_id ajouté d'office) et renvoie son id. */
export async function ins(table: string, ligne: Record<string, unknown>): Promise<string> {
  const id = SANS_ID.has(table) || 'id' in ligne ? (ligne.id as string) : randomUUID();
  const complete: Record<string, unknown> = { ...(SANS_ID.has(table) ? {} : { id }), ...ligne };
  if (table !== 'socle.organisation') complete.organisation_id = organisation;
  const colonnes = Object.keys(complete).filter((c) => complete[c] !== undefined);
  const valeurs = colonnes.map((c) => {
    const v = complete[c];
    return v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v;
  });
  const [schema, nom] = table.split('.');
  await client.query(
    `insert into "${schema}"."${nom}" (${colonnes.map((c) => `"${c}"`).join(', ')}) values (${colonnes.map((_, i) => `$${i + 1}`).join(', ')})`,
    valeurs,
  );
  comptes.set(table, (comptes.get(table) ?? 0) + 1);
  return id;
}

/** Affiche le nombre de lignes insérées par table. */
export function afficherComptes() {
  for (const [table, n] of [...comptes.entries()].sort()) console.log(`  ${table.padEnd(34)} ${n}`);
}
