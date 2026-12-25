import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { type CommuneOfficielle, GeoApiService } from '../src/communes/geo-api.service.js';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

/** Faux référentiel : les tests ne dépendent pas d'internet ni de l'API de l'État. */
const MONTREUIL: CommuneOfficielle = { nom: 'Montreuil', codeInsee: '93048', codePostal: '93100', departement: 'Seine-Saint-Denis (93)' };
const fauxGeo = {
  rechercher: async (q: string) => (/montr|93100/i.test(q) ? [MONTREUIL] : []),
  verifier: async (codeInsee: string, codePostal: string) =>
    codeInsee === MONTREUIL.codeInsee && codePostal === MONTREUIL.codePostal ? MONTREUIL : null,
};

describe('Communes du référentiel officiel (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  const email = `sa-communes-${randomUUID()}@test.fr`;
  const mdp = 'mot-de-passe-communes';

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, email, mdp);
    app = await creerApplication((b) => b.overrideProvider(GeoApiService).useValue(fauxGeo));
    sa = new Navigateur(app);
    await sa.connexion(email, mdp);
    const org = (await sa.envoyer('post', '/api/organisations', { nom: 'Communes', statut: 'public', typeStructure: 'commune', profil: 'artistique' })).body.id;
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: org });
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('recherche, puis ajoute une seule fois la commune vérifiée', async () => {
    const recherche = await sa.envoyer('get', '/api/communes/recherche?q=Montr');
    expect(recherche.status).toBe(200);
    expect(recherche.body).toEqual([MONTREUIL]);
    expect((await sa.envoyer('get', '/api/communes/recherche?q=M')).status).toBe(400); // 2 caractères minimum

    const ajout = await sa.envoyer('post', '/api/communes', { codeInsee: '93048', codePostal: '93100' });
    expect(ajout.status).toBe(201);
    expect(ajout.body).toMatchObject({ libelle: 'Montreuil (93100)', creee: true });
    const encore = await sa.envoyer('post', '/api/communes', { codeInsee: '93048', codePostal: '93100' });
    expect(encore.body).toMatchObject({ id: ajout.body.id, creee: false });

    const communes = (await sa.envoyer('get', '/api/fiches/finance.commune')).body.lignes as Record<string, string>[];
    expect(communes).toHaveLength(1);
    expect(communes[0]).toMatchObject({ nom: 'Montreuil', code_insee: '93048', code_postal: '93100', zone_tarif_id: null });
  });

  it('refuse un couple inconnu du référentiel et un rôle sans droit de modification', async () => {
    expect((await sa.envoyer('post', '/api/communes', { codeInsee: '93048', codePostal: '75001' })).status).toBe(404);
    expect((await sa.envoyer('post', '/api/communes', { codeInsee: 'abc', codePostal: '93100' })).status).toBe(400);

    const userEmail = `consult-communes-${randomUUID()}@test.fr`;
    await sa.envoyer('post', '/api/utilisateurs', { email: userEmail, motDePasse: 'mot-de-passe-consult', role: 'consultation' });
    const consultation = new Navigateur(app);
    await consultation.connexion(userEmail, 'mot-de-passe-consult');
    expect((await consultation.envoyer('get', '/api/communes/recherche?q=Montr')).status).toBe(200);
    expect((await consultation.envoyer('post', '/api/communes', { codeInsee: '93048', codePostal: '93100' })).status).toBe(403);
  });
});
