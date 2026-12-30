import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

/** Date du jour à Paris, décalée de n jours. */
const jour = (n = 0) => {
  const d = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const jourSemaine = (iso: string) => String(new Date(`${iso}T12:00:00Z`).getUTCDay() || 7);

describe('Appel (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  const nav: Record<string, Navigateur> = {};
  const ids: Record<string, string> = {};
  const suffixe = randomUUID().slice(0, 8);
  const MDP = 'accueil-du-lundi-2026';

  const creer = async (entite: string, valeurs: object) => {
    const res = await nav.sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const connecter = async (nom: string) => {
    nav[nom] = new Navigateur(app);
    expect((await nav[nom].connexion(`${nom}-${suffixe}@appel.test`, MDP)).status).toBeLessThan(300);
  };
  const prof = async (nom: string) => {
    const personneId = await creer('personnes.personne', { nom, prenom: 'Prof' });
    ids[nom] = await creer('personnes.enseignant', { personne_id: personneId });
    const res = await nav.sa.envoyer('post', '/api/utilisateurs/enseignant', { personneId, email: `${nom}-${suffixe}@appel.test`, motDePasse: MDP });
    expect(res.status).toBe(201);
    await connecter(nom);
    return personneId;
  };
  const valider = (id: string, absences: object[], qui = nav.anne) => qui.envoyer('post', `/api/appel/seances/${id}`, { absences });
  const liste = async (id: string, qui = nav.anne) => (await qui.envoyer('get', `/api/appel/seances/${id}`)).body.eleves as { id: string; nom: string; etat: string; retard: number | null; verrouille: boolean }[];
  const annee = (chemin: string, plus: object = {}) => nav.sa.envoyer('post', `/api/appel/${chemin}`, { annee: ids.annee, depuis: jour(1), ...plus });

  beforeAll(async () => {
    app = await creerApplication();
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-${suffixe}@appel.test`, MDP);
    await connecter('sa');
    const org = await nav.sa.envoyer('post', '/api/organisations', { nom: `Appel ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' });
    await nav.sa.envoyer('post', '/api/auth/organisation-active', { organisationId: org.body.id });
    ids.site = await creer('socle.site', { nom: 'Centre' });
    ids.salle = await creer('ressources.salle', { site_id: ids.site, nom: 'Studio 1' });
    ids.annee = await creer('socle.annee_scolaire', { libelle: 'Actuelle', date_debut: jour(-60), date_fin: jour(60), etat: 'en_cours' });
    ids.classe = await creer('pedagogie.classe', { departement_id: await creer('pedagogie.departement', { code: 'CLA', libelle: 'Claviers' }), code: 'PNO', libelle: 'Piano' });
    ids.personneAnne = await prof('anne');
    await prof('paul');
    await nav.sa.envoyer('post', '/api/utilisateurs', { email: `secretariat-${suffixe}@appel.test`, motDePasse: MDP, role: 'secretariat' });
    await connecter('secretariat');

    ids.cours = await creer('pedagogie.cours', { annee_scolaire_id: ids.annee, classe_id: ids.classe, site_id: ids.site, salle_id: ids.salle, enseignant_id: ids.anne, jour_semaine: jourSemaine(jour(3)), heure_debut: '16:30', heure_fin: '18:00' });
    const inscrire = async (nom: string, plus: object = {}, statut = 'inscrit') => {
      const eleve_id = await creer('personnes.eleve', { personne_id: await creer('personnes.personne', { nom, prenom: 'Élève' }) });
      const inscription_id = await creer('pedagogie.inscription', { eleve_id, annee_scolaire_id: ids.annee, statut });
      ids[nom] = await creer('pedagogie.inscription_cours', { inscription_id, cours_id: ids.cours, date_entree: jour(-60), ...plus });
    };
    await inscrire('Alba');
    await inscrire('Brun');
    await inscrire('Parti', { date_sortie: jour(-20) });
    await inscrire('Demission', {}, 'demission');
    const seance = (n: number, plus: object = {}) => creer('pedagogie.seance', { cours_id: ids.cours, enseignant_id: ids.anne, debut: `${jour(n)}T10:00:00Z`, fin: `${jour(n)}T11:00:00Z`, ...plus });
    ids.jour = await seance(0);
    ids.hier = await seance(-1);
    ids.remplacee = await seance(-2, { enseignant_id: ids.paul });
    ids.annulee = await seance(-3, { statut: 'annulee' });
    ids.demain = await seance(30);
    // Cours sans élève : rien à appeler, donc jamais « oublié ».
    const vide = await creer('pedagogie.cours', { annee_scolaire_id: ids.annee, classe_id: ids.classe, site_id: ids.site, enseignant_id: ids.anne });
    await creer('pedagogie.seance', { cours_id: vide, enseignant_id: ids.anne, debut: `${jour(-1)}T14:00:00Z`, fin: `${jour(-1)}T15:00:00Z` });
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  it('l’enseignant voit ses séances du jour et ses appels oubliés, pas ceux des autres', async () => {
    const { body } = await nav.anne.envoyer('get', '/api/appel');
    expect(body).toMatchObject({ jour: jour(), toutes: false, relie: true, seances: [{ id: ids.jour, fait: false, eleves: 2 }] });
    expect(body.oublies.map((s: { id: string }) => s.id)).toEqual([ids.hier]);
    const paul = (await nav.paul.envoyer('get', '/api/appel')).body;
    expect(paul.oublies.map((s: { id: string }) => s.id)).toEqual([ids.remplacee]);
    expect((await nav.paul.envoyer('get', `/api/appel/seances/${ids.jour}`)).status).toBe(404);
    expect((await valider(ids.jour, [], nav.paul)).status).toBe(404);
  });

  it('appelle les seuls élèves présents dans le cours à cette date', async () => {
    expect((await liste(ids.jour)).map((e) => [e.nom, e.etat])).toEqual([['Alba', 'present'], ['Brun', 'present']]);
  });

  it('enregistre absents et retards, puis accepte une correction', async () => {
    const res = await valider(ids.jour, [{ inscriptionCoursId: ids.Alba, retard: null }, { inscriptionCoursId: ids.Brun, retard: 10 }]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ eleves: 2, absents: 1, retards: 1 });
    expect((await nav.anne.envoyer('get', '/api/appel')).body.seances[0]).toMatchObject({ fait: true, statut: 'realisee', absents: 1, retards: 1 });
    await valider(ids.jour, [{ inscriptionCoursId: ids.Alba, retard: null }]);
    expect((await liste(ids.jour)).map((e) => e.etat)).toEqual(['absent', 'present']);
  });

  it('« personne d’absent » est un appel fait', async () => {
    expect((await valider(ids.hier, [])).body).toEqual({ eleves: 2, absents: 0, retards: 0 });
    expect((await nav.anne.envoyer('get', '/api/appel')).body.oublies).toEqual([]);
  });

  it('refuse une séance annulée, à venir, un élève étranger au cours ou en double', async () => {
    expect((await valider(ids.annulee, [])).status).toBe(409);
    expect((await valider(ids.demain, [])).status).toBe(409);
    expect((await valider(ids.jour, [{ inscriptionCoursId: ids.Parti, retard: null }])).status).toBe(409);
    expect((await valider(ids.jour, [{ inscriptionCoursId: ids.Alba, retard: null }, { inscriptionCoursId: ids.Alba, retard: 5 }])).status).toBe(400);
    expect((await valider(ids.jour, [{ inscriptionCoursId: ids.Alba, retard: 0 }])).status).toBe(400);
  });

  it('le secrétariat justifie ; l’enseignant ne peut plus effacer cette absence', async () => {
    const motifId = await creer('socle.liste_valeur', { type_liste: 'motif_absence', code: 'MED', libelle: 'Médical' });
    const { body } = await nav.secretariat.envoyer('get', '/api/appel/absences?justifiee=false');
    expect(body).toMatchObject({ total: 1, absences: [{ eleve: 'Alba Élève', cours: 'Piano', retard: null }], motifs: [{ libelle: 'Médical' }] });
    const id = body.absences[0].id as string;
    expect((await nav.secretariat.envoyer('patch', `/api/appel/absences/${id}`, { justifiee: true, motifId, commentaire: ' ' })).status).toBe(204);
    expect((await nav.secretariat.envoyer('get', '/api/appel/absences?justifiee=false')).body.total).toBe(0);
    expect((await liste(ids.jour))[0]).toMatchObject({ etat: 'absent', verrouille: true });
    expect((await valider(ids.jour, [])).body.absents).toBe(1);
    expect((await valider(ids.jour, [], nav.secretariat)).body.absents).toBe(0);
  });

  it('le rôle enseignant n’ouvre ni les fiches, ni le suivi, ni la création de séances', async () => {
    for (const chemin of ['/api/appel/absences', '/api/appel/annees', '/api/fiches/personnes.eleve', '/api/utilisateurs', '/api/statistiques/options']) {
      expect((await nav.anne.envoyer('get', chemin)).status, chemin).toBe(403);
    }
    expect((await nav.anne.envoyer('post', '/api/appel/annee', { annee: ids.annee, depuis: jour() })).status).toBe(403);
    expect((await new Navigateur(app).envoyer('get', '/api/appel')).status).toBe(401);
  });

  it('crée les séances de l’année hors vacances et jours fermés, sans doublon', async () => {
    expect((await annee('annee')).status).toBe(409); // aucune période d'activité
    await creer('socle.periode_activite', { annee_scolaire_id: ids.annee, libelle: 'P1', date_debut: jour(1), date_fin: jour(24) });
    await creer('socle.jour_ferme', { annee_scolaire_id: ids.annee, date_fermeture: jour(10), libelle: 'Pont' });
    // Occurrences : j+3, j+10 (fermé), j+17, j+24. La salle est prise à j+17.
    await creer('pedagogie.seance', { type: 'reunion', libelle: 'Réunion', salle_id: ids.salle, debut: `${jour(17)}T12:00:00Z`, fin: `${jour(17)}T18:00:00Z` });
    const attendu = { creees: 2, remplacees: 0, conflits: [{ cours: 'Piano', n: 1 }], sansHoraire: ['Piano'] };
    expect((await annee('annee/apercu')).body).toMatchObject(attendu);
    expect((await annee('annee')).body).toMatchObject(attendu); // l'aperçu n'avait rien créé
    expect((await annee('annee')).body.creees).toBe(0);
    const res = await nav.sa.envoyer('get', `/api/plannings/salles?semaine=${jour(3)}`);
    expect((res.body.occupations as { debut: string; fin: string }[]).some((o) => o.debut === '16:30' && o.fin === '18:00')).toBe(true);
  });

  it('un cours déplacé : signale ses séances à venir, et ne les refait que sur demande', async () => {
    await nav.sa.envoyer('patch', '/api/fiches/pedagogie.cours', { cle: { id: ids.cours }, valeurs: { heure_debut: '08:00', heure_fin: '09:00' } });
    // Les 2 séances créées, et celle posée à la main à j+30.
    expect((await annee('annee/apercu')).body).toMatchObject({ creees: 1, decalees: 3, remplacees: 0 });
    expect((await annee('annee', { remplacer: true })).body).toMatchObject({ remplacees: 3, creees: 3, decalees: 0, conflits: [] });
    expect((await liste(ids.jour)).length).toBe(2); // le passé n'est pas touché
  });

  it('donne le rôle au compte déjà existant, et refuse qui n’est pas enseignant', async () => {
    const encore = await nav.sa.envoyer('post', '/api/utilisateurs/enseignant', { personneId: ids.personneAnne, email: 'autre@appel.test' });
    expect(encore.body).toMatchObject({ email: `anne-${suffixe}@appel.test`, roles: ['enseignant'], invitation: null });
    const personneId = await creer('personnes.personne', { nom: 'Rien', prenom: 'Test' });
    expect((await nav.sa.envoyer('post', '/api/utilisateurs/enseignant', { personneId, email: `rien-${suffixe}@appel.test`, motDePasse: MDP })).status).toBe(400);
  });
});
