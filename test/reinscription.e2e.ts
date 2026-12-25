import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

describe('Réinscription pour l’année suivante (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  let secretariat: Navigateur;
  let consultation: Navigateur;
  const ids: Record<string, string> = {};
  const suffixe = randomUUID().slice(0, 8);
  const MDP = 'accueil-du-lundi-2026';
  const an = new Date().getFullYear();

  const creer = async (entite: string, valeurs: object) => {
    const res = await sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const inscrire = async (nom: string, plus: object = {}) => {
    const eleve_id = await creer('personnes.eleve', { personne_id: await creer('personnes.personne', { nom, prenom: 'Test' }) });
    return creer('pedagogie.inscription', { eleve_id, annee_scolaire_id: ids.annee, site_id: ids.site, dossier_complet: 'true', ...plus });
  };
  const lire = async () => (await secretariat.envoyer('get', '/api/reinscriptions')).body;
  const ligne = async (id: string) => (await lire()).lignes.find((l: { id: string }) => l.id === id);
  const reinscrire = (inscriptionIds: string[], nav = secretariat) => nav.envoyer('post', '/api/reinscriptions', { inscriptionIds });

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-reins-${suffixe}@test.fr`, 'super-admin-reinscription');
    app = await creerApplication();
    sa = new Navigateur(app);
    await sa.connexion(`sa-reins-${suffixe}@test.fr`, 'super-admin-reinscription');
    const organisation = async (nom: string) =>
      (await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' })).body.id as string;
    const entrer = (id: string) => sa.envoyer('post', '/api/auth/organisation-active', { organisationId: id });
    const preparer = async (id: string) => {
      await entrer(id);
      ids.site = await creer('socle.site', { nom: 'Site' });
      ids.annee = await creer('socle.annee_scolaire', { libelle: 'Actuelle', date_debut: `${an}-01-01`, date_fin: `${an}-12-31`, etat: 'en_cours' });
    };
    const [a, b] = [await organisation('Reins A'), await organisation('Reins B')];
    await preparer(b);
    ids.ailleurs = await inscrire('Ailleurs');
    await preparer(a);
    for (const role of ['secretariat', 'consultation']) {
      await sa.envoyer('post', '/api/utilisateurs', { email: `${role}-${suffixe}@reins.test`, motDePasse: MDP, role });
    }
    secretariat = new Navigateur(app);
    await secretariat.connexion(`secretariat-${suffixe}@reins.test`, MDP);
    consultation = new Navigateur(app);
    await consultation.connexion(`consultation-${suffixe}@reins.test`, MDP);
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('demande d’abord l’année suivante', async () => {
    const id = await inscrire('Tôt');
    expect(await lire()).toMatchObject({ depuis: { libelle: 'Actuelle' }, vers: null, lignes: [] });
    const refus = await reinscrire([id]);
    expect(refus.status).toBe(409);
    expect(refus.body.message).toMatch(/année scolaire suivante/);
    ids.suivante = await creer('socle.annee_scolaire', { libelle: 'Suivante', date_debut: `${an + 1}-01-01`, date_fin: `${an + 1}-12-31` });
  });

  it('reprend foyer, cursus et site d’une inscription complétée, une seule fois', async () => {
    const foyer_id = await creer('personnes.foyer', { libelle: 'Famille Reprise' });
    const id = await inscrire('Reprise', { foyer_id });
    expect((await reinscrire([id])).body).toEqual({ reinscrits: 1, annee: 'Suivante' });
    const l = await ligne(id);
    expect(l).toMatchObject({ etat: 'faite', suivante_statut: 'reinscrit' });
    const { lignes } = (await secretariat.envoyer('get', `/api/fiches/pedagogie.inscription?filtre=id&valeur=${l.suivante_id}`)).body;
    expect(lignes[0]).toMatchObject({ annee_scolaire_id: ids.suivante, foyer_id, site_id: ids.site, statut: 'reinscrit', dossier_complet: 'false' });
    const deuxieme = await reinscrire([id]);
    expect(deuxieme.status).toBe(409);
    expect(deuxieme.body.message).toMatch(/déjà une inscription/);
  });

  it('refuse une inscription incomplète, sans réinscrire les autres', async () => {
    const pret = await inscrire('Prêt');
    const incomplet = await inscrire('Incomplet', { dossier_complet: 'false' });
    const refus = await reinscrire([pret, incomplet]);
    expect(refus.status).toBe(409);
    expect(refus.body.message).toMatch(/Incomplet Test : complétez d’abord/);
    expect((await ligne(pret)).etat).toBe('a_reinscrire');
    expect((await ligne(incomplet)).etat).toBe('incomplete');
    // Plusieurs à la fois, une fois tous complétés.
    await secretariat.envoyer('patch', '/api/fiches/pedagogie.inscription', { cle: { id: incomplet }, valeurs: { dossier_complet: 'true' } });
    expect((await reinscrire([pret, incomplet])).body).toEqual({ reinscrits: 2, annee: 'Suivante' });
  });

  it('écarte les élèves partis et ceux d’un autre établissement', async () => {
    const parti = await inscrire('Parti', { statut: 'demission' });
    expect(await ligne(parti)).toBeUndefined();
    expect((await reinscrire([parti])).status).toBe(409);
    expect((await reinscrire([ids.ailleurs])).status).toBe(409);
  });

  it('laisse la consultation voir, pas réinscrire', async () => {
    const id = await inscrire('Lecture');
    expect((await consultation.envoyer('get', '/api/reinscriptions')).status).toBe(200);
    expect((await reinscrire([id], consultation)).status).toBe(403);
  });
});
