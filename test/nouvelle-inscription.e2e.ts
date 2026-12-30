import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

describe('Nouvelle inscription en un formulaire, et fiches abandonnées (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  let secretariat: Navigateur;
  let consultation: Navigateur;
  const ids: Record<string, string> = {};
  const suffixe = randomUUID().slice(0, 8);
  const MDP = 'accueil-du-lundi-2026';
  const an = new Date().getFullYear();
  const jour = `${an}-06-15`;

  const creer = async (entite: string, valeurs: object) => {
    const res = await sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const cours = (libelle: string, plus: object = {}) =>
    creer('pedagogie.cours', { annee_scolaire_id: ids.annee, classe_id: ids.violon, site_id: ids.site, libelle, ...plus });
  const adresse = { ligne1: '1 rue des Arts', codePostal: '14000', ville: 'Caen' };
  const enfant = (nom: string, prenom = 'Léa') => ({ nom, prenom, naissance: `${an - 9}-03-02` });
  const parent = (nom: string, prenom = 'Marie', plus: object = {}) => ({ personne: { nom, prenom, civilite: 'Mme', email: 'marie@exemple.test' }, lien: 'mère', ...plus });
  const demande = (nom: string, plus: object = {}) => ({
    anneeId: ids.annee, dateInscription: jour, siteId: ids.site, eleve: enfant(nom), famille: { adresse, responsables: [parent(nom)] }, cours: [], ...plus,
  });
  const inscrire = (corps: object, nav = secretariat) => nav.envoyer('post', '/api/inscriptions/nouvelle', corps);
  const membres = async (foyer: string) =>
    (await owner.query(`select p.nom, p.prenom, m.role, m.lien_parente as lien, m.payeur, m.destinataire_courrier as courrier, p.ville
                          from personnes.membre_foyer m join personnes.personne p on p.id = m.personne_id where m.foyer_id = $1 order by m.role desc`, [foyer])).rows;
  const combien = async (nom: string) => (await owner.query('select count(*)::int as n from personnes.personne where nom = $1', [nom])).rows[0].n as number;
  const abandonnees = async (nav = secretariat) => (await nav.envoyer('get', '/api/fiches-abandonnees')).body as { type: string; id: string; nom: string; personne_id: string }[];

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-nouv-${suffixe}@test.fr`, 'super-admin-nouvelle-inscription');
    app = await creerApplication();
    sa = new Navigateur(app);
    await sa.connexion(`sa-nouv-${suffixe}@test.fr`, 'super-admin-nouvelle-inscription');
    const organisation = async (nom: string) =>
      (await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' })).body.id as string;
    const entrer = async (id: string) => {
      await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: id });
      // Les lectures directes de ce test respectent aussi le cloisonnement.
      await owner.query(`select set_config('app.organisation_id', $1, false)`, [id]);
    };
    const [a, b] = [await organisation('Nouv A'), await organisation('Nouv B')];
    await entrer(b);
    ids.foyerB = await creer('personnes.foyer', { libelle: 'Famille Ailleurs' });
    ids.personneB = await creer('personnes.personne', { nom: 'Ailleurs', prenom: 'Zoé' });
    await entrer(a);
    ids.site = await creer('socle.site', { nom: 'Site' });
    ids.annee = await creer('socle.annee_scolaire', { libelle: 'En cours', date_debut: `${an}-01-01`, date_fin: `${an}-12-31`, etat: 'en_cours' });
    ids.close = await creer('socle.annee_scolaire', { libelle: 'Close', date_debut: `${an - 1}-01-01`, date_fin: `${an - 1}-12-31`, etat: 'cloturee' });
    ids.cordes = await creer('pedagogie.departement', { code: 'CORDES', libelle: 'Cordes' });
    ids.violon = await creer('pedagogie.classe', { departement_id: ids.cordes, code: 'VIO', libelle: 'Violon' });
    for (const role of ['secretariat', 'consultation']) {
      await sa.envoyer('post', '/api/utilisateurs', { email: `${role}-${suffixe}@nouv.test`, motDePasse: MDP, role });
    }
    secretariat = new Navigateur(app);
    await secretariat.connexion(`secretariat-${suffixe}@nouv.test`, MDP);
    consultation = new Navigateur(app);
    await consultation.connexion(`consultation-${suffixe}@nouv.test`, MDP);
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('prépare le formulaire : années ouvertes et cours de l’année', async () => {
    const c = await cours('Violon A');
    const { body } = await secretariat.envoyer('get', '/api/inscriptions/nouvelle');
    expect(body.annees).toEqual([{ id: ids.annee, libelle: 'En cours' }]);
    expect(body.cours.map((x: { id: string }) => x.id)).toContain(c);
    expect((await secretariat.envoyer('get', `/api/inscriptions/nouvelle?annee=${ids.close}`)).status).toBe(404);
  });

  it('crée l’élève, ses deux parents, la famille, l’inscription et les cours', async () => {
    const [c1, c2] = [await cours('Lundi 17h', { jour_semaine: '1', heure_debut: '17:00', heure_fin: '18:00' }), await cours('Lundi 17h30', { jour_semaine: '1', heure_debut: '17:30', heure_fin: '18:30' })];
    const res = await inscrire(demande('Complet', {
      famille: { adresse, payeur: 1, responsables: [parent('Complet'), { personne: { nom: 'Dupré', prenom: 'Jean' }, lien: 'père', adresse: { ligne1: '2 rue B', codePostal: '14100', ville: 'Lisieux' } }] },
      cours: [{ id: c1 }, { id: c2 }],
    }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ nom: 'Léa Complet', annee: 'En cours', cours: 2 });
    expect(res.body.conflits).toHaveLength(1);
    expect(await membres(res.body.foyerId)).toEqual([
      { nom: 'Dupré', prenom: 'Jean', role: 'responsable_2', lien: 'père', payeur: true, courrier: true, ville: 'Lisieux' },
      { nom: 'Complet', prenom: 'Marie', role: 'responsable_1', lien: 'mère', payeur: false, courrier: false, ville: null },
      { nom: 'Complet', prenom: 'Léa', role: 'enfant', lien: null, payeur: false, courrier: false, ville: null },
    ]);
    const { rows: [i] } = await owner.query(`select i.statut, i.foyer_id, i.date_inscription::text as date, f.libelle, f.ville, e.numero_eleve <> '' as numero
      from pedagogie.inscription i join personnes.foyer f on f.id = i.foyer_id join personnes.eleve e on e.id = i.eleve_id where i.id = $1`, [res.body.inscriptionId]);
    expect(i).toEqual({ statut: 'inscrit', foyer_id: res.body.foyerId, date: jour, libelle: 'Famille COMPLET – DUPRÉ', ville: 'Caen', numero: true });
    ids.foyer = res.body.foyerId;
  });

  it('ajoute un frère à la même famille, sans la recréer', async () => {
    const res = await inscrire(demande('Complet', { eleve: enfant('Complet', 'Tom'), famille: { id: ids.foyer } }));
    expect(res.status).toBe(201);
    expect(res.body.foyerId).toBe(ids.foyer);
    expect((await membres(ids.foyer)).filter((m) => m.role === 'enfant').map((m) => m.prenom).toSorted((a, b) => a.localeCompare(b))).toEqual(['Léa', 'Tom']);
  });

  it('demande si un homonyme est la même personne, sans rien enregistrer', async () => {
    const refus = await inscrire(demande('complèt', { eleve: enfant('COMPLET', 'lea') }));
    expect(refus.status).toBe(409);
    expect(refus.body.code).toBe('homonyme');
    expect(refus.body.homonymes.map((h: { champ: string }) => h.champ)).toEqual(['eleve', 'responsable_1']);
    expect(refus.body.homonymes[0].personnes[0].foyers).toEqual([{ id: ids.foyer, libelle: 'Famille COMPLET – DUPRÉ' }]);
    expect(await combien('COMPLET')).toBe(0);
    // Même élève : son inscription de l'année existe déjà.
    const { id } = refus.body.homonymes[0].personnes[0];
    const deja = await inscrire(demande('x', { eleve: { id }, famille: { id: ids.foyer } }));
    expect(deja.status).toBe(409);
    expect(deja.body.message).toMatch(/déjà une inscription/);
    // Quelqu'un d'autre : accepté.
    const autre = await inscrire(demande('x', { eleve: { ...enfant('COMPLET', 'lea'), homonyme: true }, famille: { id: ids.foyer } }));
    expect(autre.status).toBe(201);
    // Une autre date de naissance suffit à les distinguer.
    const q = (naissance: string) => secretariat.envoyer('get', `/api/inscriptions/nouvelle/homonymes?nom=Complet&prenom=Tom&naissance=${naissance}`);
    expect((await q(`${an - 9}-03-02`)).body).toHaveLength(1);
    expect((await q(`${an - 20}-03-02`)).body).toEqual([]);
  });

  it('tout ou rien : un cours complet annule aussi les fiches', async () => {
    const plein = await cours('Une place', { capacite: '1' });
    expect((await inscrire(demande('Premier', { cours: [{ id: plein }] }))).status).toBe(201);
    const refus = await inscrire(demande('Second', { cours: [{ id: plein }] }));
    expect(refus.status).toBe(409);
    expect(refus.body).toMatchObject({ code: 'cours_complet', coursId: plein });
    expect(await combien('Second')).toBe(0);
    expect((await inscrire(demande('Second', { cours: [{ id: plein, depasser: true }] }))).status).toBe(201);
  });

  it('mineur : un responsable est exigé ; adulte seul : il paie pour lui-même', async () => {
    const seul = { adresse, responsables: [] };
    expect((await inscrire(demande('Mineur', { famille: seul }))).status).toBe(400);
    expect(await combien('Mineur')).toBe(0);
    const res = await inscrire(demande('Adulte', { eleve: { nom: 'Adulte', prenom: 'Paul', naissance: `${an - 40}-01-01` }, famille: seul }));
    expect(res.status).toBe(201);
    expect(await membres(res.body.foyerId)).toMatchObject([{ nom: 'Adulte', role: 'responsable_1', payeur: true, courrier: true }]);
  });

  it('reprend une personne abandonnée, qui quitte alors la liste', async () => {
    const id = await creer('personnes.personne', { nom: 'Oubliée', prenom: 'Nora', email: 'nora@exemple.test' });
    const vide = await creer('personnes.foyer', { libelle: 'Famille vide' });
    const jamais = await creer('personnes.eleve', { personne_id: await creer('personnes.personne', { nom: 'Jamais', prenom: 'Inscrit' }) });
    const prof = await creer('personnes.personne', { nom: 'Professeur', prenom: 'Utile' });
    await creer('personnes.enseignant', { personne_id: prof });
    const liste = await abandonnees(consultation);
    expect(liste.filter((l) => l.id === id || l.id === vide || l.id === jamais).map((l) => `${l.type} ${l.nom}`).toSorted((a, b) => a.localeCompare(b))).toEqual(['eleve Jamais Inscrit', 'foyer Famille vide', 'personne Oubliée Nora']);
    expect(liste.some((l) => [prof, ids.foyer, ids.foyerB, ids.personneB].includes(l.id))).toBe(false);

    expect((await secretariat.envoyer('get', `/api/inscriptions/nouvelle/personnes/${id}`)).body).toMatchObject({ nom: 'Oubliée', naissance: null, foyers: [] });
    expect((await inscrire(demande('Oubliée', { eleve: { id } }))).status).toBe(400); // date de naissance inconnue
    const res = await inscrire(demande('Oubliée', { eleve: { id, naissance: `${an - 8}-05-05`, email: 'autre@exemple.test' } }));
    expect(res.status).toBe(201);
    const { rows: [p] } = await owner.query('select email, date_naissance::text as ne from personnes.personne where id = $1', [id]);
    expect(p).toEqual({ email: 'nora@exemple.test', ne: `${an - 8}-05-05` });
    expect((await abandonnees()).some((l) => l.id === id)).toBe(false);

    // Fiche élève supprimée : la personne se réinscrit sans erreur, avec la même fiche.
    await secretariat.envoyer('delete', '/api/fiches/personnes.eleve', { cle: { id: jamais } });
    const { rows: [{ personne_id }] } = await owner.query('select personne_id from personnes.eleve where id = $1', [jamais]);
    const retour = await inscrire(demande('Jamais', { eleve: { id: personne_id, naissance: `${an - 8}-05-05` } }));
    expect(retour.body.eleveId).toBe(jamais);
  });

  it('respecte les droits, le cloisonnement et l’année clôturée', async () => {
    expect((await inscrire(demande('Refus'), consultation)).status).toBe(403);
    expect((await inscrire(demande('Refus'), new Navigateur(app))).status).toBe(401);
    expect((await inscrire(demande('Refus', { famille: { id: ids.foyerB } }))).status).toBe(404);
    expect((await inscrire(demande('Refus', { eleve: { id: ids.personneB } }))).status).toBe(404);
    expect((await secretariat.envoyer('get', `/api/inscriptions/nouvelle/personnes/${ids.personneB}`)).status).toBe(404);
    expect((await inscrire(demande('Refus', { anneeId: ids.close }))).status).toBe(409);
    expect((await inscrire(demande('Refus', { eleve: { ...enfant('Refus'), naissance: '2015-02-30' } }))).status).toBe(400);
    expect(await combien('Refus')).toBe(0);
  });
});
