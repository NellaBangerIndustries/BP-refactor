import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { CalendrierScolaireService, type Vacances } from '../src/calendrier/calendrier-scolaire.service.js';
import { calculerJoursFeriesFrance } from '../src/calendrier/jours-feries.js';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

/** Faux calendrier (académie de Paris 2026-2027) : les tests ne dépendent pas d'internet. */
const VACANCES: Vacances[] = [
  { libelle: 'Vacances de la Toussaint', debut: '2026-10-17', fin: '2026-11-01', pont: false },
  { libelle: 'Vacances de Noël', debut: '2026-12-19', fin: '2027-01-03', pont: false },
  { libelle: "Vacances d'Hiver", debut: '2027-02-06', fin: '2027-02-21', pont: false },
  { libelle: 'Vacances de Printemps', debut: '2027-04-03', fin: '2027-04-18', pont: false },
  { libelle: "Pont de l'Ascension", debut: '2027-05-07', fin: '2027-05-07', pont: true },
  { libelle: "Vacances d'Été", debut: '2027-07-03', fin: '2027-09-01', pont: false },
];
const fauxCalendrier = {
  academies: async () => ['Paris', 'Strasbourg'],
  vacances: async (academie: string) => (academie === 'Paris' ? VACANCES : []),
  // Rentrée le 1er septembre, veille des vacances le 2 juillet ; rien de publié au-delà de 2030.
  datesNationales: async (libelle: string) => {
    const a = Number(libelle.slice(0, 4));
    return a > 2030 ? { debut: null, fin: null } : { debut: `${a}-09-01`, fin: `${a + 1}-07-02` };
  },
};

describe('Calendrier officiel d’une année scolaire (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  let annee: string;
  let creation: { calendrier?: unknown };
  const email = `sa-calendrier-${randomUUID()}@test.fr`;
  const mdp = 'mot-de-passe-calendrier';

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, email, mdp);
    app = await creerApplication((b) => b.overrideProvider(CalendrierScolaireService).useValue(fauxCalendrier));
    sa = new Navigateur(app);
    await sa.connexion(email, mdp);
    const org = (await sa.envoyer('post', '/api/organisations', { nom: 'Calendrier', statut: 'public', typeStructure: 'metropole', profil: 'artistique' })).body.id;
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: org });
    const res = await sa.envoyer('post', '/api/fiches/socle.annee_scolaire', {
      valeurs: { libelle: '2026-2027', date_debut: '2026-09-01', date_fin: '2027-07-03' },
    });
    annee = (res.body as { cle: { id: string } }).cle.id;
    creation = res.body;
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('calcule les mêmes jours fériés dans la base et dans l’API, sur deux siècles', async () => {
    const { rows } = await owner.query<{ jour: string; nom: string }>(
      `select jour::text, nom from socle.jours_feries('1950-01-01', '2149-12-31', true) order by jour`);
    const attendus = [];
    for (let a = 1950; a <= 2149; a++) attendus.push(...calculerJoursFeriesFrance(a, true).map((j) => ({ jour: j.date, nom: j.nom })));
    expect(rows).toEqual(attendus);
  });

  it('ferme d’office les jours fériés d’une année créée, puis ajoute les périodes et ponts choisis, une seule fois', async () => {
    const url = `/api/calendrier/annees/${annee}/propositions?academie=Paris`;
    const p = (await sa.envoyer('get', url)).body;
    expect(p.annee.anneeScolaire).toBe('2026-2027');
    expect(p.periodes.map((x: { debut: string; fin: string }) => `${x.debut}→${x.fin}`)).toEqual([
      '2026-09-01→2026-10-16', '2026-11-02→2026-12-18', '2027-01-04→2027-02-05', '2027-02-22→2027-04-02', '2027-04-19→2027-07-02',
    ]);
    const FERIES = ['2026-11-01', '2026-11-11', '2026-12-25', '2027-01-01', '2027-03-29', '2027-05-01', '2027-05-06', '2027-05-08', '2027-05-17'];
    expect(p.feries.map((x: { date: string }) => x.date)).toEqual(FERIES);
    expect(p.ponts).toEqual([{ date: '2027-05-07', libelle: "Pont de l'Ascension", existe: false }]);

    // Dès la création de l'année, la base a fermé ses jours fériés : ils sont déjà présents.
    expect(p.feries.every((x: { existe: boolean }) => x.existe)).toBe(true);
    const fermes = (await sa.envoyer('get', `/api/fiches/socle.jour_ferme?filtre=annee_scolaire_id&valeur=${annee}`)).body.lignes as { date_fermeture: string }[];
    expect(fermes.map((j) => j.date_fermeture).sort()).toEqual(FERIES);
    const seulsFeries = await sa.envoyer('post', `/api/calendrier/annees/${annee}`, { periodes: [], ponts: [] });
    expect(seulsFeries.status).toBe(201);
    expect(seulsFeries.body).toEqual({ periodes: 0, joursFeries: 0, ponts: 0 });

    const ajout = await sa.envoyer('post', `/api/calendrier/annees/${annee}`, {
      periodes: p.periodes.map(({ libelle, debut, fin }: Record<string, string>) => ({ libelle, debut, fin })),
      ponts: [{ date: '2027-05-07', libelle: "Pont de l'Ascension" }],
    });
    expect(ajout.body).toEqual({ periodes: 5, joursFeries: 0, ponts: 1 });

    // Deuxième passage : tout est marqué présent, et rien n'est dupliqué.
    const encore = (await sa.envoyer('get', url)).body;
    expect([...encore.periodes, ...encore.feries, ...encore.ponts].every((x: { existe: boolean }) => x.existe)).toBe(true);
    const bis = await sa.envoyer('post', `/api/calendrier/annees/${annee}`, {
      periodes: [{ libelle: 'Période 1', debut: '2026-09-01', fin: '2026-10-16' }],
      ponts: [{ date: '2027-05-07', libelle: "Pont de l'Ascension" }],
    });
    expect(bis.body).toEqual({ periodes: 0, joursFeries: 0, ponts: 0 });
    const jours = (await sa.envoyer('get', `/api/fiches/socle.jour_ferme?filtre=annee_scolaire_id&valeur=${annee}`)).body.lignes as { date_fermeture: string }[];
    expect(jours.map((j) => j.date_fermeture).sort()).toEqual([...FERIES, '2027-05-07'].sort());
  });

  it('ajoute Vendredi saint et Saint-Étienne en Alsace-Moselle', async () => {
    const p = (await sa.envoyer('get', `/api/calendrier/annees/${annee}/propositions?academie=Paris&alsaceMoselle=true`)).body;
    expect(p.feries.find((x: { date: string }) => x.date === '2027-03-26')).toMatchObject({ libelle: 'Vendredi saint', existe: false });
    expect(p.feries.find((x: { date: string }) => x.date === '2026-12-26')).toMatchObject({ libelle: 'Saint-Étienne', existe: false });
    const ajout = await sa.envoyer('post', `/api/calendrier/annees/${annee}`, { periodes: [], ponts: [], alsaceMoselle: true });
    expect(ajout.body).toEqual({ periodes: 0, joursFeries: 2, ponts: 0 });
  });

  it('suggère la prochaine année que l’établissement n’a pas, avec les dates nationales', async () => {
    // L'établissement a 2026-2027 : la suggestion est l'année en cours si elle manque, sinon la suivante.
    const maintenant = new Date();
    const enCours = maintenant.getUTCMonth() >= 7 ? maintenant.getUTCFullYear() : maintenant.getUTCFullYear() - 1;
    const a = Math.max(enCours, 2027);
    const res = await sa.envoyer('get', '/api/calendrier/annee-suivante');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ annee: { libelle: `${a}-${a + 1}`, debut: `${a}-09-01`, fin: `${a + 1}-07-02` } });

    // Toutes les années publiées existent déjà : la suivante est proposée, sans dates inventées.
    for (let x = a; x <= 2030; x++) {
      const creee = await sa.envoyer('post', '/api/fiches/socle.annee_scolaire', {
        valeurs: { libelle: `${x}-${x + 1}`, date_debut: `${x}-09-01`, date_fin: `${x + 1}-07-02` },
      });
      expect(creee.status).toBe(201);
    }
    const b = Math.max(a, 2031);
    expect((await sa.envoyer('get', '/api/calendrier/annee-suivante')).body).toEqual({ annee: { libelle: `${b}-${b + 1}`, debut: null, fin: null } });
  });

  it('crée les périodes d’activité d’une nouvelle année sans les vacances de l’académie de l’établissement', async () => {
    // Sans académie (établissement de départ) : l'année est créée, sans périodes, et la réponse le dit.
    expect(creation.calendrier).toEqual({ statut: 'sans_academie' });

    // Autre établissement, dans une session à part : académie de Paris réglée dans ses informations.
    const nav = new Navigateur(app);
    await nav.connexion(email, mdp);
    const org = (await nav.envoyer('post', '/api/organisations', { nom: 'Calendrier auto', statut: 'public', typeStructure: 'commune', profil: 'artistique' })).body.id;
    await nav.envoyer('post', '/api/auth/organisation-active', { organisationId: org });
    const reglage = await nav.envoyer('patch', '/api/fiches/socle.organisation', { cle: { id: org }, valeurs: { academie: 'Paris' } });
    expect(reglage.status).toBe(200);
    expect((await nav.envoyer('patch', '/api/fiches/socle.organisation', { cle: { id: org }, valeurs: { academie: 'Atlantide' } })).status).toBe(400);

    const res = await nav.envoyer('post', '/api/fiches/socle.annee_scolaire', {
      valeurs: { libelle: '2026-2027', date_debut: '2026-09-01', date_fin: '2027-07-02' },
    });
    expect(res.status).toBe(201);
    expect(res.body.calendrier).toEqual({ statut: 'ok', academie: 'Paris', periodes: 5, ponts: 1 });
    const id = res.body.cle.id as string;
    const periodes = (await nav.envoyer('get', `/api/fiches/socle.periode_activite?filtre=annee_scolaire_id&valeur=${id}&tri=date_debut`)).body.lignes as Record<string, string>[];
    expect(periodes.map((x) => `${x.date_debut}→${x.date_fin}`)).toEqual([
      '2026-09-01→2026-10-16', '2026-11-02→2026-12-18', '2027-01-04→2027-02-05', '2027-02-22→2027-04-02', '2027-04-19→2027-07-02',
    ]);
    const jours = (await nav.envoyer('get', `/api/fiches/socle.jour_ferme?filtre=annee_scolaire_id&valeur=${id}`)).body.lignes as Record<string, string>[];
    expect(jours.find((j) => j.date_fermeture === '2027-05-07')?.libelle).toBe("Pont de l'Ascension");
    expect(jours).toHaveLength(10); // 9 fériés (base) + le pont

    // Modifiable ensuite comme toute fiche.
    const premiere = periodes[0];
    expect((await nav.envoyer('patch', '/api/fiches/socle.periode_activite', { cle: { id: premiere.id }, valeurs: { date_debut: '2026-09-14' } })).status).toBe(200);

    // Vacances de l'année suivante pas encore publiées : année créée, sans périodes.
    const suivante = await nav.envoyer('post', '/api/fiches/socle.annee_scolaire', {
      valeurs: { libelle: '2027-2028', date_debut: '2027-09-02', date_fin: '2028-07-03' },
    });
    expect(suivante.status).toBe(201);
    expect(suivante.body.calendrier).toEqual({ statut: 'non_publie', academie: 'Paris' });
  });

  it('applique une période à tous les sites ou à plusieurs', async () => {
    const site = async (nom: string) => (await sa.envoyer('post', '/api/fiches/socle.site', { valeurs: { nom } })).body.cle.id as string;
    const [nord, sud] = [await site('Nord'), await site('Sud')];
    const valeurs = { annee_scolaire_id: annee, libelle: 'Stage', date_debut: '2026-10-19', date_fin: '2026-10-23' };
    const creer = (site_ids: string | null) => sa.envoyer('post', '/api/fiches/socle.periode_activite', { valeurs: { ...valeurs, site_ids } });
    const res = await creer(`{${sud},${nord},${sud}}`);
    expect(res.status).toBe(201);
    const id = res.body.cle.id as string;
    const lire = async () => (await sa.envoyer('get', `/api/fiches/socle.periode_activite?filtre=id&valeur=${id}`)).body.lignes[0];
    expect(await lire()).toMatchObject({ site_ids: `{${[nord, sud].sort().join(',')}}`, site_ids__libelle: 'Nord, Sud' });

    const { options } = (await sa.envoyer('get', '/api/fiches/socle.periode_activite/options/site_ids')).body;
    expect(options.map((o: { libelle: string }) => o.libelle)).toEqual(expect.arrayContaining(['Nord', 'Sud']));
    expect((await creer(`{${randomUUID()}}`)).status).toBe(400); // site inconnu, ou d'un autre établissement
    expect((await creer('{}')).status).toBe(400); // « aucun site » n'existe pas

    // Vide = tous les sites, d'un seul coup.
    expect((await sa.envoyer('patch', '/api/fiches/socle.periode_activite', { cle: { id }, valeurs: { site_ids: null } })).status).toBe(200);
    expect((await lire()).site_ids).toBeNull();
    expect((await sa.envoyer('delete', '/api/fiches/socle.periode_activite', { cle: { id } })).status).toBeLessThan(300);
  });

  it('refuse une académie inconnue, une date hors de l’année et un rôle sans droit', async () => {
    expect((await sa.envoyer('get', `/api/calendrier/annees/${annee}/propositions?academie=Atlantide`)).status).toBe(400);
    expect((await sa.envoyer('get', `/api/calendrier/annees/${randomUUID()}/propositions?academie=Paris`)).status).toBe(404);
    const horsAnnee = await sa.envoyer('post', `/api/calendrier/annees/${annee}`, { periodes: [], ponts: [{ date: '2027-08-15', libelle: 'Assomption' }] });
    expect(horsAnnee.status).toBe(400);
    const inversee = await sa.envoyer('post', `/api/calendrier/annees/${annee}`, { periodes: [{ libelle: 'X', debut: '2027-01-10', fin: '2027-01-01' }], ponts: [] });
    expect(inversee.status).toBe(400);
    expect((await sa.envoyer('post', `/api/calendrier/annees/${annee}`, { periodes: [], ponts: [{ date: '2027-02-30', libelle: 'X' }] })).status).toBe(400);

    const userEmail = `consult-calendrier-${randomUUID()}@test.fr`;
    await sa.envoyer('post', '/api/utilisateurs', { email: userEmail, motDePasse: 'mot-de-passe-consult', role: 'consultation' });
    const consultation = new Navigateur(app);
    await consultation.connexion(userEmail, 'mot-de-passe-consult');
    expect((await consultation.envoyer('get', `/api/calendrier/annees/${annee}/propositions?academie=Paris`)).status).toBe(403);
    expect((await consultation.envoyer('get', '/api/calendrier/annee-suivante')).status).toBe(403);
    expect((await consultation.envoyer('post', `/api/calendrier/annees/${annee}`, { periodes: [], ponts: [] })).status).toBe(403);
  });
});
