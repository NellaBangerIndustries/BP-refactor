import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { type Echeance, CourrielsService } from '../src/mail/courriels.service.js';
import { EnvoiRappelsService } from '../src/materiel/envoi-rappels.service.js';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

interface Reponse { reglages: Record<string, string>; rappels: { type: string; id: string; objet: string; detail: string; jours: number }[] }

describe('Rappels du matériel (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  const suffixe = randomUUID().slice(0, 8);
  const MDP = 'rappels-du-lundi-2026';
  const ids: Record<string, string> = {};
  const partis: { a: string; quoi: string[] }[] = [];
  let panne = false;
  const noter = async (a: string, quoi: string[]) => {
    if (panne) throw new Error(`refus de ${a}`);
    partis.push({ a, quoi });
  };
  const courriels = {
    reel: true,
    rappelsMateriel: (a: string, _etablissement: string, e: Echeance[]) => noter(a, e.map((x) => x.detail ?? '')),
    finDePret: (a: string, e: Echeance) => noter(a, [e.type]),
  };

  const creer = async (entite: string, valeurs: object) => {
    const res = await sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const lire = async () => (await sa.envoyer('get', '/api/materiel/rappels')).body as Reponse;
  const regler = (reglages: object) => sa.envoyer('post', '/api/materiel/rappels/reglages', reglages);
  const UN_MOIS = { entretien: '1_mois', intervention: '1_mois', pret: '1_mois', location: '1_mois', email_secretariat: 'oui', email_emprunteur: 'oui' };
  const entrer = async (nom: string) => {
    const res = await sa.envoyer('post', '/api/organisations', { nom: `${nom} ${suffixe}`, statut: 'prive', typeStructure: 'association', profil: 'artistique' });
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: res.body.id });
    return res.body.id as string;
  };

  beforeAll(async () => {
    app = await creerApplication((b) => b.overrideProvider(CourrielsService).useValue(courriels));
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, `sa-${suffixe}@rappels.test`, MDP);
    sa = new Navigateur(app);
    await sa.connexion(`sa-${suffixe}@rappels.test`, MDP);
    ids.org = await entrer('Rappels A');

    // Dates de la base : le même « aujourd'hui » que l'application.
    const { rows: [d] } = await owner.query<Record<string, string>>(`
      select (current_date - 60)::text as debut, (current_date - 3)::text as retard, (current_date + 10)::text as proche,
             (current_date + interval '1 month')::date::text as limite, ((current_date + interval '1 month')::date + 1)::text as loin`);
    const emprunteur_id = await creer('personnes.personne', { nom: 'Petit', prenom: 'Jules' });
    const materiel = (libelle: string, plus: object = {}) => creer('ressources.materiel', { libelle, ...plus });
    const piano = await materiel('Piano', { numero_inventaire: 'P-1' });
    const entretien = (libelle: string, date_prevue: string, plus: object = {}) => creer('ressources.maintenance', { materiel_id: piano, libelle, date_prevue, ...plus });
    ids.retard = await entretien('Accord', d.retard);
    ids.limite = await entretien('Réglage', d.limite);
    await entretien('Trop loin', d.loin);
    await entretien('Déjà fait', d.proche, { realisee: 'true' });
    ids.jete = await materiel('Vieux pupitre');
    await creer('ressources.maintenance', { materiel_id: ids.jete, libelle: 'Vis', date_prevue: d.proche });
    await sa.envoyer('delete', '/api/fiches/ressources.materiel', { cle: { id: ids.jete } });
    ids.intervention = await creer('ressources.prestation', { materiel_id: piano, description: 'Changer une corde', date_intervention: d.proche });
    ids.oubliee = await creer('ressources.prestation', { materiel_id: piano, description: 'Oubliée', date_intervention: d.retard });
    await creer('ressources.prestation', { materiel_id: piano, description: 'Faite', date_intervention: d.proche, date_realisation: d.retard });
    const sortir = async (type: string, plus: object = {}) => creer('ressources.pret', {
      materiel_id: await materiel(`Violon ${randomUUID()}`, { empruntable: 'true', louable: 'true' }), emprunteur_id, type, date_debut: d.debut, date_fin_prevue: d.proche, ...plus });
    ids.pret = await sortir('pret');
    ids.location = await sortir('location');
    await sortir('pret', { date_retour: d.retard });
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  it('un mois avant par défaut : échéances proches et retards, sans ce qui est fait, rendu ou supprimé', async () => {
    const { reglages, rappels } = await lire();
    expect(reglages).toEqual(UN_MOIS);
    expect(rappels.map((r) => r.id).sort()).toEqual([ids.retard, ids.limite, ids.intervention, ids.oubliee, ids.pret, ids.location].sort());
    expect(rappels.find((r) => r.id === ids.oubliee)).toMatchObject({ type: 'intervention', jours: -3 });
    expect(rappels.find((r) => r.id === ids.retard)).toMatchObject({ type: 'entretien', objet: 'Piano (n° P-1)', detail: 'Accord', jours: -3 });
    expect(rappels.at(-1)?.id).toBe(ids.limite);
    expect(rappels.find((r) => r.id === ids.pret)).toMatchObject({ type: 'pret', detail: 'Jules Petit', jours: 10 });
    expect((await sa.envoyer('get', '/api/tableau-de-bord')).body.chiffres.rappels).toBe(6);
  });

  it('chaque type a son délai, et les autres paramètres de l’établissement restent', async () => {
    await owner.query('begin');
    await owner.query(`select set_config('app.organisation_id', $1, true)`, [ids.org]);
    await owner.query(`update socle.organisation set parametres = parametres || '{"autre": 1}' where id = $1`, [ids.org]);
    await owner.query('commit');

    expect((await regler({ ...UN_MOIS, entretien: '1_semaine', intervention: '2_mois', pret: 'jamais', location: '2_semaines' })).status).toBe(200);
    const { reglages, rappels } = await lire();
    expect(reglages.pret).toBe('jamais');
    expect(rappels.map((r) => r.id).sort()).toEqual([ids.retard, ids.intervention, ids.oubliee, ids.location].sort());

    await owner.query('begin');
    await owner.query(`select set_config('app.organisation_id', $1, true)`, [ids.org]);
    const { rows } = await owner.query('select parametres from socle.organisation where id = $1', [ids.org]);
    await owner.query('commit');
    expect(rows[0].parametres.autre).toBe(1);
  });

  it('refuse un délai inconnu ou incomplet', async () => {
    expect((await regler({ ...UN_MOIS, pret: '1 day' })).status).toBe(400);
    expect((await regler({ entretien: '1_mois' })).status).toBe(400);
  });

  it('un entretien périodique réalisé crée le suivant, une seule fois', async () => {
    const materiel_id = await creer('ressources.materiel', { libelle: 'Clavecin' });
    const { rows: [d] } = await owner.query<Record<string, string>>(`
      select (current_date - 3)::text as retard, (current_date + 10)::text as proche, (current_date + interval '6 months')::date::text as apres_retard,
             (current_date + 10 + interval '6 months')::date::text as apres_avance`);
    const realiser = (id: string, realisee: string) => sa.envoyer('patch', '/api/fiches/ressources.maintenance', { cle: { id }, valeurs: { realisee } });
    const prevus = async (libelle: string) => ((await sa.envoyer('get', `/api/fiches/ressources.maintenance?filtre=materiel_id&valeur=${materiel_id}&limite=200`)).body.lignes as Record<string, string>[])
      .filter((l) => l.libelle === libelle && l.realisee === 'false').map((l) => [l.date_prevue, l.periodicite_mois]);
    for (const [libelle, date_prevue, suivant] of [['En retard', d.retard, d.apres_retard], ['En avance', d.proche, d.apres_avance]]) {
      const id = await creer('ressources.maintenance', { materiel_id, libelle, date_prevue, periodicite_mois: '6' });
      for (const etat of ['true', 'false', 'true']) expect((await realiser(id, etat)).status).toBe(200);
      expect(await prevus(libelle)).toEqual([[suivant, '6']]);
    }
    const unique = await creer('ressources.maintenance', { materiel_id, libelle: 'Une fois', date_prevue: d.proche });
    await realiser(unique, 'true');
    expect(await prevus('Une fois')).toEqual([]);
  });

  it('écrit une seule fois au secrétariat et aux emprunteurs, et retente après une panne', async () => {
    const org = await entrer('Rappels C');
    const envoi = app.get(EnvoiRappelsService);
    const { rows: [d] } = await owner.query<Record<string, string>>(`
      select (current_date - 60)::text as debut, (current_date - 3)::text as retard, (current_date + 10)::text as proche, (current_date + 12)::text as change,
             (current_date - interval '10 years')::date::text as enfant`);
    const secr = `secr-c-${suffixe}@rappels.test`;
    for (const [email, role] of [[secr, 'secretariat'], [`dir-c-${suffixe}@rappels.test`, 'administration']]) {
      expect((await sa.envoyer('post', '/api/utilisateurs', { email, motDePasse: MDP, role })).status).toBe(201);
    }
    const personne = (prenom: string, plus: object = {}) => creer('personnes.personne', { nom: 'Roux', prenom, email: `${prenom.toLowerCase()}@famille.test`, ...plus });
    const [mere, enfant, prof] = [await personne('Mere'), await personne('Enfant', { date_naissance: d.enfant }), await personne('Prof')];
    const foyer_id = await creer('personnes.foyer', { libelle: 'Famille Roux' });
    await creer('personnes.membre_foyer', { foyer_id, personne_id: mere, role: 'responsable_1' });
    await creer('personnes.membre_foyer', { foyer_id, personne_id: enfant, role: 'enfant' });
    const sortir = async (emprunteur_id: string, type: string, date_fin_prevue: string) => creer('ressources.pret', {
      materiel_id: await creer('ressources.materiel', { libelle: `Objet ${randomUUID()}`, empruntable: 'true', louable: 'true' }), emprunteur_id, type, date_debut: d.debut, date_fin_prevue });
    await sortir(enfant, 'location', d.proche);
    const pretProf = await sortir(prof, 'pret', d.proche);
    await sortir(prof, 'pret', d.retard); // déjà en retard : pour le secrétariat seulement
    const materiel_id = await creer('ressources.materiel', { libelle: 'Orgue' });
    await creer('ressources.maintenance', { materiel_id, libelle: 'Soufflet', date_prevue: d.proche });

    panne = true;
    expect(await envoi.envoyer(org)).toEqual({ secretariat: 0, emprunteur: 0 });
    panne = false;
    expect(await envoi.envoyer(org)).toEqual({ secretariat: 1, emprunteur: 2 });
    expect(partis.map((p) => p.a).sort()).toEqual([secr, 'mere@famille.test', 'prof@famille.test'].sort());
    expect(partis.find((p) => p.a === secr)?.quoi).toHaveLength(4);
    expect(partis.find((p) => p.a === 'mere@famille.test')?.quoi).toEqual(['location']);
    expect(await envoi.envoyer(org)).toEqual({ secretariat: 0, emprunteur: 0 });

    // Prolongé : nouvelle échéance, donc nouveau rappel. E-mail à l'emprunteur coupé : seul le secrétariat le reçoit.
    await sa.envoyer('patch', '/api/fiches/ressources.pret', { cle: { id: pretProf }, valeurs: { date_fin_prevue: d.change } });
    expect((await regler({ ...UN_MOIS, email_emprunteur: 'non' })).status).toBe(200);
    expect(await envoi.envoyer(org)).toEqual({ secretariat: 1, emprunteur: 0 });
  });

  it('un autre établissement garde ses réglages et ne voit rien', async () => {
    await entrer('Rappels B');
    expect(await lire()).toEqual({ reglages: UN_MOIS, rappels: [] });
  });

  it('réservé à qui gère le matériel', async () => {
    const compte = async (role: string) => {
      const email = `${role}-${suffixe}@rappels.test`;
      expect((await sa.envoyer('post', '/api/utilisateurs', { email, motDePasse: MDP, role })).status).toBe(201);
      const nav = new Navigateur(app);
      expect((await nav.connexion(email, MDP)).status).toBe(200);
      return nav;
    };
    const consultation = await compte('consultation');
    expect((await consultation.envoyer('get', '/api/materiel/rappels')).status).toBe(403);
    expect((await consultation.envoyer('post', '/api/materiel/rappels/reglages', UN_MOIS)).status).toBe(403);
    expect((await consultation.envoyer('get', '/api/tableau-de-bord')).body.chiffres.rappels).toBeNull();
    const secretariat = await compte('secretariat');
    expect((await secretariat.envoyer('post', '/api/materiel/rappels/reglages', { ...UN_MOIS, pret: '3_mois' })).status).toBe(200);
    expect((await secretariat.envoyer('get', '/api/materiel/rappels')).body.reglages.pret).toBe('3_mois');
  });
});
