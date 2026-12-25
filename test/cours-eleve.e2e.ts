import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

describe('Cours et département d’un élève, depuis sa fiche (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  let secretariat: Navigateur;
  let consultation: Navigateur;
  let orgA: string;
  const ids: Record<string, string> = {};
  const suffixe = randomUUID().slice(0, 8);
  const MDP = 'accueil-du-lundi-2026';
  const an = new Date().getFullYear();

  const creer = async (entite: string, valeurs: object) => {
    const res = await sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const eleve = async (nom: string) => creer('personnes.eleve', { personne_id: await creer('personnes.personne', { nom, prenom: 'Test' }) });
  const cours = (libelle: string, plus: object = {}) =>
    creer('pedagogie.cours', { annee_scolaire_id: ids.annee, classe_id: ids.violon, site_id: ids.site, libelle, ...plus });
  const ajouter = (e: string, c: string, nav = secretariat) => nav.envoyer('post', `/api/eleves/${e}/cours`, { coursId: c });
  const lire = async (e: string, nav = secretariat) => (await nav.envoyer('get', `/api/eleves/${e}/cours`)).body;

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-cours-${suffixe}@test.fr`, 'super-admin-des-cours');
    app = await creerApplication();
    sa = new Navigateur(app);
    await sa.connexion(`sa-cours-${suffixe}@test.fr`, 'super-admin-des-cours');
    const organisation = async (nom: string) =>
      (await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' })).body.id as string;
    const entrer = (id: string) => sa.envoyer('post', '/api/auth/organisation-active', { organisationId: id });
    orgA = await organisation('Cours A');
    const orgB = await organisation('Cours B');
    await entrer(orgB);
    ids.eleveB = await eleve('Ailleurs');
    await entrer(orgA);
    ids.site = await creer('socle.site', { nom: 'Site' });
    ids.annee = await creer('socle.annee_scolaire', { libelle: 'En cours', date_debut: `${an}-01-01`, date_fin: `${an}-12-31`, etat: 'en_cours' });
    ids.cordes = await creer('pedagogie.departement', { code: 'CORDES', libelle: 'Cordes' });
    ids.ancien = await creer('pedagogie.departement', { code: 'ANCIEN', libelle: 'Ancien', actif: 'false' });
    ids.violon = await creer('pedagogie.classe', { departement_id: ids.cordes, code: 'VIO', libelle: 'Violon' });
    for (const role of ['secretariat', 'consultation']) {
      await sa.envoyer('post', '/api/utilisateurs', { email: `${role}-${suffixe}@cours.test`, motDePasse: MDP, role });
    }
    secretariat = new Navigateur(app);
    await secretariat.connexion(`secretariat-${suffixe}@cours.test`, MDP);
    consultation = new Navigateur(app);
    await consultation.connexion(`consultation-${suffixe}@cours.test`, MDP);
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('attribue l’élève à un département actif de l’établissement', async () => {
    const e = await eleve('Département');
    const modifier = (departement_id: string) => secretariat.envoyer('patch', '/api/fiches/personnes.eleve', { cle: { id: e }, valeurs: { departement_id } });
    expect((await modifier(ids.cordes)).status).toBe(200);
    expect((await lire(e)).departement).toBe(ids.cordes);
    expect((await modifier(ids.ancien)).status).toBe(400);
    const { options } = (await secretariat.envoyer('get', '/api/fiches/personnes.eleve/options/departement_id')).body;
    expect(options.map((o: { libelle: string }) => o.libelle)).toEqual(['Cordes']);
  });

  it('ajoute un cours en créant l’inscription à l’année, puis le retire', async () => {
    const e = await eleve('Ajout');
    const c = await cours('Violon débutant');
    expect((await lire(e)).disponibles.map((x: { id: string }) => x.id)).toContain(c);
    expect((await ajouter(e, c)).status).toBe(201);
    expect((await ajouter(e, c)).status).toBe(409);
    const suivi = await lire(e);
    expect(suivi.cours).toMatchObject([{ nom: 'Violon débutant', departement: 'Cordes', actif: true }]);
    expect(suivi.disponibles.map((x: { id: string }) => x.id)).not.toContain(c);
    const inscriptions = (await secretariat.envoyer('get', `/api/fiches/pedagogie.inscription?filtre=eleve_id&valeur=${e}`)).body.lignes;
    expect(inscriptions).toHaveLength(1);
    // Ajouté le jour même, sans suivi : effacé.
    const retrait = await secretariat.envoyer('delete', `/api/eleves/${e}/cours/${suivi.cours[0].id}`);
    expect(retrait.body).toEqual({ efface: true });
    expect((await lire(e)).cours).toEqual([]);
  });

  it('arrête un cours déjà suivi sans effacer l’historique, et permet de le reprendre', async () => {
    const e = await eleve('Historique');
    const c = await cours('Violon ancien');
    await ajouter(e, c);
    const id = (await lire(e)).cours[0].id;
    await owner.query('begin');
    await owner.query(`select set_config('app.organisation_id', $1, true)`, [orgA]);
    const maj = await owner.query(`update pedagogie.inscription_cours set created_at = now() - interval '10 days' where id = $1`, [id]);
    await owner.query('commit');
    expect(maj.rowCount).toBe(1);
    expect((await secretariat.envoyer('delete', `/api/eleves/${e}/cours/${id}`)).body).toEqual({ efface: false });
    expect((await lire(e)).cours).toMatchObject([{ id, actif: false }]);
    expect((await ajouter(e, c)).status).toBe(201);
    expect((await lire(e)).cours).toMatchObject([{ id, actif: true, sortie: null }]);
  });

  it('avertit pour un cours complet, même pour deux ajouts simultanés, et accepte après confirmation', async () => {
    const c = await cours('Une place', { capacite: '1' });
    const [a, b] = [await eleve('Premier'), await eleve('Second')];
    const statuts = (await Promise.all([ajouter(a, c), ajouter(b, c)])).map((r) => r.status);
    expect(statuts.toSorted((x, y) => x - y)).toEqual([201, 409]);
    const restant = (await lire(a)).cours.length ? b : a;
    const refus = await ajouter(restant, c);
    expect(refus.body).toMatchObject({ code: 'cours_complet', message: 'Ce cours est complet : 1 inscrit pour 1 place, marge comprise.' });
    const places = (id: string, nav = secretariat) => nav.envoyer('get', `/api/cours/${id}/places`);
    expect((await places(c)).body).toEqual({ avertissement: refus.body.message });
    expect((await places(await cours('Sans limite'))).body).toEqual({ avertissement: null });
    expect((await places(c, consultation)).status).toBe(403);
    expect((await secretariat.envoyer('post', `/api/eleves/${restant}/cours`, { coursId: c, depasser: true })).status).toBe(201);
  });

  it('signale deux cours aux mêmes heures, sans les refuser', async () => {
    const e = await eleve('Horaires');
    const lundi = (heure_debut: string, heure_fin: string) => ({ jour_semaine: '1', heure_debut, heure_fin });
    const [a, b, d] = [await cours('Lundi 17h', lundi('17:00', '18:00')), await cours('Lundi 17h30', lundi('17:30', '18:30')), await cours('Lundi 18h30', lundi('18:30', '19:00'))];
    expect((await ajouter(e, a)).body).toEqual({ conflits: [] });
    expect((await ajouter(e, b)).body).toEqual({ conflits: ['Lundi 17h'] });
    expect((await ajouter(e, d)).body).toEqual({ conflits: [] });
  });

  it('refuse d’ajouter un cours à une inscription en démission', async () => {
    const e = await eleve('Démission');
    await creer('pedagogie.inscription', { eleve_id: e, annee_scolaire_id: ids.annee, statut: 'demission' });
    expect((await ajouter(e, await cours('Après départ'))).status).toBe(409);
  });

  it('respecte les droits et le cloisonnement', async () => {
    const e = await eleve('Droits');
    const c = await cours('Droits');
    expect((await consultation.envoyer('get', `/api/eleves/${e}/cours`)).status).toBe(200);
    expect((await ajouter(e, c, consultation)).status).toBe(403);
    expect((await ajouter(e, c, new Navigateur(app))).status).toBe(401);
    expect((await ajouter(ids.eleveB, c)).status).toBe(404);
    expect((await secretariat.envoyer('get', `/api/eleves/${ids.eleveB}/cours`)).status).toBe(404);
    expect((await ajouter(e, randomUUID())).status).toBe(404);
  });
});
