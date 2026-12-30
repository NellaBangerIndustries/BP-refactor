import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

interface Categorie { cle: string; libelle: string; n: number }

describe('Statistiques des élèves (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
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
  const eleve = async (nom: string, personne: object, inscription: object, cours: string[]) => {
    const eleve_id = await creer('personnes.eleve', { personne_id: await creer('personnes.personne', { nom, prenom: 'Test', ...personne }) });
    const inscription_id = await creer('pedagogie.inscription', { eleve_id, annee_scolaire_id: ids.annee, ...inscription });
    for (const cours_id of cours) await creer('pedagogie.inscription_cours', { inscription_id, cours_id });
    return inscription_id;
  };
  const lire = (requete: string, qui = sa) => qui.envoyer('get', `/api/statistiques?${requete}`);
  const compte = async (requete: string) => {
    const res = await lire(requete);
    expect(res.status).toBe(200);
    return Object.fromEntries((res.body.categories as Categorie[]).map((c) => [c.libelle, c.n]));
  };

  beforeAll(async () => {
    app = await creerApplication();
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-${suffixe}@stat.test`, MDP);
    sa = new Navigateur(app);
    await sa.connexion(`sa-${suffixe}@stat.test`, MDP);
    const entrer = async (nom: string) => {
      const res = await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' });
      if (res.status !== 201) throw new Error(JSON.stringify(res.body));
      await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: res.body.id });
      ids.nord = await creer('socle.site', { nom: 'Nord' });
      ids.annee = await creer('socle.annee_scolaire', { libelle: 'Actuelle', date_debut: `${an}-01-01`, date_fin: `${an}-12-31`, etat: 'en_cours' });
    };
    await entrer('Stat B');
    await eleve('Ailleurs', { sexe: 'F' }, { site_id: ids.nord }, []);

    await entrer('Stat A');
    ids.sud = await creer('socle.site', { nom: 'Sud' });
    ids.cursus = await creer('pedagogie.cursus', { code: 'C', libelle: 'Complet' });
    const cours = async (code: string, libelle: string, discipline?: string, nb = 1) => {
      ids[code] = await creer('pedagogie.departement', { code, libelle, ...(discipline ? { discipline } : {}) });
      const classe_id = await creer('pedagogie.classe', { departement_id: ids[code], code, libelle: `Classe ${libelle}` });
      return Promise.all(Array.from({ length: nb }, () => creer('pedagogie.cours', { annee_scolaire_id: ids.annee, classe_id, site_id: ids.nord })));
    };
    const [violon1, violon2] = await cours('COR', 'Cordes', 'musique', 2);
    const [ballet] = await cours('DAN', 'Danse', 'danse');
    const [cirque] = await cours('CIR', 'Cirque');
    // Deux cours de violon et un de danse : un élève en musique, un en danse, un seul au total.
    await eleve('Un', { sexe: 'F', date_naissance: `${an - 10}-01-01`, ville: 'Lille' }, { site_id: ids.nord, cursus_id: ids.cursus }, [violon1, violon2, ballet]);
    await eleve('Deux', { sexe: 'M', date_naissance: `${an - 10}-01-02`, ville: ' lille ' }, { site_id: ids.sud }, [violon1]);
    await eleve('Trois', { sexe: 'F' }, { site_id: ids.sud }, [cirque]);
    await eleve('Quatre', { date_naissance: `${an - 40}-06-01` }, { site_id: ids.nord }, []);
    await eleve('Parti', { sexe: 'M' }, { statut: 'demission' }, [violon1]);
    await sa.envoyer('post', '/api/utilisateurs', { email: `c-${suffixe}@stat.test`, motDePasse: MDP, role: 'consultation' });
    consultation = new Navigateur(app);
    await consultation.connexion(`c-${suffixe}@stat.test`, MDP);
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('compte chaque élève une fois par catégorie, sans les départs ni les autres établissements', async () => {
    const { body } = await lire('critere=discipline');
    expect(body).toMatchObject({ total: 4, multiple: true, annee: { id: ids.annee } });
    expect(await compte('critere=discipline')).toEqual({ Musique: 2, Danse: 1, 'Discipline à préciser': 1, 'Aucun cours': 1 });
    expect(await compte('critere=departement')).toEqual({ Cordes: 2, Danse: 1, Cirque: 1, 'Aucun cours': 1 });
    expect(await compte('critere=classe')).toMatchObject({ 'Classe Cordes': 2 });
  });

  it('répartit par site, sexe, cursus, commune et tarif', async () => {
    expect(await compte('critere=site')).toEqual({ Nord: 2, Sud: 2 });
    expect(await compte('critere=sexe')).toEqual({ Féminin: 2, Masculin: 1, 'Non renseigné': 1 });
    expect(await compte('critere=cursus')).toEqual({ Complet: 1, 'Sans cursus': 3 });
    expect(Object.values(await compte('critere=commune'))).toEqual([2, 2]);
    expect(await compte('critere=tarif')).toEqual({ 'Aucun tarif': 4 });
    expect(await compte('critere=zone')).toEqual({ 'Sans zone': 4 });
    expect(await compte('critere=quotient')).toEqual({ 'Non renseignée': 4 });
  });

  it('calcule l’âge au premier jour de l’année, avec les tranches demandées', async () => {
    expect(await compte('critere=age&ages=annee')).toMatchObject({ '10 ans': 1, '9 ans': 1, '39 ans': 1, 'Date de naissance manquante': 1 });
    expect(await compte('critere=age&ages=10,18')).toEqual({ 'Moins de 10 ans': 1, '10 à 17 ans': 1, '18 ans et plus': 1, 'Date de naissance manquante': 1 });
    for (const ages of ['18,6', 'x', '1;2']) expect((await lire(`critere=age&ages=${ages}`)).status).toBe(400);
  });

  it('croise deux critères sur le même cours, et filtre', async () => {
    const { body } = await lire('critere=discipline&croisement=departement');
    const nom = (liste: Categorie[], cle: string) => liste.find((c) => c.cle === cle)?.libelle;
    const cases = (body.croisements as { cle: string; serie: string; n: number }[]).map((c) => `${nom(body.categories, c.cle)}/${nom(body.series, c.serie)}=${c.n}`);
    // Pas de « Musique/Danse », bien qu'un élève fasse les deux.
    expect(cases.sort()).toEqual(['Aucun cours/Aucun cours=1', 'Danse/Danse=1', 'Discipline à préciser/Cirque=1', 'Musique/Cordes=2']);
    expect(await compte(`critere=departement&discipline=musique`)).toEqual({ Cordes: 2 });
    expect((await lire(`critere=age&croisement=sexe&site=${ids.sud}`)).body.total).toBe(2);
    expect((await lire(`critere=sexe&departement=${ids.COR}&sexe=F&cursus=${ids.cursus}`)).body.total).toBe(1);
  });

  it('respecte les droits', async () => {
    const options = (await consultation.envoyer('get', '/api/statistiques/options')).body;
    const codes = options.criteres.map((c: { code: string }) => c.code);
    expect(codes).toContain('site');
    expect(codes).not.toContain('tarif');
    expect((await lire('critere=sexe', consultation)).status).toBe(200);
    expect((await lire('critere=tarif', consultation)).status).toBe(403);
    expect((await lire('critere=sexe&croisement=tarif', consultation)).status).toBe(403);
    expect((await lire('critere=nom')).status).toBe(400);
    expect((await lire(`critere=sexe&annee=${randomUUID()}`)).status).toBe(404);
    expect((await new Navigateur(app).envoyer('get', '/api/statistiques?critere=sexe')).status).toBe(401);
  });
});
