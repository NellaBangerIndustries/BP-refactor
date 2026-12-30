import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

type Lignes = Record<string, string | null>[];
/** Écrit « schema.table » dans les tests, chemin « schema/table » pour l'API. */
const chemin = (table: string) => table.replace('.', '/');

describe('Gestion globale (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  const email = `sa-gestion-${randomUUID()}@test.fr`;
  const mdp = 'mot-de-passe-gestion';
  let orgA: string;
  let orgB: string;

  const lire = async (table: string, query = '') =>
    (await sa.envoyer('get', `/api/gestion/tables/${chemin(table)}${query}`)).body as { lignes: Lignes; total: number; description: { cle: string[] } };
  const inserer = (table: string, valeurs: object) => sa.envoyer('post', `/api/gestion/tables/${chemin(table)}/lignes`, { valeurs });
  const modifier = (table: string, cle: object, valeurs: object) =>
    sa.envoyer('patch', `/api/gestion/tables/${chemin(table)}/lignes`, { cle, valeurs });
  const supprimer = (table: string, cle: object) => sa.envoyer('delete', `/api/gestion/tables/${chemin(table)}/lignes`, { cle });
  const travaillerDans = (organisationId: string) => sa.envoyer('post', '/api/auth/organisation-active', { organisationId });

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, email, mdp);
    app = await creerApplication();
    sa = new Navigateur(app);
    await sa.connexion(email, mdp);
    orgA = (await sa.envoyer('post', '/api/organisations', { nom: 'Gestion A', statut: 'prive', typeStructure: 'association', profil: 'artistique' })).body.id;
    orgB = (await sa.envoyer('post', '/api/organisations', { nom: 'Gestion B', statut: 'prive', typeStructure: 'association', profil: 'artistique' })).body.id;
    await travaillerDans(orgA);
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('liste toutes les tables métier avec les droits réels de l’API', async () => {
    const tables = (await sa.envoyer('get', '/api/gestion/tables')).body as { schema: string; table: string; inserer: boolean; supprimer: boolean }[];
    expect(tables).toHaveLength(100);
    expect(tables.some((t) => t.schema === 'authentification')).toBe(false);
    const droit = (nom: string) => tables.find((t) => `${t.schema}.${t.table}` === nom)?.inserer;
    expect(droit('personnes.personne')).toBe(true);
    expect(droit('socle.permission')).toBe(false); // référentiel : lecture seule
    expect(droit('audit.journal_audit')).toBe(false); // journal : écrit par la base seule
    // Compteur des numéros d'élève : jamais supprimé, la suite ne repart pas de zéro.
    expect(tables.find((t) => t.table === 'compteur_eleve')?.supprimer).toBe(false);
  });

  it('crée, lit, modifie et supprime en gardant les types intacts', async () => {
    // Dates, booléen, JSON : l'aller-retour passe par le texte PostgreSQL, sans décalage.
    expect((await inserer('socle.annee_scolaire', { libelle: '2030-2031', date_debut: '2030-09-01', date_fin: '2031-07-05' })).status).toBe(201);
    let annee = (await lire('socle.annee_scolaire')).lignes.find((l) => l.libelle === '2030-2031')!;
    expect(annee).toMatchObject({ date_debut: '2030-09-01', date_fin: '2031-07-05', organisation_id: orgA });

    expect((await modifier('socle.annee_scolaire', { id: annee.id }, { date_fin: '2031-06-30', etat: 'en_cours' })).status).toBe(200);
    annee = (await lire('socle.annee_scolaire')).lignes.find((l) => l.id === annee.id)!;
    expect(annee).toMatchObject({ date_fin: '2031-06-30', etat: 'en_cours' });

    expect((await inserer('socle.site', { nom: 'Site test', horaires_accueil: '{"lundi": "9h-18h"}', actif: 'false' })).status).toBe(201);
    const site = (await lire('socle.site')).lignes.find((l) => l.nom === 'Site test')!;
    expect(site).toMatchObject({ actif: 'false', horaires_accueil: '{"lundi": "9h-18h"}', horaires_frequentation: '{}' });

    expect((await supprimer('socle.site', { id: site.id })).status).toBe(204);
    expect((await lire('socle.site')).lignes.find((l) => l.id === site.id)).toBeUndefined();

    // Tracé dans le journal d'audit (socle.site n'est pas audité ; personnes.personne l'est).
    await inserer('personnes.personne', { nom: 'Audit', prenom: 'Test' });
    const journal = (await sa.envoyer('get', '/api/audit')).body as { schema_table: string; operation: string }[];
    expect(journal.some((e) => e.schema_table === 'personnes.personne' && e.operation === 'INSERT')).toBe(true);
  });

  it('pagine', async () => {
    for (let i = 0; i < 3; i++) await inserer('personnes.personne', { nom: `Page${i}`, prenom: 'P' });
    const page = await lire('personnes.personne', '?limite=2&decalage=0');
    const suite = await lire('personnes.personne', '?limite=2&decalage=2');
    expect(page.lignes).toHaveLength(2);
    expect(page.total).toBeGreaterThanOrEqual(4);
    expect(suite.lignes.map((l) => l.id)).not.toContain(page.lignes[0].id);
  });

  it('respecte la RLS : rien d’un autre établissement, ni en lecture ni en écriture', async () => {
    const personne = (await lire('personnes.personne')).lignes[0];
    await travaillerDans(orgB);
    expect((await lire('personnes.personne')).total).toBe(0);
    expect((await modifier('personnes.personne', { id: personne.id }, { nom: 'Intrus' })).status).toBe(404);
    expect((await supprimer('personnes.personne', { id: personne.id })).status).toBe(404);
    // organisation_id est imposé : une ligne créée ici appartient à B, quoi qu'on envoie.
    await inserer('personnes.personne', { nom: 'Chez B', prenom: 'X' });
    expect((await lire('personnes.personne')).lignes[0].organisation_id).toBe(orgB);
    await travaillerDans(orgA);
  });

  it('refuse ce que la base ou les règles interdisent, avec un message clair', async () => {
    const personne = (await lire('personnes.personne')).lignes[0];
    expect((await inserer('socle.permission', { code: 'pirate', libelle: 'x', module: 'x' })).status).toBe(403);
    expect((await inserer('audit.journal_audit', { schema_table: 'x.y', operation: 'INSERT' })).status).toBe(403); // journal : écrit par la base seule
    expect((await inserer('personnes.personne', { nom: 'X', prenom: 'Y', colonne_inconnue: '1' })).status).toBe(400);
    expect((await inserer('personnes.personne', { nom: 'X', prenom: 'Y', email: 'pas-un-email' })).status).toBe(400); // CHECK
    expect((await inserer('personnes.personne', { prenom: 'Sans nom' })).status).toBe(400); // NOT NULL
    expect((await inserer('personnes.personne', { nom: 'X', prenom: 'Y', date_naissance: 'pas-une-date' })).status).toBe(400);
    expect((await modifier('personnes.personne', { id: personne.id }, { organisation_id: orgB })).status).toBe(400);
    expect((await modifier('personnes.personne', { id: personne.id }, {})).status).toBe(400);
    expect((await modifier('personnes.personne', {}, { nom: 'X' })).status).toBe(400); // clé incomplète
    expect((await modifier('socle.utilisateur', { id: randomUUID() }, { mot_de_passe_hash: 'x' })).status).toBe(400); // masquée
    expect((await sa.envoyer('get', '/api/gestion/tables/authentification/session')).status).toBe(400); // schéma hors périmètre
    expect((await sa.envoyer('get', '/api/gestion/tables/personnes/personne;drop')).status).toBe(400);
  });
});
