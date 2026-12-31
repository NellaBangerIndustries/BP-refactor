import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

type Ligne = Record<string, string | null>;

describe('Matériel, salles, médiathèque (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  const email = `sa-ressources-${randomUUID()}@test.fr`;
  const mdp = 'mot-de-passe-ressources';
  let personne: string;
  let salle: string;

  const envoyer = (entite: string, valeurs: object) => sa.envoyer('post', `/api/fiches/${entite}`, { valeurs });
  const creer = async (entite: string, valeurs: object) => {
    const res = await envoyer(entite, valeurs);
    if (res.status !== 201) throw new Error(`${entite} : ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { cle: { id: string } }).cle.id;
  };
  const lire = async (entite: string, query = '') =>
    (await sa.envoyer('get', `/api/fiches/${entite}${query}`)).body as { lignes: Ligne[]; total: number };

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await owner.connect();
    await creerSuperAdmin(owner, email, mdp);
    app = await creerApplication();
    sa = new Navigateur(app);
    await sa.connexion(email, mdp);
    const org = (await sa.envoyer('post', '/api/organisations', { nom: 'Ressources', statut: 'public', typeStructure: 'commune', profil: 'artistique' })).body.id;
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: org });
    personne = await creer('personnes.personne', { nom: 'Petit', prenom: 'Jules' });
    const site = await creer('socle.site', { nom: 'Conservatoire' });
    salle = await creer('ressources.salle', { site_id: site, nom: 'Salle 12', louable: 'false' });
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('ne propose et n’accepte comme catégorie que la liste « categorie_materiel »', async () => {
    const cordes = await creer('socle.liste_valeur', { type_liste: 'categorie_materiel', code: 'cordes', libelle: 'Cordes' });
    const ecole = await creer('socle.liste_valeur', { type_liste: 'etablissement_scolaire', code: 'college', libelle: 'Collège Jean Moulin' });

    const options = (await sa.envoyer('get', '/api/fiches/ressources.materiel/options/categorie_id')).body.options as { id: string }[];
    expect(options.map((o) => o.id)).toEqual([cordes]);

    const refus = await envoyer('ressources.materiel', { libelle: 'Violon', categorie_id: ecole });
    expect(refus.status).toBe(400);
    expect(refus.body.message).toBe('Valeur non autorisée pour « categorie_id ».');
    const violon = await creer('ressources.materiel', { libelle: 'Violon 1/2', categorie_id: cordes, numero_inventaire: 'INV-1', empruntable: 'true' });
    expect((await lire('ressources.materiel', `?filtre=id&valeur=${violon}`)).lignes[0]).toMatchObject({
      __libelle: 'Violon 1/2 (n° INV-1)',
      categorie_id__libelle: 'Cordes [categorie_materiel]',
    });
    const doublon = await envoyer('ressources.materiel', { libelle: 'Autre', numero_inventaire: 'INV-1' });
    expect(doublon.status).toBe(409);
    expect(doublon.body.message).toBe('Ce numéro d’inventaire est déjà utilisé par un autre matériel.');
  });

  it('range le matériel d’une salle dans l’inventaire, avec une quantité', async () => {
    const chaises = await creer('ressources.materiel', { libelle: 'Chaise', salle_id: salle, quantite: '20' });
    expect((await lire('ressources.materiel', '?recherche=Chaise')).lignes).toMatchObject([{ id: chaises, quantite: '20', salle_id__libelle: 'Salle 12 — Conservatoire' }]);
    const pretable = await envoyer('ressources.materiel', { libelle: 'Flûtes', quantite: '3', empruntable: 'true' });
    expect(pretable.status).toBe(400);
    expect(pretable.body.message).toMatch(/suivi à l’unité/);
    expect((await envoyer('ressources.materiel', { libelle: 'Rien', quantite: '0' })).body.message).toBe('La quantité doit être d’au moins 1.');
    // L'ancienne saisie, hors inventaire, n'existe plus.
    expect((await envoyer('ressources.equipement', { salle_id: salle, libelle: 'Chaise' })).status).toBe(404);
  });

  it('garde surface, capacité et sécurité d’une salle, sans confondre « non renseigné » et « non »', async () => {
    const modifier = (valeurs: object) => sa.envoyer('patch', '/api/fiches/ressources.salle', { cle: { id: salle }, valeurs });
    const ligne = async () => (await lire('ressources.salle', `?filtre=id&valeur=${salle}`)).lignes[0];
    expect(await ligne()).toMatchObject({ accessible_pmr: null, espace_attente_securise: null, nombre_sorties: null });
    const valeurs = {
      capacite: '45', surface_m2: '62.50', nombre_sorties: '2', accessible_pmr: 'true', espace_attente_securise: 'false',
      nombre_extincteurs: '0', date_controle_securite: '2026-09-01', consignes_securite: 'Rassemblement dans la cour.',
    };
    expect((await modifier(valeurs)).status).toBe(200);
    expect(await ligne()).toMatchObject(valeurs);
    for (const [champ, valeur, texte] of [
      ['capacite', '0', 'La capacité d’accueil doit être d’au moins une personne.'],
      ['surface_m2', '0', 'La surface doit être supérieure à zéro.'],
      ['nombre_sorties', '0', 'Le nombre de sorties doit être d’au moins une.'],
      ['nombre_extincteurs', '-1', 'Le nombre d’extincteurs ne peut pas être négatif.'],
    ]) {
      const refus = await modifier({ [champ]: valeur });
      expect(refus.status).toBe(400);
      expect(refus.body.message).toBe(texte);
    }
  });

  it('prête un matériel en vérifiant son état, refuse les doublons de période et enregistre le retour', async () => {
    const alto = await creer('ressources.materiel', { libelle: 'Alto', empruntable: 'true' });
    const casse = await creer('ressources.materiel', { libelle: 'Contrebasse', empruntable: 'true', etat: 'hors_service' });
    const pret = await creer('ressources.pret', { materiel_id: alto, emprunteur_id: personne, date_debut: '2026-09-01', date_fin_prevue: '2027-06-30' });

    const horsService = await envoyer('ressources.pret', { materiel_id: casse, emprunteur_id: personne, date_debut: '2026-09-01', date_fin_prevue: '2026-10-01' });
    expect(horsService.status).toBe(400);
    expect(horsService.body.message).toBe('Le matériel « Contrebasse » est hors service : il ne peut pas sortir.');

    const chevauchement = await envoyer('ressources.pret', { materiel_id: alto, emprunteur_id: personne, date_debut: '2027-01-01', date_fin_prevue: '2027-02-01' });
    expect(chevauchement.status).toBe(409);
    expect(chevauchement.body.message).toBe('Chevauchement : ce matériel est déjà prêté ou loué sur cette période.');

    const lesDeux = await envoyer('ressources.pret', { materiel_id: alto, salle_id: salle, emprunteur_id: personne, date_debut: '2028-01-01', date_fin_prevue: '2028-01-02' });
    expect(lesDeux.status).toBe(400);
    expect(lesDeux.body.message).toMatch(/soit sur un matériel, soit sur une salle/);

    const location = await envoyer('ressources.pret', { salle_id: salle, type: 'location', emprunteur_id: personne, date_debut: '2026-11-01', date_fin_prevue: '2026-11-01' });
    expect(location.status).toBe(400);
    expect(location.body.message).toBe("La salle « Salle 12 » n'est pas louable.");

    // Le prêt apparaît sur la fiche de la personne, puis son retour s'enregistre.
    const prets = await lire('ressources.pret', `?filtre=emprunteur_id&valeur=${personne}`);
    expect(prets.lignes).toHaveLength(1);
    expect(prets.lignes[0]).toMatchObject({ __libelle: 'Alto — Petit Jules', materiel_id__libelle: 'Alto', date_retour: null });
    expect((await sa.envoyer('patch', '/api/fiches/ressources.pret', { cle: { id: pret }, valeurs: { date_retour: '2026-12-20' } })).status).toBe(200);
    expect((await lire('ressources.pret', `?filtre=id&valeur=${pret}`)).lignes[0].date_retour).toBe('2026-12-20');
  });

  it('gère catalogue, exemplaires et emprunts de la médiathèque', async () => {
    const bach = await creer('ressources.artiste', { nom: 'Bach', prenom: 'Johann Sebastian', dates: '1685-1750' });
    const notice = await creer('ressources.notice_media', { type: 'partition', titre: 'Suites pour violoncelle', cote: 'VC-BAC' });
    expect((await envoyer('ressources.notice_artiste', { notice_media_id: notice, artiste_id: bach })).status).toBe(201);
    const doublonAuteur = await envoyer('ressources.notice_artiste', { notice_media_id: notice, artiste_id: bach });
    expect(doublonAuteur.body.message).toBe('Cet artiste est déjà associé à cette notice avec ce rôle.');

    const exemplaire = await creer('ressources.exemplaire', { notice_media_id: notice, code_barres: 'MED-0001' });
    const perdu = await creer('ressources.exemplaire', { notice_media_id: notice, etat: 'perdu' });
    expect((await lire('ressources.exemplaire', `?filtre=id&valeur=${exemplaire}`)).lignes[0].__libelle).toBe('Suites pour violoncelle [MED-0001]');

    const emprunt = await creer('ressources.emprunt_media', { exemplaire_id: exemplaire, emprunteur_id: personne, date_retour_prevue: '2099-01-01' });
    const deja = await envoyer('ressources.emprunt_media', { exemplaire_id: exemplaire, emprunteur_id: personne, date_retour_prevue: '2099-01-01' });
    expect(deja.status).toBe(409);
    expect(deja.body.message).toBe('Cet exemplaire est déjà emprunté : enregistrez d’abord son retour.');
    const refusPerdu = await envoyer('ressources.emprunt_media', { exemplaire_id: perdu, emprunteur_id: personne, date_retour_prevue: '2099-01-01' });
    expect(refusPerdu.status).toBe(400);
    expect(refusPerdu.body.message).toMatch(/est perdu : il ne peut pas être emprunté/);

    // Retour, puis l'exemplaire peut repartir.
    const aujourdhui = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
    expect((await sa.envoyer('patch', '/api/fiches/ressources.emprunt_media', { cle: { id: emprunt }, valeurs: { date_retour: aujourdhui } })).status).toBe(200);
    expect((await envoyer('ressources.emprunt_media', { exemplaire_id: exemplaire, emprunteur_id: personne, date_retour_prevue: '2099-01-01' })).status).toBe(201);

    // Tracé au journal d'audit.
    const journal = (await sa.envoyer('get', '/api/audit')).body as { schema_table: string }[];
    expect(journal.some((e) => e.schema_table === 'ressources.emprunt_media')).toBe(true);
  });

  it('affiche la disponibilité d’après les emprunts et refuse les emprunts incohérents', async () => {
    const jour = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(Date.now() + n * 86_400_000));
    const fr = (d: string) => d.split('-').reverse().join('/');
    const modifier = (entite: string, id: string, valeurs: object) => sa.envoyer('patch', `/api/fiches/${entite}`, { cle: { id }, valeurs });
    const dispo = async (entite: string, id: string) => (await lire(entite, `?filtre=id&valeur=${id}`)).lignes[0].__apercu;
    const proposes = async () => ((await sa.envoyer('get', '/api/fiches/ressources.emprunt_media/options/exemplaire_id?recherche=Requiem')).body.options as { id: string }[]).map((o) => o.id);
    const emprunter = (exemplaire_id: string, plus: object = {}) => envoyer('ressources.emprunt_media', { exemplaire_id, emprunteur_id: personne, date_retour_prevue: jour(20), ...plus });

    const notice = await creer('ressources.notice_media', { type: 'partition', titre: 'Requiem' });
    expect(await dispo('ressources.notice_media', notice)).toBe('Aucun exemplaire');
    const [a, b] = [await creer('ressources.exemplaire', { notice_media_id: notice }), await creer('ressources.exemplaire', { notice_media_id: notice })];
    const surPlace = await creer('ressources.exemplaire', { notice_media_id: notice, empruntable: 'false' });
    const perdu = await creer('ressources.exemplaire', { notice_media_id: notice, etat: 'perdu' });
    expect(await dispo('ressources.exemplaire', a)).toBe('Disponible');
    expect(await dispo('ressources.exemplaire', surPlace)).toBe('Sur place');
    expect(await dispo('ressources.exemplaire', perdu)).toBe('Perdu');
    expect(await dispo('ressources.notice_media', notice)).toBe('Disponible, 2 sur 3');
    expect((await proposes()).sort()).toEqual([a, b].sort());

    const empruntA = (await emprunter(a, { date_emprunt: jour(-30), date_retour_prevue: jour(-2) })).body.cle.id as string;
    expect(await dispo('ressources.exemplaire', a)).toBe(`Emprunté, en retard depuis le ${fr(jour(-2))}`);
    expect(await dispo('ressources.notice_media', notice)).toBe('Disponible, 1 sur 3');
    expect(await proposes()).toEqual([b]);
    const empruntB = (await emprunter(b)).body.cle.id as string;
    expect(await dispo('ressources.notice_media', notice)).toBe(`Emprunté, retour prévu le ${fr(jour(20))}`);
    expect(await proposes()).toEqual([]);

    // Pendant l'emprunt : ni retrait, ni suppression de la notice.
    expect((await modifier('ressources.exemplaire', a, { etat: 'retire' })).body.message).toMatch(/enregistrez d'abord son retour/);
    const suppression = await sa.envoyer('delete', '/api/fiches/ressources.notice_media', { cle: { id: notice } });
    expect(suppression.status).toBe(400);
    expect(suppression.body.message).toMatch(/« Requiem » est emprunté/);

    // Dates impossibles.
    expect((await modifier('ressources.emprunt_media', empruntB, { date_retour: jour(3) })).body.message).toMatch(/retour ne peut pas être dans le futur/);
    expect((await emprunter(perdu)).status).toBe(400);
    expect((await modifier('ressources.emprunt_media', empruntA, { date_retour: jour(-5) })).status).toBe(200);
    expect(await dispo('ressources.exemplaire', a)).toBe('Disponible');
    expect((await emprunter(a, { date_emprunt: jour(2) })).body.message).toMatch(/emprunt ne peut pas être dans le futur/);
    const chevauchement = await emprunter(a, { date_emprunt: jour(-10), date_retour: jour(-1) });
    expect(chevauchement.status).toBe(409);
    expect(chevauchement.body.message).toBe('Chevauchement : cet exemplaire était déjà emprunté à ces dates.');
    // Rendu et réemprunté le même jour.
    expect((await emprunter(a, { date_emprunt: jour(-5) })).status).toBe(201);
  });

  it('une intervention non réalisée et un prêt ne se chevauchent pas, et la disponibilité suit', async () => {
    const jour = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(Date.now() + n * 86_400_000));
    const fr = (d: string) => d.split('-').reverse().join('/');
    const modifier = (entite: string, id: string, valeurs: object) => sa.envoyer('patch', `/api/fiches/${entite}`, { cle: { id }, valeurs });
    const materiel_id = await creer('ressources.materiel', { libelle: 'Hautbois', empruntable: 'true', louable: 'true' });
    const dispo = async (id = materiel_id) => (await lire('ressources.materiel', `?filtre=id&valeur=${id}`)).lignes[0].__apercu;
    const preter = (debut: number, fin: number, plus: object = {}) => envoyer('ressources.pret', { materiel_id, emprunteur_id: personne, date_debut: jour(debut), date_fin_prevue: jour(fin), ...plus });
    const intervenir = (n: number, plus: object = {}) => envoyer('ressources.prestation', { materiel_id, description: 'Changer les tampons', date_intervention: jour(n), ...plus });
    const idDe = (res: { status: number; body: { cle: { id: string } } }) => { expect(res.status).toBe(201); return res.body.cle.id; };
    expect(await dispo()).toBe('Disponible');

    // En intervention depuis 3 jours : pas de prêt qui commence aujourd'hui, mais un prêt déjà rendu se saisit encore.
    const enCours = idDe(await intervenir(-3));
    expect(await dispo()).toBe(`En intervention, depuis le ${fr(jour(-3))}`);
    const refus = await preter(0, 10);
    expect(refus.status).toBe(400);
    expect(refus.body.message).toBe(`Indisponible : l'intervention « Changer les tampons » du ${fr(jour(-3))} n'est pas réalisée. Marquez-la réalisée, ou choisissez d'autres dates.`);
    idDe(await preter(-40, -20, { date_retour: jour(-20) }));
    expect((await modifier('ressources.prestation', enCours, { date_realisation: jour(1) })).body.message).toMatch(/réalisation ne peut pas être dans le futur/);
    expect((await modifier('ressources.prestation', enCours, { date_realisation: jour(0) })).status).toBe(200);
    expect(await dispo()).toBe('Disponible');

    // À venir dans 5 jours : seul un prêt qui couvre ce jour est refusé, prolongation comprise.
    const prevue = idDe(await intervenir(5));
    expect(await dispo()).toBe(`Disponible, intervention le ${fr(jour(5))}`);
    expect((await preter(1, 5)).status).toBe(400);
    const pret = idDe(await preter(0, 4));
    expect(await dispo()).toBe(`Prêté, retour prévu le ${fr(jour(4))}`);
    expect((await modifier('ressources.pret', pret, { date_fin_prevue: jour(6) })).status).toBe(400);

    // Prêté : pas d'intervention pendant ces dates, sauf si elle est déjà faite.
    const pendant = await intervenir(2);
    expect(pendant.status).toBe(400);
    expect(pendant.body.message).toMatch(/un prêt ou une location est enregistré du .* Enregistrez d'abord son retour/);
    idDe(await intervenir(0, { date_realisation: jour(0) }));
    expect((await modifier('ressources.prestation', prevue, { date_intervention: jour(3) })).status).toBe(400);
    expect((await modifier('ressources.pret', pret, { date_retour: jour(1) })).body.message).toMatch(/retour ne peut pas être dans le futur/);
    expect((await modifier('ressources.pret', pret, { date_retour: jour(0) })).status).toBe(200);
    expect((await modifier('ressources.prestation', prevue, { date_intervention: jour(3) })).status).toBe(200);

    // Réservé pour plus tard, et matériel qui ne sort pas.
    idDe(await preter(20, 30, { type: 'location' }));
    expect((await modifier('ressources.prestation', prevue, { date_realisation: jour(0) })).status).toBe(200);
    expect(await dispo()).toBe(`Disponible, réservé à partir du ${fr(jour(20))}`);
    const enclume = await creer('ressources.materiel', { libelle: 'Enclume' });
    expect(await dispo(enclume)).toBe('Sur place');
    const casse = await creer('ressources.materiel', { libelle: 'Hautbois cassé', empruntable: 'true', etat: 'a_reparer' });
    expect(await dispo(casse)).toBe('Indisponible, à réparer');
    const proposes = (await sa.envoyer('get', '/api/fiches/ressources.pret/options/materiel_id?recherche=Hautbois')).body.options as { id: string }[];
    expect(proposes.map((o) => o.id)).toEqual([materiel_id]);

    // Même règle pour une salle.
    const salle_id = await creer('ressources.salle', { site_id: (await lire('socle.site')).lignes[0].id, nom: 'Studio', louable: 'true' });
    idDe(await envoyer('ressources.prestation', { salle_id, description: 'Peinture', date_intervention: jour(2) }));
    const louer = (n: number) => envoyer('ressources.pret', { salle_id, type: 'location', emprunteur_id: personne, date_debut: jour(n), date_fin_prevue: jour(n) });
    expect((await louer(2)).status).toBe(400);
    expect((await louer(3)).status).toBe(201);
  });

  it('réserve prêts et emprunts aux rôles qui gèrent le matériel ou la médiathèque', async () => {
    // Consultation : seulement personnes.lire (le secrétariat, lui, a désormais tous les droits sauf l'administration).
    const userEmail = `consultation-ressources-${randomUUID()}@test.fr`;
    await sa.envoyer('post', '/api/utilisateurs', { email: userEmail, motDePasse: 'mot-de-passe-consultation', role: 'consultation' });
    const consultation = new Navigateur(app);
    await consultation.connexion(userEmail, 'mot-de-passe-consultation');

    const catalogue = (await consultation.envoyer('get', '/api/fiches')).body as { entite: string; inserer: boolean }[];
    expect(catalogue.find((c) => c.entite === 'ressources.materiel')).toMatchObject({ inserer: false });
    expect(catalogue.some((c) => c.entite === 'ressources.pret' || c.entite === 'ressources.emprunt_media')).toBe(false);
    expect((await consultation.envoyer('get', '/api/fiches/ressources.pret')).status).toBe(403);
    expect((await consultation.envoyer('post', '/api/fiches/ressources.materiel', { valeurs: { libelle: 'Flûte' } })).status).toBe(403);
  });
});
