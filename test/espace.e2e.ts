import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

const jour = (decalage: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + decalage);
  return d.toISOString().slice(0, 10);
};

describe('Espace élève (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  const email = `sa-espace-${randomUUID()}@test.fr`;
  const mdp = 'mot-de-passe-espace';
  const ids: Record<string, string> = {};
  // E-mails uniques : la base de test garde les comptes des passages précédents.
  const suffixe = randomUUID().slice(0, 8);
  const emailLea = `lea-${suffixe}@eleve.test`;
  const emailSecr = `secretariat-${suffixe}@espace.test`;

  const creer = async (entite: string, valeurs: object) => {
    const res = await sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, email, mdp);
    app = await creerApplication();
    sa = new Navigateur(app);
    await sa.connexion(email, mdp);
    const org = (await sa.envoyer('post', '/api/organisations', { nom: 'Espace élève', statut: 'prive', typeStructure: 'association', profil: 'artistique' })).body.id;
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: org });

    // Établissement : une année en cours, deux cours (violon, piano), une enseignante.
    const site = await creer('socle.site', { nom: 'Centre' });
    const salle = await creer('ressources.salle', { site_id: site, nom: 'Salle 1', capacite: '20' });
    const annee = await creer('socle.annee_scolaire', { libelle: 'Année test', date_debut: jour(-60), date_fin: jour(200), etat: 'en_cours' });
    const departement = await creer('pedagogie.departement', { code: 'INSTR', libelle: 'Instruments' });
    const violon = await creer('pedagogie.classe', { departement_id: departement, code: 'VLN', libelle: 'Violon' });
    const piano = await creer('pedagogie.classe', { departement_id: departement, code: 'PNO', libelle: 'Piano' });
    const profPersonne = await creer('personnes.personne', { civilite: 'Mme', nom: 'Durand', prenom: 'Anne' });
    const prof = await creer('personnes.enseignant', { personne_id: profPersonne });
    ids.prof = profPersonne;
    const cours = (classe: string, debut: string, fin: string) =>
      creer('pedagogie.cours', { annee_scolaire_id: annee, classe_id: classe, site_id: site, salle_id: salle, enseignant_id: prof, jour_semaine: '3', heure_debut: debut, heure_fin: fin });
    const coursViolon = await cours(violon, '14:00', '15:00');
    const coursPiano = await cours(piano, '16:00', '17:00');
    const seance = (c: string, j: number, h: string) =>
      creer('pedagogie.seance', { cours_id: c, salle_id: salle, debut: `${jour(j)}T${h}:00Z`, fin: `${jour(j)}T${h.replace(/^(\d\d)/, (x) => String(Number(x) + 1).padStart(2, '0'))}:00Z` });
    const passee = await seance(coursViolon, -7, '12');
    await seance(coursViolon, 1, '12');
    await seance(coursPiano, 1, '14');

    // Deux élèves : Léa (violon) et Hugo (piano).
    const eleve = async (nom: string, prenom: string, c: string) => {
      const personne = await creer('personnes.personne', { nom, prenom });
      const e = await creer('personnes.eleve', { personne_id: personne });
      const inscription = await creer('pedagogie.inscription', { eleve_id: e, annee_scolaire_id: annee });
      const ic = await creer('pedagogie.inscription_cours', { inscription_id: inscription, cours_id: c, date_entree: jour(-60) });
      return { personne, ic };
    };
    const lea = await eleve('Martin', 'Léa', coursViolon);
    const hugo = await eleve('Petit', 'Hugo', coursPiano);
    ids.lea = lea.personne;
    ids.hugo = hugo.personne;
    // Les absences ne sont pas des fiches : insérées en SQL, dans le contexte de l'établissement (RLS).
    await owner.query('begin');
    await owner.query(`select set_config('app.organisation_id', $1, true)`, [org]);
    await owner.query('insert into suivi.absence (organisation_id, inscription_cours_id, seance_id, justifiee) values ($1, $2, $3, true)', [org, lea.ic, passee]);
    await owner.query('commit');
    const materiel = await creer('ressources.materiel', { libelle: 'Violon 3/4', empruntable: 'true', etat: 'bon' });
    await creer('ressources.pret', { materiel_id: materiel, emprunteur_id: lea.personne, date_debut: jour(-10), date_fin_prevue: jour(100) });
    const materielHugo = await creer('ressources.materiel', { libelle: 'Clavier numérique', empruntable: 'true', etat: 'bon' });
    await creer('ressources.pret', { materiel_id: materielHugo, emprunteur_id: hugo.personne, date_debut: jour(-10), date_fin_prevue: jour(100) });
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('crée l’accès à l’espace élève : seulement pour un élève, une fois, sans rôle', async () => {
    const acces = await sa.envoyer('post', '/api/utilisateurs/eleve', { personneId: ids.lea, email: emailLea, motDePasse: 'violon-de-lea-2026' });
    expect(acces.status).toBe(201);
    expect(acces.body).toMatchObject({ email: emailLea, roles: [] });
    const encore = await sa.envoyer('post', '/api/utilisateurs/eleve', { personneId: ids.lea, email: `lea2-${suffixe}@eleve.test`, motDePasse: 'violon-de-lea-2026' });
    expect(encore.status).toBe(409);
    expect(encore.body.message).toBe('Cette personne a déjà un compte de connexion.');
    expect((await sa.envoyer('post', '/api/utilisateurs/eleve', { personneId: ids.prof, email: `prof-${suffixe}@eleve.test`, motDePasse: 'mot-de-passe-prof' })).status).toBe(400);
    expect((await sa.envoyer('get', `/api/utilisateurs/personne/${ids.lea}`)).body.compte).toMatchObject({ email: emailLea, personnel: false });
    expect((await sa.envoyer('get', `/api/utilisateurs/personne/${ids.hugo}`)).body).toEqual({ compte: null });
    const liste = (await sa.envoyer('get', '/api/utilisateurs')).body as { email: string; personne: string | null }[];
    expect(liste.find((u) => u.email === emailLea)).toMatchObject({ personne: 'Léa Martin', eleve: true });
  });

  it('montre à l’élève ses cours, ses prochaines séances, ses absences et ses prêts, rien d’autre', async () => {
    const lea = new Navigateur(app);
    await lea.connexion(emailLea, 'violon-de-lea-2026');
    expect((await lea.envoyer('get', '/api/auth/moi')).body).toMatchObject({ type: 'utilisateur', personnel: false, personneId: ids.lea, eleve: true });

    const res = await lea.envoyer('get', '/api/espace');
    expect(res.status).toBe(200);
    const e = res.body;
    expect(e.eleve).toMatchObject({ nom: 'Martin', prenom: 'Léa', etablissement: 'Espace élève' });
    expect(e.annee).toMatchObject({ libelle: 'Année test' });
    expect(e.cours).toEqual([expect.objectContaining({ cours: 'Violon', enseignant: 'Mme Durand', salle: 'Salle 1', jour: 3, debut: '14:00', fin: '15:00' })]);
    expect(e.seances).toHaveLength(1); // la séance passée et celle du piano n'y sont pas
    expect(e.seances[0]).toMatchObject({ cours: 'Violon', statut: 'prevue', salle: 'Salle 1' });
    expect(e.absences).toEqual([expect.objectContaining({ cours: 'Violon', justifiee: true })]);
    expect(e.prets).toEqual([expect.objectContaining({ objet: 'Violon 3/4', retour: null })]);
    expect(e.emprunts).toEqual([]);
    // Rien de l'autre élève, de son cours ni de son prêt.
    const texte = JSON.stringify(e);
    for (const autre of ['Hugo', 'Petit', 'Piano', 'Clavier']) expect(texte).not.toContain(autre);
  });

  it('garde le numéro d’élève dans la copie de ses données', async () => {
    const lea = new Navigateur(app);
    await lea.connexion(emailLea, 'violon-de-lea-2026');
    const copie = await lea.envoyer('get', '/api/profil/export');
    expect(copie.status).toBe(200);
    expect(copie.body.scolarite.eleve.numero).toMatch(/\S/);
  });

  it('ne laisse à l’élève aucune donnée de l’établissement', async () => {
    const lea = new Navigateur(app);
    await lea.connexion(emailLea, 'violon-de-lea-2026');
    expect((await lea.envoyer('get', '/api/fiches')).body).toEqual([]);
    for (const entite of ['pedagogie.cours', 'pedagogie.seance', 'personnes.personne', 'ressources.salle', 'socle.organisation', 'ressources.materiel']) {
      expect((await lea.envoyer('get', `/api/fiches/${entite}`)).status).toBe(403);
    }
    expect((await lea.envoyer('get', '/api/fiches/pedagogie.cours/options/salle_id')).status).toBe(403);
    expect((await lea.envoyer('get', '/api/utilisateurs')).status).toBe(403);
    // Référentiel public des communes : ouvert à l’élève (Mon profil), mais il ne peut rien y ajouter.
    expect((await lea.envoyer('get', '/api/communes/recherche?q=x')).status).toBe(400); // autorisé, mais trop court
    expect((await lea.envoyer('post', '/api/communes', { codeInsee: '83069', codePostal: '83400' })).status).toBe(403);
    expect((await lea.envoyer('get', '/api/organisations')).status).toBe(403);
    expect((await lea.envoyer('post', '/api/fiches/pedagogie.seance', { valeurs: {} })).status).toBe(403);
  });

  it('refuse l’espace élève à un compte sans fiche élève, et garde au personnel ses fiches', async () => {
    expect((await sa.envoyer('get', '/api/espace')).status).toBe(403); // super administrateur : pas de personne

    await sa.envoyer('post', '/api/utilisateurs', { email: emailSecr, motDePasse: 'accueil-du-lundi-2026', role: 'secretariat' });
    const secretariat = new Navigateur(app);
    await secretariat.connexion(emailSecr, 'accueil-du-lundi-2026');
    expect((await secretariat.envoyer('get', '/api/espace')).status).toBe(403);
    expect((await secretariat.envoyer('get', '/api/fiches/pedagogie.cours')).status).toBe(200);
    expect((await secretariat.envoyer('get', '/api/auth/moi')).body).toMatchObject({ personnel: true, eleve: false });
  });
});
