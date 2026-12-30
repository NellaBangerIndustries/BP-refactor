import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

describe('Dossiers des personnes (HTTP)', () => {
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
  const lire = (chemin: string, qui = sa) => qui.envoyer('get', `/api/dossiers/${chemin}`);
  /** Facturation et absences n'ont pas encore d'écran de saisie : insérées en SQL, dans l'établissement (RLS). */
  const inserer = async (table: string, valeurs: Record<string, unknown>) => {
    const v = { organisation_id: ids.org, ...valeurs };
    const cles = Object.keys(v);
    const { rows } = await owner.query(`insert into ${table} (${cles.join(', ')}) values (${cles.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, Object.values(v));
    return (rows[0] as { id: string }).id;
  };
  const entrer = async (nom: string) => {
    const res = await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    ids.org = res.body.id;
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: ids.org });
  };

  beforeAll(async () => {
    app = await creerApplication();
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-${suffixe}@dossier.test`, MDP);
    sa = new Navigateur(app);
    await sa.connexion(`sa-${suffixe}@dossier.test`, MDP);

    await entrer('Dossier B');
    ids.eleveB = await creer('personnes.eleve', { personne_id: await creer('personnes.personne', { nom: 'Ailleurs', prenom: 'Test' }) });

    await entrer('Dossier A');
    const site = await creer('socle.site', { nom: 'Centre' });
    const salle = await creer('ressources.salle', { site_id: site, nom: 'Studio 1' });
    const annee = await creer('socle.annee_scolaire', { libelle: 'Actuelle', date_debut: '2020-09-01', date_fin: '2099-06-30', etat: 'en_cours' });
    const departement_id = await creer('pedagogie.departement', { code: 'CLA', libelle: 'Claviers' });
    const classe_id = await creer('pedagogie.classe', { departement_id, code: 'PNO', libelle: 'Piano' });
    const cycle_id = await creer('pedagogie.cycle', { code: 'C2', libelle: '2e cycle', ordre: '2' });
    ids.prof = await creer('personnes.enseignant', { personne_id: await creer('personnes.personne', { nom: 'Durand', prenom: 'Anne', ville: 'Lille' }) });
    const cours_id = await creer('pedagogie.cours', { annee_scolaire_id: annee, classe_id, site_id: site, salle_id: salle, enseignant_id: ids.prof, jour_semaine: '3', heure_debut: '16:30', heure_fin: '20:00' });

    ids.foyer = await creer('personnes.foyer', { libelle: 'Famille Martin', adresse_ligne1: '3 rue des Lilas', code_postal: '59000', ville: 'Lille' });
    const lea = await creer('personnes.personne', { nom: 'Martin', prenom: 'Léa' });
    const mere = await creer('personnes.personne', { nom: 'Martin', prenom: 'Julie', telephone_mobile: '0601020304' });
    await creer('personnes.membre_foyer', { foyer_id: ids.foyer, personne_id: mere, role: 'responsable_1', payeur: 'true' });
    await creer('personnes.membre_foyer', { foyer_id: ids.foyer, personne_id: lea, role: 'enfant' });
    ids.eleve = await creer('personnes.eleve', { personne_id: lea });
    const inscription_id = await creer('pedagogie.inscription', { eleve_id: ids.eleve, annee_scolaire_id: annee, foyer_id: ids.foyer });
    const inscription_cours_id = await creer('pedagogie.inscription_cours', { inscription_id, cours_id, cycle_id, heure_passage: '17:00', duree_minutes: '30', date_entree: '2020-09-01' });
    await creer('personnes.piece_requise', { libelle: 'Assurance', cible: 'personne' });
    const fournie = await creer('personnes.piece_requise', { libelle: 'Domicile', cible: 'foyer' });
    await creer('personnes.piece_fournie', { piece_requise_id: fournie, foyer_id: ids.foyer, statut: 'validee' });
    const seance = (debut: string, fin: string) => creer('pedagogie.seance', { cours_id, debut, fin, statut: 'realisee' });
    const [s1, s2] = [await seance('2025-01-08T15:30:00Z', '2025-01-08T19:00:00Z'), await seance('2025-01-15T15:30:00Z', '2025-01-15T19:00:00Z')];

    await owner.query('begin');
    await owner.query(`select set_config('app.organisation_id', $1, true)`, [ids.org]);
    const motif_id = await inserer('socle.liste_valeur', { type_liste: 'motif_absence', code: 'MEDICAL', libelle: 'Médical' });
    await inserer('suivi.absence', { inscription_cours_id, seance_id: s1, motif_id, justifiee: true });
    await inserer('suivi.absence', { inscription_cours_id, seance_id: s2, retard_minutes: 10 });
    const exercice = await inserer('finance.exercice_comptable', { libelle: 'Exercice', date_debut: '2020-01-01', date_fin: '2099-12-31' });
    const tarif = await inserer('finance.tarif', { annee_scolaire_id: annee, code: 'T', libelle: 'Cursus', cible: 'eleve', nature: 'cotisation', mode_calcul: 'fixe', montant_base: 300 });
    const attribue = await inserer('finance.tarif_attribue', { inscription_id, tarif_id: tarif });
    const facture = await inserer('finance.facture', { foyer_id: ids.foyer, exercice_comptable_id: exercice, annee_scolaire_id: annee });
    await inserer('finance.ligne_facture', { facture_id: facture, libelle: 'Cursus', prix_unitaire: 300.1, tarif_attribue_id: attribue, inscription_id });
    await inserer('finance.echeance', { facture_id: facture, rang: 1, date_echeance: '2021-01-01', montant: 100.1 });
    await inserer('finance.echeance', { facture_id: facture, rang: 2, date_echeance: '2099-01-01', montant: 200 });
    await owner.query('select finance.emettre_facture($1)', [facture]);
    const reglement = await inserer('finance.reglement', { foyer_id: ids.foyer, mode: 'virement', montant: 80, date_reglement: '2021-01-01' });
    await inserer('finance.affectation_reglement', { reglement_id: reglement, facture_id: facture, montant: 50 });
    await owner.query('commit');

    await sa.envoyer('post', '/api/utilisateurs', { email: `c-${suffixe}@dossier.test`, motDePasse: MDP, role: 'consultation' });
    consultation = new Navigateur(app);
    await consultation.connexion(`c-${suffixe}@dossier.test`, MDP);
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  it('élève : foyer, niveau, heure de passage, assiduité et pièces manquantes', async () => {
    const res = await lire(`eleves/${ids.eleve}`);
    expect(res.status).toBe(200);
    const d = res.body;
    expect(d.foyers[0]).toMatchObject({ adresse1: '3 rue des Lilas', membres: [{ nom: 'Julie Martin', mobile: '0601020304', payeur: true }] });
    expect(d.cours).toMatchObject([{ discipline: 'Piano', niveau: '2e cycle', jour: 3, debut: '17:00', fin: '17:30', salle: 'Studio 1', enseignant: 'Anne Durand' }]);
    expect(d.assiduite).toMatchObject({ seances: 2, absences: 1, injustifiees: 0, retards: 1 });
    expect(d.assiduite.liste.map((a: { motif: string | null }) => a.motif)).toEqual([null, 'Médical']);
    expect(d.pieces.map((p: { libelle: string }) => p.libelle)).toEqual(['Assurance']);
  });

  it('élève : tarif facturé et compte du foyer, au centime près', async () => {
    const { tarifs, foyerPayeur } = (await lire(`eleves/${ids.eleve}`)).body;
    expect(tarifs).toMatchObject([{ libelle: 'Cursus', facture: 30010, reduction: false }]);
    expect(foyerPayeur).toMatchObject({ facture: 30010, regle: 5000, reste: 25010, retard: 5010, avance: 3000, prochaine: { date: '2099-01-01', montant: 20000 } });
    expect((await lire(`foyers/${ids.foyer}`)).body.compte.reste).toBe(25010);
  });

  it('sans le droit de lire la facturation : ni argent, ni motif d’absence', async () => {
    const res = await lire(`eleves/${ids.eleve}`, consultation);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('tarifs');
    expect(res.body).not.toHaveProperty('foyerPayeur');
    expect(JSON.stringify(res.body)).not.toContain('Médical');
    expect((await lire(`foyers/${ids.foyer}`, consultation)).body).not.toHaveProperty('compte');
  });

  it('enseignant : cours de la semaine et nombre d’élèves', async () => {
    const res = await lire(`enseignants/${ids.prof}`);
    expect(res.body).toMatchObject({ eleves: 1, enseignant: { nom: 'Anne Durand', ville: 'Lille' }, cours: [{ debut: '16:30', fin: '20:00', eleves: 1 }] });
  });

  it('refuse un autre établissement, une fiche inconnue et un visiteur', async () => {
    expect((await lire(`eleves/${ids.eleveB}`)).status).toBe(404);
    expect((await lire(`personnel/${randomUUID()}`)).status).toBe(404);
    expect((await lire('eleves/x')).status).toBe(400);
    expect((await lire(`eleves/${ids.eleve}`, new Navigateur(app))).status).toBe(401);
  });
});
