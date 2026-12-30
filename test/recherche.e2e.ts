import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

describe('Recherche de personnes (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  const suffixe = randomUUID().slice(0, 8);
  const MDP = 'accueil-du-lundi-2026';
  const creer = async (entite: string, valeurs: object) => {
    const res = await sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const entrer = async (nom: string) => {
    const res = await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' });
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: res.body.id });
  };
  const chercher = async (q: string) => ((await sa.envoyer('get', `/api/recherche?q=${encodeURIComponent(q)}`)).body as { type: string; nom: string }[]).map((r) => `${r.type}:${r.nom}`);

  beforeAll(async () => {
    app = await creerApplication();
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-${suffixe}@recherche.test`, MDP);
    sa = new Navigateur(app);
    await sa.connexion(`sa-${suffixe}@recherche.test`, MDP);
    await entrer('Recherche A');
    await creer('personnes.eleve', { personne_id: await creer('personnes.personne', { nom: 'Lefèvre', prenom: 'Hélène' }) });
    await creer('personnes.enseignant', { personne_id: await creer('personnes.personne', { nom: 'Lefèvre', prenom: 'Paul' }) });
    await creer('personnes.personne', { nom: 'Lefèvre', prenom: 'Zoé' });
    await creer('personnes.foyer', { libelle: 'Famille LEFÈVRE' });
  });
  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('ignore les accents, la casse et l’ordre des mots, et mène à la bonne fiche', async () => {
    expect(await chercher('helene LEFEVRE')).toEqual(['eleve:Lefèvre Hélène']);
    expect((await chercher('lefèvre')).sort((a, b) => a.localeCompare(b))).toEqual(['eleve:Lefèvre Hélène', 'enseignant:Lefèvre Paul', 'foyer:Famille LEFÈVRE', 'personne:Lefèvre Zoé']);
  });

  it('prend les caractères spéciaux à la lettre, refuse une recherche trop courte', async () => {
    expect(await chercher('%%')).toEqual([]);
    expect(await chercher("l'_\\")).toEqual([]);
    expect((await sa.envoyer('get', '/api/recherche?q=a')).status).toBe(400);
  });

  it('reste dans l’établissement, et réservée aux comptes connectés', async () => {
    await entrer('Recherche B');
    expect(await chercher('lefevre')).toEqual([]);
    expect((await new Navigateur(app).envoyer('get', '/api/recherche?q=lefevre')).status).toBe(401);
  });
});
