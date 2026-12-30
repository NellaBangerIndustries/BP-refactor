import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { creerApplication, creerSuperAdmin, Navigateur } from './outils.js';

type Ligne = Record<string, string | null>;
interface Liste {
  lignes: Ligne[];
  total: number;
  droits: { inserer: boolean; modifier: boolean; supprimer: boolean };
  description: { colonnes: { nom: string; valeursPermises: string[] | null; modifiable: boolean }[] };
}

describe('Fiches : établissement, personnes, cours (HTTP)', () => {
  let app: NestExpressApplication;
  let owner: pg.Client;
  let sa: Navigateur;
  const email = `sa-fiches-${randomUUID()}@test.fr`;
  const mdp = 'mot-de-passe-fiches';
  let org: string;

  const lister = async (nav: Navigateur, entite: string, query = '') => (await nav.envoyer('get', `/api/fiches/${entite}${query}`)).body as Liste;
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
    org = (await sa.envoyer('post', '/api/organisations', { nom: 'Fiches', statut: 'prive', typeStructure: 'association', profil: 'artistique' })).body.id;
    await sa.envoyer('post', '/api/auth/organisation-active', { organisationId: org });
  });

  afterAll(async () => {
    await app?.close();
    await owner?.end();
  });

  it('crée une personne et son profil élève, avec libellés lisibles et listes de valeurs', async () => {
    const personne = await creer('personnes.personne', { civilite: 'Mme', nom: 'Martin', prenom: 'Léa', date_naissance: '2015-03-02' });
    const lue = (await lister(sa, 'personnes.personne', `?filtre=id&valeur=${personne}`)).lignes[0];
    expect(lue).toMatchObject({ __libelle: 'Martin Léa', date_naissance: '2015-03-02', civilite: 'Mme' });

    const description = (await lister(sa, 'personnes.personne', '?limite=1')).description;
    expect(description.colonnes.find((c) => c.nom === 'civilite')?.valeursPermises).toEqual(['M', 'Mme', 'Mx']);
    expect(description.colonnes.find((c) => c.nom === 'organisation_id')?.modifiable).toBe(false);

    await creer('personnes.eleve', { personne_id: personne, numero_eleve: 'E001' });
    const eleve = (await lister(sa, 'personnes.eleve', `?filtre=personne_id&valeur=${personne}`)).lignes[0];
    expect(eleve).toMatchObject({ numero_eleve: 'E001', personne_id__libelle: 'Martin Léa', statut: 'actif' });

    // Sans numéro saisi : AANNNNN, année scolaire de la première inscription (sinon en cours) puis rang.
    const ici = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
    const [an, mois] = ici.split('-').map(Number);
    const enCours = String((mois >= 8 ? an : an - 1) % 100).padStart(2, '0');
    for (const [prenom, date] of [['Hugo', undefined], ['Inès', undefined], ['Jade', '2019-10-07']] as const) {
      const autre = await creer('personnes.personne', { nom: 'Numéro', prenom });
      await creer('personnes.eleve', { personne_id: autre, ...(date ? { date_premiere_inscription: date } : {}) });
    }
    const numeros = (await lister(sa, 'personnes.eleve', '?tri=numero_eleve')).lignes.map((l) => l.numero_eleve);
    expect(numeros).toEqual(['1900001', `${enCours}00001`, `${enCours}00002`, 'E001']);

    // Choix d'une personne dans une liste déroulante, avec recherche.
    const options = (await sa.envoyer('get', '/api/fiches/personnes.eleve/options/personne_id?recherche=mart')).body;
    expect(options).toMatchObject({ complet: true, options: [{ id: personne, libelle: 'Martin Léa' }] });
    expect((await sa.envoyer('get', '/api/fiches/personnes.eleve/options/personne_id?recherche=zzz')).body.options).toEqual([]);
  });

  it('n’affiche pas le numéro d’élève dans les menus, et distingue les homonymes par leur date de naissance', async () => {
    const eleve = async (prenom: string, numero_eleve: string, date_naissance?: string) =>
      creer('personnes.eleve', { numero_eleve, personne_id: await creer('personnes.personne', { nom: 'Homonyme', prenom, ...(date_naissance ? { date_naissance } : {}) }) });
    await eleve('Paul', 'H-1', '2014-05-06');
    await eleve('Paul', 'H-2');
    await eleve('Zoé', 'H-3', '2013-01-02');
    const options = async (q: string) =>
      (await sa.envoyer('get', `/api/fiches/pedagogie.inscription/options/eleve_id?recherche=${q}`)).body.options.map((o: { libelle: string }) => o.libelle);
    expect(await options('Homonyme')).toEqual(['Homonyme Paul (06/05/2014)', 'Homonyme Paul (date de naissance à renseigner)', 'Homonyme Zoé']);
    expect(await options('H-3')).toEqual(['Homonyme Zoé']); // le numéro reste cherchable
    expect((await lister(sa, 'personnes.eleve', '?recherche=H-3')).lignes[0]).toMatchObject({ numero_eleve: 'H-3', __libelle: 'Homonyme Zoé' });
  });

  it('enchaîne site, salle, discipline, cours et séances, et refuse un chevauchement de salle', async () => {
    const site = await creer('socle.site', { nom: 'Centre' });
    const salle = await creer('ressources.salle', { site_id: site, nom: 'Salle 1', capacite: '20' });
    const annee = await creer('socle.annee_scolaire', { libelle: '2026-2027', date_debut: '2026-09-01', date_fin: '2027-07-04' });
    const departement = await creer('pedagogie.departement', { code: 'CORDES', libelle: 'Cordes' });
    const classe = await creer('pedagogie.classe', { departement_id: departement, code: 'VLN', libelle: 'Violon' });
    const cours = await creer('pedagogie.cours', {
      annee_scolaire_id: annee, classe_id: classe, site_id: site, salle_id: salle,
      jour_semaine: '3', heure_debut: '14:00', heure_fin: '15:00',
    });
    expect((await lister(sa, 'pedagogie.cours', `?filtre=id&valeur=${cours}`)).lignes[0]).toMatchObject({
      __libelle: 'Violon — mercredi 14:00',
      classe_id__libelle: 'Violon',
      salle_id__libelle: 'Salle 1 — Centre',
    });

    await creer('pedagogie.seance', { cours_id: cours, salle_id: salle, debut: '2026-09-02T12:00:00Z', fin: '2026-09-02T13:00:00Z' });
    const conflit = await sa.envoyer('post', '/api/fiches/pedagogie.seance', {
      valeurs: { cours_id: cours, salle_id: salle, debut: '2026-09-02T12:30:00Z', fin: '2026-09-02T13:30:00Z' },
    });
    expect(conflit.status).toBe(409);
    expect(conflit.body.message).toMatch(/Chevauchement/);

    // Une année utilisée par un cours ne se supprime pas (pas de deleted_at : suppression réelle refusée).
    const enUsage = await sa.envoyer('delete', '/api/fiches/socle.annee_scolaire', { cle: { id: annee } });
    expect(enUsage.status).toBe(409);
    expect(enUsage.body.message).toBe('Suppression impossible : cette fiche est encore utilisée (cours).');
  });

  it('supprime logiquement les fiches à historique, et explique les refus de la base', async () => {
    const id = await creer('personnes.personne', { nom: 'Temporaire', prenom: 'Zoé' });
    expect((await sa.envoyer('delete', '/api/fiches/personnes.personne', { cle: { id } })).status).toBe(204);
    expect((await lister(sa, 'personnes.personne', `?filtre=id&valeur=${id}`)).lignes).toEqual([]);
    // Le propriétaire est lui aussi soumis à la RLS (FORCE) : il indique l'établissement.
    await owner.query("select set_config('app.organisation_id', $1, false)", [org]);
    const { rows } = await owner.query('select deleted_at from personnes.personne where id = $1', [id]);
    expect(rows[0].deleted_at).not.toBeNull();

    const sansPrenom = await sa.envoyer('post', '/api/fiches/personnes.personne', { valeurs: { nom: 'X' } });
    expect(sansPrenom.status).toBe(400);
    expect(sansPrenom.body.message).toBe('Le champ « prenom » est obligatoire.');
    const doublon = await sa.envoyer('post', '/api/fiches/socle.annee_scolaire', {
      valeurs: { libelle: '2026-2027', date_debut: '2040-09-01', date_fin: '2041-07-04' },
    });
    expect(doublon.status).toBe(409);
    expect(doublon.body.message).toBe('Cette valeur existe déjà (libelle).');
    const mauvaiseDate = await sa.envoyer('post', '/api/fiches/personnes.personne', { valeurs: { nom: 'X', prenom: 'Y', date_naissance: '2010-13-45' } });
    expect(mauvaiseDate.status).toBe(400);

    // Colonnes tenues par la base, entités hors liste : refusées.
    expect((await sa.envoyer('post', '/api/fiches/personnes.personne', { valeurs: { nom: 'X', prenom: 'Y', created_at: '2020-01-01' } })).status).toBe(400);
    expect((await sa.envoyer('get', '/api/fiches/finance.facture')).status).toBe(404);
    expect((await sa.envoyer('post', '/api/fiches/socle.organisation', { valeurs: { nom: 'Autre' } })).status).toBe(403);
  });

  it('applique les permissions du rôle : la consultation lit, ne modifie pas', async () => {
    const userEmail = `consult-${randomUUID()}@test.fr`;
    const userMdp = 'mot-de-passe-consultation';
    expect((await sa.envoyer('post', '/api/utilisateurs', { email: userEmail, motDePasse: userMdp, role: 'consultation' })).status).toBe(201);
    const consultation = new Navigateur(app);
    expect((await consultation.connexion(userEmail, userMdp)).status).toBe(200);

    const catalogue = (await consultation.envoyer('get', '/api/fiches')).body as { entite: string; inserer: boolean }[];
    expect(catalogue.find((c) => c.entite === 'personnes.personne')).toMatchObject({ inserer: false });
    expect(catalogue.some((c) => c.entite === 'socle.utilisateur')).toBe(false);

    const liste = await lister(consultation, 'personnes.personne');
    expect(liste.total).toBeGreaterThan(0);
    expect(liste.droits).toMatchObject({ inserer: false, modifier: false, supprimer: false });
    expect((await consultation.envoyer('post', '/api/fiches/personnes.personne', { valeurs: { nom: 'A', prenom: 'B' } })).status).toBe(403);
    const cible = liste.lignes[0].id;
    expect((await consultation.envoyer('patch', '/api/fiches/personnes.personne', { cle: { id: cible }, valeurs: { nom: 'Pirate' } })).status).toBe(403);
    expect((await consultation.envoyer('delete', '/api/fiches/pedagogie.cours', { cle: { id: cible } })).status).toBe(403);
  });

  it('un prénom trouve l’élève et sa famille ; un parent trouve ses enfants', async () => {
    const foyer_id = await creer('personnes.foyer', { libelle: 'Foyer Benali' });
    const membre = async (nom: string, prenom: string, role: string) => {
      const personne_id = await creer('personnes.personne', { nom, prenom });
      await creer('personnes.membre_foyer', { foyer_id, personne_id, role });
      if (role === 'enfant') await creer('personnes.eleve', { personne_id });
    };
    await membre('Benali', 'Yanis', 'enfant');
    await membre('Benali', 'Inès', 'enfant');
    await membre('Kerouédan', 'Solène', 'responsable_1');
    const trouver = async (entite: string, q: string) => (await lister(sa, entite, `?recherche=${encodeURIComponent(q)}`)).lignes.map((l) => l.__libelle);
    expect(await trouver('personnes.foyer', 'yanis')).toEqual(['Foyer Benali']);
    expect(await trouver('personnes.foyer', 'kerouedan solene')).toEqual(['Foyer Benali']);
    expect((await lister(sa, 'personnes.foyer', '?recherche=yanis')).lignes[0].__apercu).toMatch(/^Solène Kerouédan, .*Yanis Benali/);
    expect(await trouver('personnes.eleve', 'yanis')).toEqual(['Benali Yanis']); // pas sa sœur
    expect(await trouver('personnes.eleve', 'Solene')).toEqual(['Benali Inès', 'Benali Yanis']);
    expect(await trouver('personnes.foyer', 'introuvable')).toEqual([]);
  });

  it('trie toute la liste côté serveur : ordre français, sens inverse, fiches liées par leur libellé', async () => {
    const zola = await creer('personnes.personne', { nom: 'Zola', prenom: 'Trieur' });
    const amiel = await creer('personnes.personne', { nom: 'amiel', prenom: 'Trieur' });
    await creer('personnes.personne', { nom: 'Éluard', prenom: 'Trieur' });
    const noms = async (query: string) => (await lister(sa, 'personnes.personne', `?recherche=Trieur${query}`)).lignes.map((l) => l.nom);
    // Accents et majuscules ne déplacent pas un nom : « amiel » avant « Éluard » avant « Zola ».
    expect(await noms('&tri=nom&sens=asc')).toEqual(['amiel', 'Éluard', 'Zola']);
    expect(await noms('&tri=nom&sens=desc')).toEqual(['Zola', 'Éluard', 'amiel']);
    // Le tri porte sur toutes les pages, pas seulement sur la page affichée.
    expect((await lister(sa, 'personnes.personne', '?recherche=Trieur&tri=nom&sens=desc&limite=1&decalage=2')).lignes[0].nom).toBe('amiel');

    // Une clé étrangère se trie sur le libellé de la fiche liée (le nom de l'élève), pas sur son identifiant.
    await creer('personnes.eleve', { personne_id: zola, numero_eleve: 'T-ZOLA' });
    await creer('personnes.eleve', { personne_id: amiel, numero_eleve: 'T-AMIEL' });
    const eleves = (await lister(sa, 'personnes.eleve', '?recherche=Trieur&tri=personne_id&sens=asc')).lignes.map((l) => l.numero_eleve);
    expect(eleves).toEqual(['T-AMIEL', 'T-ZOLA']);

    expect((await sa.envoyer('get', '/api/fiches/personnes.personne?tri=inconnue')).status).toBe(400);
    expect((await sa.envoyer('get', '/api/fiches/personnes.personne?tri=nom;drop')).status).toBe(400);
    expect((await sa.envoyer('get', '/api/fiches/personnes.personne?tri=nom&sens=aleatoire')).status).toBe(400);

    // Gestion globale : même principe, sur les colonnes de la table.
    const gestion = async (sens: string) =>
      ((await sa.envoyer('get', `/api/gestion/tables/personnes/personne?tri=nom&sens=${sens}&limite=200`)).body as { lignes: Ligne[] }).lignes
        .map((l) => l.nom).filter((n) => ['Zola', 'amiel', 'Éluard'].includes(n!));
    expect(await gestion('asc')).toEqual(['amiel', 'Éluard', 'Zola']);
    expect(await gestion('desc')).toEqual(['Zola', 'Éluard', 'amiel']);
    expect((await sa.envoyer('get', '/api/gestion/tables/personnes/personne?tri=inconnue')).status).toBe(400);
  });
});
