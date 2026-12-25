import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

type Ligne = Record<string, string | null>;

describe('Secrétariat : un établissement, tous les droits sauf les comptes (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  let secretariat: Navigateur;
  let orgA: string;
  let orgB: string;
  let siteB: string;
  const suffixe = randomUUID().slice(0, 8);
  const email = `sa-secr-${suffixe}@test.fr`;
  const emailSecr = `secretariat-${suffixe}@test.fr`;

  const creer = async (nav: Navigateur, entite: string, valeurs: object) => {
    const res = await nav.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const lignes = async (nav: Navigateur, entite: string) => (await nav.envoyer('get', `/api/fiches/${entite}?limite=200`)).body.lignes as Ligne[];

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, email, 'mot-de-passe-secr-sa');
    app = await creerApplication();
    sa = new Navigateur(app);
    await sa.connexion(email, 'mot-de-passe-secr-sa');
    const organisation = (nom: string) =>
      sa.envoyer('post', '/api/organisations', { nom, statut: 'prive', typeStructure: 'association', profil: 'artistique' }).then((r) => r.body.id as string);
    orgA = await organisation(`Secrétariat A ${suffixe}`);
    orgB = await organisation(`Secrétariat B ${suffixe}`);

    // Établissement B : un site et une personne que le secrétariat de A ne doit jamais voir.
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: orgB });
    siteB = await creer(sa, 'socle.site', { nom: 'Site de B' });
    await creer(sa, 'personnes.personne', { nom: 'Secret', prenom: 'Bérénice' });

    // Secrétariat de A.
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: orgA });
    await sa.envoyer('post', '/api/utilisateurs', { email: emailSecr, motDePasse: 'mot-de-passe-secretariat', role: 'secretariat' });
    secretariat = new Navigateur(app);
    await secretariat.connexion(emailSecr, 'mot-de-passe-secretariat');
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('est rattaché à son seul établissement, avec toutes les permissions sauf l’administration', async () => {
    const moi = (await secretariat.envoyer('get', '/api/auth/moi')).body;
    expect(moi).toMatchObject({ type: 'utilisateur', organisation: { id: orgA }, personnel: true });
    const { rows } = await owner.query<{ code: string }>('select code from socle.permission order by code');
    expect(moi.permissions).toEqual(rows.map((r) => r.code).filter((c) => c !== 'administration'));
    expect(moi.permissions).toContain('etablissement.parametrer');
    // Il ne peut pas changer d'établissement : réservé au super administrateur.
    expect((await secretariat.envoyer('post', '/api/auth/organisation-active', { organisationId: orgB })).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/auth/moi')).body.organisation.id).toBe(orgA);
  });

  it('modifie tout dans son établissement : informations, paramètres, cours, matériel, médiathèque', async () => {
    const modif = await secretariat.envoyer('patch', '/api/fiches/socle.organisation', { cle: { id: orgA }, valeurs: { academie: 'Lyon', siret: '12345678901234' } });
    expect(modif.status).toBe(200);
    const site = await creer(secretariat, 'socle.site', { nom: 'Site principal' });
    const salle = await creer(secretariat, 'ressources.salle', { site_id: site, nom: 'Salle 1', capacite: '12' });
    const annee = await creer(secretariat, 'socle.annee_scolaire', { libelle: '2026-2027', date_debut: '2026-09-01', date_fin: '2027-07-02' });
    await creer(secretariat, 'socle.liste_valeur', { type_liste: 'motif_absence', code: 'MALADIE', libelle: 'Maladie' });
    const departement = await creer(secretariat, 'pedagogie.departement', { code: 'VENTS', libelle: 'Vents' });
    const classe = await creer(secretariat, 'pedagogie.classe', { departement_id: departement, code: 'FLU', libelle: 'Flûte' });
    const cours = await creer(secretariat, 'pedagogie.cours', { annee_scolaire_id: annee, classe_id: classe, site_id: site, salle_id: salle, jour_semaine: '2', heure_debut: '17:00', heure_fin: '18:00' });
    await creer(secretariat, 'pedagogie.seance', { cours_id: cours, salle_id: salle, debut: '2026-09-08T15:00:00Z', fin: '2026-09-08T16:00:00Z' });
    const materiel = await creer(secretariat, 'ressources.materiel', { libelle: 'Flûte traversière', empruntable: 'true', etat: 'bon' });
    const personne = await creer(secretariat, 'personnes.personne', { nom: 'Roux', prenom: 'Inès' });
    await creer(secretariat, 'ressources.pret', { materiel_id: materiel, emprunteur_id: personne, date_debut: '2026-09-10', date_fin_prevue: '2027-06-30' });
    await creer(secretariat, 'ressources.notice_media', { type: 'partition', titre: 'Syrinx' });
    // Paramètres du calendrier officiel (jours fériés déjà fermés par la base à la création de l'année).
    expect((await secretariat.envoyer('get', `/api/calendrier/annees/${annee}/propositions?academie=Atlantide`)).status).toBe(400); // autorisé, académie refusée
    expect((await lignes(secretariat, 'socle.jour_ferme')).length).toBeGreaterThan(0);
    // Suppression aussi.
    expect((await secretariat.envoyer('delete', '/api/fiches/socle.liste_valeur', { cle: { id: (await lignes(secretariat, 'socle.liste_valeur'))[0].id } })).status).toBe(204);
  });

  it('enregistre séparément les horaires d’accueil et de fréquentation d’un site, et refuse un horaire illisible', async () => {
    const accueil = '{"lundi": "9h-12h, 14h-18h30"}';
    const id = await creer(secretariat, 'socle.site', { nom: 'Site à horaires', horaires_accueil: accueil });
    const modifier = (valeurs: object) => secretariat.envoyer('patch', '/api/fiches/socle.site', { cle: { id }, valeurs });
    expect((await modifier({ horaires_frequentation: '{"samedi": "8h-22h"}' })).status).toBe(200);
    const site = (await lignes(secretariat, 'socle.site')).find((s) => s.id === id);
    expect(site).toMatchObject({ horaires_accueil: accueil, horaires_frequentation: '{"samedi": "8h-22h"}' });
    for (const faux of ['{"lundi": "matin"}', '{"lundi": "9h-25h"}', '{"noel": "9h-12h"}', '[]']) {
      const refus = await modifier({ horaires_accueil: faux });
      expect([faux, refus.status]).toEqual([faux, 400]);
      expect(refus.body.message).toContain('Horaires d’accueil illisibles');
    }
  });

  it('ne gère ni les comptes, ni les rôles, ni le journal d’audit', async () => {
    expect((await secretariat.envoyer('get', '/api/utilisateurs')).status).toBe(403);
    expect((await secretariat.envoyer('post', '/api/utilisateurs', { email: `x-${suffixe}@test.fr`, motDePasse: 'mot-de-passe-xxxx', role: 'administration' })).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/utilisateurs/roles')).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/audit')).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/organisations')).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/gestion/tables')).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/fiches/socle.utilisateur')).status).toBe(403);
  });

  it('ne voit ni ne modifie rien d’un autre établissement', async () => {
    expect((await lignes(secretariat, 'socle.organisation')).map((o) => o.id)).toEqual([orgA]);
    expect((await lignes(secretariat, 'socle.site')).map((s) => s.nom)).not.toContain('Site de B');
    expect((await lignes(secretariat, 'personnes.personne')).map((p) => p.nom)).not.toContain('Secret');
    expect((await secretariat.envoyer('get', `/api/fiches/socle.site?filtre=id&valeur=${siteB}`)).body.lignes).toEqual([]);
    expect((await secretariat.envoyer('patch', '/api/fiches/socle.site', { cle: { id: siteB }, valeurs: { nom: 'Piraté' } })).status).toBe(404);
    expect((await secretariat.envoyer('delete', '/api/fiches/socle.site', { cle: { id: siteB } })).status).toBe(404);
    expect((await secretariat.envoyer('patch', '/api/fiches/socle.organisation', { cle: { id: orgB }, valeurs: { nom: 'Piraté' } })).status).toBe(404);
    // organisation_id n'est jamais saisi : impossible de créer une ligne dans un autre établissement.
    expect((await secretariat.envoyer('post', '/api/fiches/socle.site', { valeurs: { nom: 'Intrus', organisation_id: orgB } })).status).toBe(400);
    const { rows } = await owner.query('select count(*)::int as n from socle.site where nom = any($1)', [['Piraté', 'Intrus']]);
    expect(rows[0].n).toBe(0);
  });
});
