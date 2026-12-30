import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { MODELE } from '../src/tarifs/modele.js';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

interface Eleve { id: string; eleve: string; quotient: number | null; tarif: { total: number; tranche: string; manques: string[]; trimestres: number } }

describe('Tarifs (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  let consultation: Navigateur;
  const ids: Record<string, string> = {};
  const suffixe = randomUUID().slice(0, 8);
  const MDP = 'accueil-du-lundi-2026';

  const creer = async (entite: string, valeurs: object) => {
    const res = await sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const entrer = async (nom: string) => {
    const res = await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'public', typeStructure: 'intercommunalite', profil: 'artistique' });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: res.body.id });
    return res.body.id as string;
  };
  const choisir = (id: string, corps: object, qui = sa) => qui.envoyer('patch', `/api/tarifs/eleves/${id}`, corps);
  const liste = async () => (await sa.envoyer('get', '/api/tarifs/eleves')).body.eleves as Eleve[];
  const grille = (corps: object, qui = sa) => qui.envoyer('post', `/api/tarifs/grille/${ids.annee}`, corps);

  beforeAll(async () => {
    app = await creerApplication();
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-${suffixe}@tarif.test`, MDP);
    sa = new Navigateur(app);
    await sa.connexion(`sa-${suffixe}@tarif.test`, MDP);
    ids.orgA = await entrer('Tarif A');
    ids.annee = await creer('socle.annee_scolaire', { libelle: '2026-2027', date_debut: '2026-09-01', date_fin: '2027-06-30', etat: 'en_cours' });
    ids.close = await creer('socle.annee_scolaire', { libelle: '2025-2026', date_debut: '2025-09-01', date_fin: '2026-06-30', etat: 'cloturee' });
    const commune = async (nom: string, hors: boolean) => creer('finance.commune', { nom, zone_tarif_id: await creer('finance.zone_tarif', { code: nom, libelle: nom, hors_territoire: String(hors) }) });
    const foyer = async (nom: string, commune_id: string) => creer('personnes.foyer', { libelle: nom, commune_id });
    ids.dedans = await foyer('Dedans', await commune('Cogolin', false));
    ids.dehors = await foyer('Dehors', await commune('Fréjus', true));
    const inscrire = async (nom: string, foyers: string[], date_inscription = '2026-06-20', plus: object = {}) => {
      const personne_id = await creer('personnes.personne', { nom, prenom: 'Test', date_naissance: '2015-03-02' });
      for (const foyer_id of foyers) await creer('personnes.membre_foyer', { foyer_id, personne_id, role: 'enfant' });
      ids[`${nom}Eleve`] = await creer('personnes.eleve', { personne_id, ...plus });
      ids[nom] = await creer('pedagogie.inscription', { eleve_id: ids[`${nom}Eleve`], annee_scolaire_id: ids.annee, date_inscription });
    };
    await inscrire('Aine', [ids.dedans]);
    await inscrire('Cadet', [ids.dedans], '2027-01-10');
    await inscrire('Loin', [ids.dehors]);
    await inscrire('Separe', [ids.dedans, ids.dehors]);
    await inscrire('Cham', [ids.dedans], '2026-06-20', { horaires_amenages: 'true' });
    await creer('pedagogie.inscription', { eleve_id: ids.CadetEleve, annee_scolaire_id: ids.close, date_inscription: '2025-06-20' });

    await sa.envoyer('post', '/api/utilisateurs', { email: `lecture-${suffixe}@tarif.test`, motDePasse: MDP, role: 'consultation' });
    consultation = new Navigateur(app);
    await consultation.connexion(`lecture-${suffixe}@tarif.test`, MDP);
  });
  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('propose la grille du conservatoire, puis la rend telle qu’enregistrée', async () => {
    expect((await sa.envoyer('get', '/api/tarifs/eleves')).body).toMatchObject({ sansGrille: true, eleves: [] });
    expect((await choisir(ids.Aine, { formule: 'parcours' })).status).toBe(409);
    expect((await sa.envoyer('get', '/api/tarifs/grille')).body).toMatchObject({ grille: null, proposition: { grille: MODELE, origine: null } });
    expect((await grille(MODELE)).body.grille).toEqual(MODELE);
    expect((await sa.envoyer('get', '/api/tarifs/grille')).body).toMatchObject({ grille: MODELE, proposition: null });
  });

  it('refuse une grille incohérente ou une année clôturée', async () => {
    expect((await grille({ ...MODELE, seuils: [100000, 90000, 200000, 250000] })).status).toBe(400);
    expect((await grille({ ...MODELE, location: [1, 2] })).status).toBe(400);
    expect((await sa.envoyer('post', `/api/tarifs/grille/${ids.close}`, MODELE)).status).toBe(409);
  });

  it('calcule selon le foyer, la date et la situation', async () => {
    const aine = (await choisir(ids.Aine, { formule: 'parcours', quotient: 120000 })).body as Eleve;
    expect(aine.tarif).toMatchObject({ total: 32400, tranche: 'B', manques: [] }); // 294 + 30 de frais
    // Même foyer, donc même quotient ; déjà inscrit l'an dernier, donc sans frais ; arrivé en janvier.
    expect((await choisir(ids.Cadet, { formule: 'parcours' })).body.tarif).toMatchObject({ total: 19600, trimestres: 2 });
    expect((await choisir(ids.Loin, { formule: 'parcours', premiereInscription: false })).body.tarif).toMatchObject({ total: 48530, tranche: 'E' }); // 422 + 15 %
    // CHAMD d'office pour un élève aux horaires aménagés.
    expect((await liste()).find((e) => e.id === ids.Cham)!.tarif).toMatchObject({ total: 5000, manques: [] });
  });

  it('parents séparés : demande le foyer payeur au lieu d’en choisir un', async () => {
    expect((await choisir(ids.Separe, { formule: 'initiation' })).body.tarif.manques).toHaveLength(1);
    expect((await choisir(ids.Separe, { formule: 'initiation', quotient: 1000 })).status).toBe(409);
    await sa.envoyer('patch', '/api/fiches/pedagogie.inscription', { cle: { id: ids.Separe }, valeurs: { foyer_id: ids.dehors } });
    expect((await liste()).find((e) => e.id === ids.Separe)!.tarif).toMatchObject({ total: 35775, manques: [] }); // 285 + 15 % + 30
  });

  it('changer de formule efface ce qui n’a plus de sens', async () => {
    expect((await choisir(ids.Aine, { formule: 'parcours', supplements: [null, '2027-01-10'] })).body).toMatchObject({ supplements: [null, '2027-01-10'], tarif: { total: 49900 } }); // 324 + 105 + 70
    // Changer autre chose garde les dates ; une date après la fin de l'année est refusée.
    expect((await choisir(ids.Aine, { formule: 'parcours', location: false })).body.supplements).toEqual([null, '2027-01-10']);
    expect((await choisir(ids.Aine, { formule: 'parcours', supplements: ['2027-09-01'] })).status).toBe(400);
    expect((await choisir(ids.Aine, { formule: 'atelier' })).body).toMatchObject({ supplements: [], quotient: 120000 });
    await choisir(ids.Aine, { formule: 'inclusif', mdphVueLe: '2026-06-20' });
    expect((await choisir(ids.Aine, { formule: 'parcours' })).body).toMatchObject({ mdphVueLe: null, tarif: { total: 32400 } });
  });

  it('une grille modifiée s’applique aussitôt, et range les foyers dans la bonne tranche', async () => {
    const tranche = async () => {
      const { body } = await sa.envoyer('get', `/api/dossiers/eleves/${ids.AineEleve}`);
      return [body.foyerPayeur?.tranche ?? null, body.selonGrille.total];
    };
    await sa.envoyer('patch', '/api/fiches/pedagogie.inscription', { cle: { id: ids.Aine }, valeurs: { foyer_id: ids.dedans } });
    expect(await tranche()).toEqual(['Tarif B : jusqu’à 1500 €', 32400]);
    expect((await grille({ ...MODELE, seuils: [120000, 150000, 200000, 250000], parcoursEnfant: [20000, 29400, 32600, 35800, 42200] })).status).toBe(200);
    expect(await tranche()).toEqual(['Tarif A : jusqu’à 1200 €', 23000]);
    expect((await grille({ ...MODELE, seuils: [100000], ...Object.fromEntries(Object.entries(MODELE).filter(([c, v]) => Array.isArray(v) && c !== 'seuils').map(([c]) => [c, [1, 2]])) })).status).toBe(409);
    expect((await grille(MODELE)).status).toBe(200);
  });

  it('réservé à qui a le droit, et cloisonné par établissement', async () => {
    for (const chemin of ['grille', 'eleves', `eleves/${ids.Aine}`]) expect((await consultation.envoyer('get', `/api/tarifs/${chemin}`)).status, chemin).toBe(403);
    expect((await choisir(ids.Aine, { formule: 'parcours' }, consultation)).status).toBe(403);
    expect((await grille(MODELE, consultation)).status).toBe(403);
    await entrer('Tarif B');
    expect((await sa.envoyer('get', `/api/tarifs/eleves/${ids.Aine}`)).status).toBe(404);
    expect((await choisir(ids.Aine, { formule: 'atelier' })).status).toBe(404);
    expect((await grille(MODELE)).status).toBe(404);
  });
});
