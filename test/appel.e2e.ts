import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { type AbsenceSignalee, CourrielsService } from '../src/mail/courriels.service.js';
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
  /** Faux serveur d'e-mails : note les messages, et refuse les adresses « panne ». */
  const envoyes: { a: string; prenom: string; absences: AbsenceSignalee[] }[] = [];
  const courriels = {
    reel: true,
    absences: (a: string, m: { prenom: string; absences: AbsenceSignalee[] }) => {
      if (a.startsWith('panne')) return Promise.reject(new Error('serveur injoignable'));
      envoyes.push({ a, prenom: m.prenom, absences: m.absences });
      return Promise.resolve();
    },
  };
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
    app = await creerApplication((b) => b.overrideProvider(CourrielsService).useValue(courriels));
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-${suffixe}@appel.test`, MDP);
    await connecter('sa');
    const org = await nav.sa.envoyer('post', '/api/organisations', { nom: `Appel ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' });
    ids.org = org.body.id;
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
    const { body } = await nav.secretariat.envoyer('get', '/api/appel/absences?etat=a_valider');
    expect(body).toMatchObject({ total: 1, absences: [{ eleve: 'Alba Élève', cours: 'Piano', retard: null }], motifs: [{ libelle: 'Médical' }] });
    const id = body.absences[0].id as string;
    expect((await nav.secretariat.envoyer('patch', `/api/appel/absences/${id}`, { justifiee: true, motifId, commentaire: ' ' })).status).toBe(204);
    expect((await nav.secretariat.envoyer('get', '/api/appel/absences?etat=a_valider')).body.total).toBe(0);
    expect((await nav.secretariat.envoyer('get', '/api/appel/absences?etat=justifiees')).body.total).toBe(1);
    expect(envoyes).toEqual([]); // justifier ne prévient personne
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

  describe('validation par le secrétariat', () => {
    const an = new Date().getFullYear();
    const eleves: Record<string, { ic: string; nav: Navigateur }> = {};
    const aValider = async () => (await nav.secretariat.envoyer('get', '/api/appel/absences?etat=a_valider')).body.absences as { id: string; eleve: string; retard: number | null; destinataires: number }[];
    const absencesDe = async (nom: string) => (await eleves[nom].nav.envoyer('get', '/api/espace')).body.absences as unknown[];
    const post = (corps: object, qui = nav.secretariat) => qui.envoyer('post', '/api/appel/absences/valider', corps);
    let seances: string[];

    beforeAll(async () => {
      const cours = await creer('pedagogie.cours', { annee_scolaire_id: ids.annee, classe_id: ids.classe, site_id: ids.site, enseignant_id: ids.anne, libelle: 'Orchestre' });
      seances = [];
      for (const h of ['06', '08']) seances.push(await creer('pedagogie.seance', { cours_id: cours, enseignant_id: ids.anne, debut: `${jour()}T${h}:00:00Z`, fin: `${jour()}T${h}:45:00Z` }));
      const personne = (nom: string, email: string | null, plus: object = {}) => creer('personnes.personne', { nom, prenom: nom, ...(email ? { email } : {}), ...plus });
      const eleve = async (nom: string, age: number, parents: [string, string][]) => {
        const personne_id = await personne(nom, `${nom}-${suffixe}@eleve.test`, { date_naissance: `${an - age}-01-01` });
        // Un foyer par parent : parents séparés.
        for (const [parent, email] of parents) {
          const foyer_id = await creer('personnes.foyer', { libelle: parent });
          await creer('personnes.membre_foyer', { foyer_id, personne_id, role: 'enfant' });
          await creer('personnes.membre_foyer', { foyer_id, personne_id: await personne(parent, email || null), role: 'responsable_1' });
        }
        const inscription_id = await creer('pedagogie.inscription', { eleve_id: await creer('personnes.eleve', { personne_id }), annee_scolaire_id: ids.annee });
        const ic = await creer('pedagogie.inscription_cours', { inscription_id, cours_id: cours, date_entree: jour(-60) });
        const email = `${nom}-${suffixe}@compte.test`;
        await nav.sa.envoyer('post', '/api/utilisateurs/eleve', { personneId: personne_id, email, motDePasse: MDP });
        eleves[nom] = { ic, nav: new Navigateur(app) };
        await eleves[nom].nav.connexion(email, MDP);
      };
      await eleve('Mina', 10, [['Mere', 'mere@parent.test'], ['Pere', 'pere@parent.test']]);
      await eleve('Majeur', 30, [['Papa', 'papa@parent.test']]);
      await eleve('Sans', 10, [['Tante', '']]);
      await eleve('Panne', 10, [['Oncle', 'panne@parent.test']]);
      const absent = (nom: string, retard: number | null = null) => ({ inscriptionCoursId: eleves[nom].ic, retard });
      expect((await valider(seances[0], [absent('Mina'), absent('Majeur'), absent('Sans'), absent('Panne')])).status).toBe(200);
      expect((await valider(seances[1], [absent('Mina'), absent('Majeur', 5)])).status).toBe(200);
    });

    it('l’élève ne voit l’absence que le lendemain, sauf si elle est validée avant', async () => {
      expect(await absencesDe('Mina')).toEqual([]);
      const vieillir = async (jours: number) => {
        await owner.query('begin');
        await owner.query(`select set_config('app.organisation_id', $1, true)`, [ids.org]);
        await owner.query('update suivi.absence set created_at = created_at - make_interval(days => $1) where inscription_cours_id = $2', [jours, eleves.Mina.ic]);
        await owner.query('commit');
      };
      await vieillir(1);
      expect(await absencesDe('Mina')).toHaveLength(2);
      await vieillir(-1);
      expect(await absencesDe('Mina')).toEqual([]);
      expect((await aValider()).map((a) => [a.eleve, a.destinataires]).sort((x, y) => String(x).localeCompare(String(y)))).toEqual([['Majeur Majeur', 1], ['Majeur Majeur', 1], ['Mina Mina', 2], ['Mina Mina', 2], ['Panne Panne', 1], ['Sans Sans', 0]]);
    });

    it('valider prévient les familles une seule fois, sans mélanger les destinataires', async () => {
      const tout = (await aValider()).map((a) => a.id);
      expect((await post({ ids: tout }, nav.anne)).status).toBe(403);
      // Deux personnes valident en même temps : les familles ne reçoivent qu'un message.
      const reponses = await Promise.all([post({ ids: tout }), post({ ids: tout })]);
      expect(reponses.map((r) => r.body.validees as number).sort((x, y) => String(x).localeCompare(String(y)))).toEqual([0, 6]);
      expect(reponses.find((r) => r.body.validees === 6)!.body).toMatchObject({ prevenus: 2, echecs: ['Panne Panne'], partiels: [], sansAdresse: ['Sans Sans'], reel: true });
      expect(envoyes.map((e) => [e.a, e.prenom, e.absences.length]).sort((x, y) => String(x).localeCompare(String(y)))).toEqual([
        [`Majeur-${suffixe}@eleve.test`, 'Majeur', 1], // majeur : lui seul ; son retard n'est pas signalé
        ['mere@parent.test', 'Mina', 2], ['pere@parent.test', 'Mina', 2],
      ]);
      expect(await absencesDe('Mina')).toHaveLength(2);
    });

    it('l’enseignant ne peut plus effacer une absence validée', async () => {
      await valider(seances[0], []);
      expect((await liste(seances[0])).filter((e) => e.etat === 'absent')).toHaveLength(4);
    });

    it('renvoie seulement ce qui n’est pas parti', async () => {
      const { absences } = (await nav.secretariat.envoyer('get', '/api/appel/absences?etat=non_justifiees')).body as { absences: { id: string; prevenue_le: string | null }[] };
      expect(absences.filter((a) => a.prevenue_le === jour())).toHaveLength(3);
      envoyes.length = 0;
      expect((await post({ ids: absences.map((a) => a.id), renvoyer: true })).body).toMatchObject({ validees: 0, prevenus: 0, echecs: ['Panne Panne'], sansAdresse: ['Sans Sans'] });
      expect(envoyes).toEqual([]);
    });
  });
});
