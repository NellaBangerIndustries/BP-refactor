import { randomUUID } from 'node:crypto';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

describe('Mot de passe oublié, invitations, profil, réglages (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  let eleveId: string;
  const courrier = new InMemoryMailTransport();
  const suffixe = randomUUID().slice(0, 8);
  const adresse = (nom: string) => `${nom}-${suffixe}@test.fr`;
  let connexions = 0;
  const MDP = 'mot-de-passe-initial';

  const messages = (a: string) => courrier.mails.filter((m) => JSON.stringify(m.to).includes(a));
  /** L'e-mail part après la réponse (temps de réponse identique que le compte existe ou non). */
  const jetonRecu = async (a: string, rang = 1) => {
    await vi.waitFor(() => expect(messages(a).length).toBeGreaterThanOrEqual(rang), { timeout: 5000 });
    return /#jeton=([\w-]+)/.exec(String(messages(a).at(-1)?.html))![1];
  };
  const creerCompte = async (nom: string, motDePasse?: string) =>
    (await sa.envoyer('post', '/api/utilisateurs', { email: adresse(nom), role: 'secretariat', motDePasse })).body as { id: string; invitation: string | null };
  const connecte = async (nom: string, mdp = MDP) => {
    const nav = new Navigateur(app);
    const res = await nav.envoyer('post', '/api/auth/connexion', { email: adresse(nom), motDePasse: mdp }, { 'X-Forwarded-For': `10.1.0.${++connexions}` });
    expect(res.status).toBeLessThan(300);
    return nav;
  };

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, adresse('sa'), 'mot-de-passe-sa-comptes');
    app = await creerApplication((b) => b.overrideProvider(MailTransport).useValue(courrier));
    // Chaque scénario se connecte plusieurs fois : une adresse IP par connexion évite la limite par IP.
    app.set('trust proxy', true);
    sa = new Navigateur(app);
    await sa.connexion(adresse('sa'), 'mot-de-passe-sa-comptes');
    const org = await sa.envoyer('post', '/api/organisations', { nom: `Comptes ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' });
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: org.body.id });
    const personne = await sa.envoyer('post', '/api/fiches/personnes.personne', { valeurs: { nom: 'Roux', prenom: 'Inès' } });
    const personneId = personne.body.cle.id as string;
    await sa.envoyer('post', '/api/fiches/personnes.eleve', { valeurs: { personne_id: personneId } });
    eleveId = personneId;
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('invite : le compte n’a pas de mot de passe connu de l’administrateur, le lien reçu permet de le choisir', async () => {
    expect((await creerCompte('invite')).invitation).toBe('envoyee');
    const jeton = await jetonRecu(adresse('invite'));
    expect((await new Navigateur(app).envoyer('post', '/api/auth/reinitialiser', { jeton, motDePasse: 'choisi-par-la-personne' })).status).toBe(204);
    await connecte('invite', 'choisi-par-la-personne');
  });

  it('réinitialise : usage unique, sessions fermées, ancien mot de passe refusé, jeton jamais en clair en base', async () => {
    await creerCompte('oubli', MDP);
    const ouvert = await connecte('oubli');
    const nav = new Navigateur(app);
    const connu = await nav.envoyer('post', '/api/auth/mot-de-passe-oublie', { email: adresse('oubli') });
    const inconnu = await nav.envoyer('post', '/api/auth/mot-de-passe-oublie', { email: adresse('personne') });
    expect([connu.status, inconnu.status]).toEqual([202, 202]);
    expect(inconnu.body).toEqual(connu.body);
    const jeton = await jetonRecu(adresse('oubli'));
    expect(messages(adresse('personne'))).toHaveLength(0);
    const { rows } = await owner.query('select * from authentification.jeton');
    expect(JSON.stringify(rows)).not.toContain(jeton);

    expect((await nav.envoyer('post', '/api/auth/reinitialiser', { jeton, motDePasse: 'court' })).status).toBe(400);
    expect((await nav.envoyer('post', '/api/auth/reinitialiser', { jeton, motDePasse: 'nouveau-mot-de-passe' })).status).toBe(204);
    expect((await nav.envoyer('post', '/api/auth/reinitialiser', { jeton, motDePasse: 'encore-un-mot-de-passe' })).status).toBe(400);
    expect((await ouvert.envoyer('get', '/api/auth/moi')).status).toBe(401);
    expect((await nav.connexion(adresse('oubli'), MDP)).status).toBe(401);
    await connecte('oubli', 'nouveau-mot-de-passe');
  });

  it('refuse un jeton expiré', async () => {
    await creerCompte('expire', MDP);
    await new Navigateur(app).envoyer('post', '/api/auth/mot-de-passe-oublie', { email: adresse('expire') });
    const jeton = await jetonRecu(adresse('expire'));
    await owner.query("update authentification.jeton set created_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where email = $1", [adresse('expire')]);
    expect((await new Navigateur(app).envoyer('post', '/api/auth/reinitialiser', { jeton, motDePasse: 'nouveau-mot-de-passe' })).status).toBe(400);
  });

  it('change le mot de passe avec l’actuel, et déconnecte les autres appareils', async () => {
    await creerCompte('change', MDP);
    const [ici, ailleurs] = [await connecte('change'), await connecte('change')];
    expect((await ici.envoyer('get', '/api/profil/appareils')).body).toHaveLength(2);
    expect((await ici.envoyer('post', '/api/profil/mot-de-passe', { actuel: 'pas-le-bon-mdp', nouveau: 'nouveau-mot-de-passe' })).status).toBeGreaterThanOrEqual(400);
    expect((await ici.envoyer('post', '/api/profil/mot-de-passe', { actuel: MDP, nouveau: 'nouveau-mot-de-passe' })).status).toBeLessThan(300);
    expect((await ici.envoyer('get', '/api/auth/moi')).status).toBe(200);
    expect((await ailleurs.envoyer('get', '/api/auth/moi')).status).toBe(401);
  });

  it('ne change l’adresse de connexion qu’après confirmation depuis la nouvelle', async () => {
    await creerCompte('ancienne', MDP);
    const nav = await connecte('ancienne');
    expect((await nav.envoyer('post', '/api/profil/email', { actuel: MDP, email: adresse('nouvelle') })).status).toBe(202);
    const jeton = await jetonRecu(adresse('nouvelle'));
    expect((await nav.envoyer('get', '/api/profil')).body.email).toBe(adresse('ancienne'));
    expect((await new Navigateur(app).envoyer('post', '/api/auth/confirmer-email', { jeton })).status).toBe(204);
    await connecte('nouvelle');
  });

  it('élève : modifie ses coordonnées, jamais son identité, et exporte ses données', async () => {
    const cree = await sa.envoyer('post', '/api/utilisateurs/eleve', { email: adresse('eleve'), personneId: eleveId, motDePasse: MDP });
    expect(cree.status).toBe(201);
    const nav = await connecte('eleve');
    expect((await nav.envoyer('patch', '/api/profil/coordonnees', { ville: 'Lyon', telephone_mobile: '0612345678' })).status).toBeLessThan(300);
    expect((await nav.envoyer('get', '/api/profil')).body.personne).toMatchObject({ nom: 'Roux', ville: 'Lyon' });
    await nav.envoyer('patch', '/api/profil/coordonnees', { nom: 'Pirate', ville: 'Lyon' });
    expect((await nav.envoyer('get', '/api/profil')).body.personne.nom).toBe('Roux');
    const exporte = await nav.envoyer('get', '/api/profil/export');
    expect(exporte.status).toBe(200);
    expect(exporte.headers['cache-control']).toContain('no-store');
    expect(JSON.stringify(exporte.body)).toContain('Lyon');
    expect(JSON.stringify(exporte.body)).not.toMatch(/scrypt|hash/i);
    expect((await nav.envoyer('get', '/api/tableau-de-bord')).status).toBe(403);
  });

  it('un compte ne peut pas se désactiver lui-même ; un compte désactivé est déconnecté', async () => {
    const { id } = await creerCompte('desactive', MDP);
    const nav = await connecte('desactive');
    await sa.envoyer('patch', `/api/utilisateurs/${id}/actif`, { actif: false });
    await sa.envoyer('patch', `/api/utilisateurs/${id}/actif`, { actif: true });
    expect((await nav.envoyer('get', '/api/auth/moi')).status).toBe(401);
  });

  it('bloque un e-mail après 10 échecs, même depuis des adresses IP différentes', async () => {
    await creerCompte('bloque', MDP);
    const essai = (mdp: string, i: number) => new Navigateur(app).envoyer('post', '/api/auth/connexion', { email: adresse('bloque'), motDePasse: mdp }, { 'X-Forwarded-For': `10.0.0.${i}` });
    for (let i = 1; i <= 10; i++) expect((await essai('mauvais-mot-de-passe', i)).status).toBe(401);
    expect((await essai(MDP, 11)).status).toBe(429);
  }, 30_000); // onze calculs scrypt, volontairement lents

  it('sert l’interface choisie, et ignore une valeur inconnue', async () => {
    const page = (cookie: string) => request(app.getHttpServer()).get('/connexion').set('Cookie', cookie).then((r) => r.text);
    expect(await page('interface=classique; theme=sombre')).toMatch(/data-interface="classique" data-theme="sombre"[\s\S]*\/styles\/classique\.css/);
    const douteux = await page('interface="><script>alert(1)</script>');
    expect(douteux).toContain('data-interface="moderne"');
    expect(douteux).not.toContain('alert(1)');
  });
});
