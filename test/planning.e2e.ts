import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

interface Bloc { salle_id: string; jour: number; debut: string; fin: string; discipline: string | null; enseignant: string | null; type: string; libelle: string | null }

describe('Planning des salles (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  const ids: Record<string, string> = {};
  const suffixe = randomUUID().slice(0, 8);
  const MDP = 'accueil-du-lundi-2026';

  const creer = async (entite: string, valeurs: object) => {
    const res = await sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const lire = (requete = '', qui = sa) => qui.envoyer('get', `/api/plannings/salles${requete}`);
  const entrer = async (nom: string) => {
    const res = await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: res.body.id });
    ids.site = await creer('socle.site', { nom: 'Centre' });
    ids.salle = await creer('ressources.salle', { site_id: ids.site, nom: 'Studio 1' });
    ids.annee = await creer('socle.annee_scolaire', { libelle: 'Actuelle', date_debut: '2026-09-01', date_fin: '2099-06-30', etat: 'en_cours' });
  };

  beforeAll(async () => {
    app = await creerApplication();
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-${suffixe}@planning.test`, MDP);
    sa = new Navigateur(app);
    await sa.connexion(`sa-${suffixe}@planning.test`, MDP);

    await entrer('Planning B');
    ids.salleB = ids.salle;
    ids.anneeB = ids.annee;

    await entrer('Planning A');
    const departement_id = await creer('pedagogie.departement', { code: 'CLA', libelle: 'Claviers' });
    const classe_id = await creer('pedagogie.classe', { departement_id, code: 'PNO', libelle: 'Piano' });
    const enseignant_id = await creer('personnes.enseignant', { personne_id: await creer('personnes.personne', { nom: 'Durand', prenom: 'Anne' }) });
    const base = { annee_scolaire_id: ids.annee, classe_id, site_id: ids.site, enseignant_id };
    const mercredi = { ...base, jour_semaine: '3', heure_debut: '16:30', heure_fin: '20:00' };
    const cours_id = await creer('pedagogie.cours', { ...mercredi, salle_id: ids.salle });
    await creer('pedagogie.cours', mercredi); // sans salle
    await creer('pedagogie.cours', { ...base, salle_id: ids.salle }); // sans horaire
    await creer('pedagogie.cours', { ...mercredi, salle_id: ids.salle, date_debut: '2026-09-01', date_fin: '2026-09-30' }); // terminé

    // Semaine du lundi 11 janvier 2027 (Paris = UTC+1).
    const seance = (debut: string, fin: string, plus: object) => creer('pedagogie.seance', { debut, fin, ...plus });
    await seance('2027-01-13T15:30:00Z', '2027-01-13T19:00:00Z', { cours_id }); // salle et professeur du cours
    await seance('2027-01-17T22:00:00Z', '2027-01-18T00:30:00Z', { type: 'evenement', libelle: 'Concert', salle_id: ids.salle });
    await seance('2027-01-14T15:30:00Z', '2027-01-14T19:00:00Z', { cours_id, statut: 'annulee', motif_annulation: 'Absence' });
    await seance('2027-01-20T15:30:00Z', '2027-01-20T19:00:00Z', { cours_id }); // semaine suivante
    await creer('socle.jour_ferme', { annee_scolaire_id: ids.annee, date_fermeture: '2027-01-15', libelle: 'Pont' });
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  it('semaine type : plage, discipline et professeur de chaque salle, sans les cours terminés', async () => {
    const res = await lire();
    expect(res.status).toBe(200);
    expect(res.body.annee.id).toBe(ids.annee);
    expect(res.body.sansSalle).toBe(1);
    expect(res.body.occupations).toHaveLength(1);
    expect(res.body.occupations[0]).toMatchObject({ salle_id: ids.salle, jour: 3, debut: '16:30', fin: '20:00', discipline: 'Piano', enseignant: 'Anne Durand', departement: 'Claviers' });
  });

  it('semaine précise : séances réelles à l’heure locale, sans les annulées', async () => {
    const res = await lire('?semaine=2027-01-14');
    expect(res.status).toBe(200);
    expect(res.body.lundi).toBe('2027-01-11');
    expect((res.body.occupations as Bloc[]).map((o) => [o.jour, o.debut, o.fin, o.discipline ?? o.libelle, o.enseignant, o.salle_id])).toEqual([
      [3, '16:30', '20:00', 'Piano', 'Anne Durand', ids.salle],
      [7, '23:00', '24:00', 'Concert', null, ids.salle],
    ]);
    expect(res.body.fermetures).toEqual([{ jour: 5, libelle: 'Pont', site_id: null }]);
  });

  it('ne montre rien d’un autre établissement', async () => {
    expect((await lire()).body.salles.map((s: { id: string }) => s.id)).toEqual([ids.salle]);
    expect((await lire(`?annee=${ids.anneeB}`)).status).toBe(404);
  });

  it('refuse les demandes invalides et les visiteurs non connectés', async () => {
    expect((await lire('?semaine=2027-02-31')).status).toBe(400);
    expect((await lire('?annee=x')).status).toBe(400);
    expect((await lire('', new Navigateur(app))).status).toBe(401);
  });
});
