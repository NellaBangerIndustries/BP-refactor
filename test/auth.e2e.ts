import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

describe('Authentification et droits (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  const saEmail = `sa-${randomUUID()}@test.fr`;
  const saMdp = 'mot-de-passe-super-admin';
  const userEmail = `secretariat-${randomUUID()}@test.fr`;
  const userMdp = 'mot-de-passe-secretariat';
  let orgA: string;
  let orgB: string;

  beforeAll(async () => {
    // Le super administrateur se crée hors API (comme pnpm admin:creer), avec un hachage
    // volontairement faible : la connexion doit le remplacer par un hachage aux bons paramètres.
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, saEmail, saMdp);
    app = await creerApplication();
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('laisse la santé et les pages publiques, protège le reste', async () => {
    const visiteur = new Navigateur(app);
    expect((await visiteur.envoyer('get', '/api/sante')).status).toBe(200);
    expect((await visiteur.envoyer('get', '/connexion')).status).toBe(200);
    expect((await visiteur.envoyer('get', '/api/auth/moi')).status).toBe(401);
    expect((await visiteur.envoyer('get', '/api/personnes')).status).toBe(401);
  });

  it('refuse un mauvais mot de passe sans dire si le compte existe', async () => {
    const visiteur = new Navigateur(app);
    const mauvais = await visiteur.connexion(saEmail, 'pas-le-bon-mot-de-passe');
    const inconnu = await visiteur.connexion(`inconnu-${randomUUID()}@test.fr`, 'pas-le-bon-mot-de-passe');
    expect(mauvais.status).toBe(401);
    expect(inconnu.status).toBe(401);
    expect(mauvais.body.message).toBe(inconnu.body.message);
  });

  it('parcours complet : super administrateur, établissements, utilisateur limité, RLS', async () => {
    const sa = new Navigateur(app);
    expect((await sa.connexion(saEmail, saMdp)).status).toBe(200);

    // Hachage remplacé à la connexion (paramètres faibles → paramètres du module).
    const { rows } = await owner.query('select mot_de_passe_hash from authentification.super_administrateur where email = $1', [saEmail]);
    expect(rows[0].mot_de_passe_hash).not.toContain('ln=10,');

    const moi = await sa.envoyer('get', '/api/auth/moi');
    expect(moi.body).toMatchObject({ type: 'super_admin', email: saEmail, organisation: null });
    expect((await sa.envoyer('get', '/api/personnes')).status).toBe(400); // aucun établissement choisi

    const a = await sa.envoyer('post', '/api/organisations', { nom: 'École A', statut: 'prive', typeStructure: 'association', profil: 'artistique' });
    const b = await sa.envoyer('post', '/api/organisations', { nom: 'École B', statut: 'public', typeStructure: 'commune', profil: 'hors_contrat' });
    expect(a.status).toBe(201);
    orgA = a.body.id;
    orgB = b.body.id;
    const liste = await sa.envoyer('get', '/api/organisations');
    expect(liste.body.map((o: { id: string }) => o.id)).toEqual(expect.arrayContaining([orgA, orgB]));

    // Dans A : une personne et un compte « secrétariat ».
    expect((await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: orgA })).status).toBe(200);
    expect((await sa.envoyer('get', '/api/auth/moi')).body.organisation).toEqual({ id: orgA, nom: 'École A' });
    const martin = await sa.envoyer('post', '/api/personnes', { nom: 'Martin', prenom: 'Léa', ville: 'Lyon' });
    expect(martin.status).toBe(201);

    // Modification : un champ changé, un champ facultatif effacé, le reste intact.
    const modifiee = await sa.envoyer('patch', `/api/personnes/${martin.body.id}`, { prenom: 'Léana', ville: null });
    expect(modifiee.status).toBe(200);
    expect(modifiee.body).toMatchObject({ nom: 'Martin', prenom: 'Léana', ville: null });
    expect((await sa.envoyer('patch', `/api/personnes/${martin.body.id}`, {})).status).toBe(400);
    expect((await sa.envoyer('patch', `/api/personnes/${martin.body.id}`, { nom: '' })).status).toBe(400);
    expect((await sa.envoyer('patch', `/api/personnes/${martin.body.id}`, { organisation_id: orgB })).status).toBe(400);
    expect((await sa.envoyer('patch', `/api/personnes/${randomUUID()}`, { nom: 'X' })).status).toBe(404);
    const journal = (await sa.envoyer('get', '/api/audit')).body;
    expect(journal.some((e: { operation: string; champs_modifies: string[] }) =>
      e.operation === 'UPDATE' && e.champs_modifies?.includes('prenom'))).toBe(true);
    const creation = await sa.envoyer('post', '/api/utilisateurs', { email: userEmail, motDePasse: userMdp, role: 'secretariat' });
    expect(creation.status).toBe(201);
    expect((await sa.envoyer('post', '/api/utilisateurs', { email: userEmail, motDePasse: userMdp, role: 'secretariat' })).status).toBe(409);
    expect((await sa.envoyer('post', '/api/utilisateurs', { email: 'x@test.fr', motDePasse: 'court', role: 'secretariat' })).status).toBe(400);

    // Dans B : rien de A n'est visible (RLS).
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: orgB });
    expect((await sa.envoyer('get', '/api/personnes')).body).toEqual([]);
    expect((await sa.envoyer('patch', `/api/personnes/${martin.body.id}`, { nom: 'Intrus' })).status).toBe(404);
    expect((await sa.envoyer('get', '/api/gestion/tables/personnes/personne')).body.lignes).toEqual([]);

    // L'utilisateur du secrétariat : ses droits, pas plus.
    const secretariat = new Navigateur(app);
    expect((await secretariat.connexion(userEmail, userMdp)).status).toBe(200);
    const moiUser = (await secretariat.envoyer('get', '/api/auth/moi')).body;
    expect(moiUser).toMatchObject({ type: 'utilisateur', organisation: { id: orgA } });
    expect(moiUser.permissions).toContain('personnes.lire');
    expect(moiUser.permissions).not.toContain('administration');
    expect((await secretariat.envoyer('get', '/api/personnes')).body.map((p: { nom: string }) => p.nom)).toEqual(['Martin']);
    expect((await secretariat.envoyer('patch', `/api/personnes/${martin.body.id}`, { ville: 'Lyon' })).status).toBe(200);
    expect((await secretariat.envoyer('get', '/api/utilisateurs')).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/organisations')).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/gestion/tables')).status).toBe(403);
    expect((await secretariat.envoyer('post', '/api/auth/organisation-active', { organisationId: orgB })).status).toBe(403);

    // La gestion globale masque les empreintes de mot de passe.
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: orgA });
    const comptes = (await sa.envoyer('get', '/api/gestion/tables/socle/utilisateur')).body.lignes;
    expect(comptes.map((c: { mot_de_passe_hash: string }) => c.mot_de_passe_hash)).toEqual(['[masqué]']);

    // Désactivé par l'administrateur : déconnecté dès la requête suivante.
    expect((await sa.envoyer('patch', `/api/utilisateurs/${creation.body.id}/actif`, { actif: false })).status).toBe(204);
    expect((await secretariat.envoyer('get', '/api/auth/moi')).status).toBe(401);

    // Déconnexion.
    expect((await sa.envoyer('post', '/api/auth/deconnexion')).status).toBe(204);
    expect((await sa.envoyer('get', '/api/auth/moi')).status).toBe(401);
  });

  it('refuse une écriture envoyée depuis un autre site (CSRF), même avec la session', async () => {
    const sa = new Navigateur(app);
    await sa.connexion(saEmail, saMdp);
    const res = await sa.envoyer(
      'post',
      '/api/organisations',
      { nom: 'Piège', statut: 'prive', typeStructure: 'autre', profil: 'artistique' },
      { Origin: 'https://site-malveillant.example', 'Sec-Fetch-Site': 'cross-site' },
    );
    expect(res.status).toBe(403);
  });

  it('valide les entrées', async () => {
    const sa = new Navigateur(app);
    await sa.connexion(saEmail, saMdp);
    expect((await sa.envoyer('post', '/api/organisations', { nom: '', typeStructure: 'x', profil: 'artistique' })).status).toBe(400);
    expect((await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: randomUUID() })).status).toBe(404);
    // Statut : obligatoire, et cohérent avec le type de structure.
    const creer = (corps: object) => sa.envoyer('post', '/api/organisations', { nom: 'Statut', profil: 'artistique', ...corps });
    expect((await creer({ typeStructure: 'association' })).status).toBe(400);
    expect((await creer({ statut: 'prive', typeStructure: 'metropole' })).status).toBe(400);
    expect((await creer({ statut: 'public', typeStructure: 'association' })).status).toBe(400);
    expect((await creer({ statut: 'public', typeStructure: 'etablissement_public' })).status).toBe(400);
    expect((await creer({ statut: 'prive', typeStructure: 'societe', regiePublique: true })).status).toBe(400);
  });

  it('crée un établissement public rattaché à sa collectivité, ou privé', async () => {
    const sa = new Navigateur(app);
    await sa.connexion(saEmail, saMdp);
    const cas = [
      ['public', 'commune'], ['public', 'intercommunalite'], ['public', 'communaute_agglomeration'],
      ['public', 'metropole'], ['prive', 'societe'],
    ] as const;
    for (const [statut, typeStructure] of cas) {
      const nom = `Statut ${typeStructure}`;
      const res = await sa.envoyer('post', '/api/organisations', { nom, statut, typeStructure, profil: 'artistique' });
      expect(res.status).toBe(201);
      const liste = (await sa.envoyer('get', '/api/organisations')).body as { id: string; type_structure: string }[];
      expect(liste.find((o) => o.id === res.body.id)?.type_structure).toBe(typeStructure);
    }
    expect((await sa.envoyer('get', '/api/gestion/tables/authentification/session')).status).toBe(400); // schéma hors périmètre
  });
});
