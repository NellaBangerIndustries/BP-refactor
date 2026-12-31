/**
 * Jeu de démonstration : un conservatoire complet et cohérent, dans un nouvel établissement.
 *
 *   pnpm db:seed                                   (base de DATABASE_ADMIN_URL)
 *   pnpm db:seed --test                            (base <nom>_test)
 *   pnpm db:seed --nom "Conservatoire d'essai" --familles 60 --graine 7 --mot-de-passe "…"
 *
 * - Un seul établissement est créé ; rien d'existant n'est modifié. Refus si le nom est pris.
 * - Une seule transaction : en cas d'erreur, rien n'est écrit.
 * - Rien n'est forcé : RLS, contraintes et déclencheurs s'appliquent comme pour l'API ;
 *   les factures sont émises par finance.emettre_facture() (numérotation sans trou).
 * - Reproductible : à graine et date du jour égales, mêmes données (hors identifiants).
 * - Dates relatives à l'année scolaire en cours : séances passées « réalisées », futures « prévues ».
 *
 * Volontairement non remplis : socle.fichier (pas de stockage de fichiers), titres de recette
 * et remises en régie (réservés aux collectivités en régie publique), résultats annuels
 * (l'année n'est pas terminée).
 */
import 'dotenv/config';
import { PasswordHasher } from '@nestjs/authentication';
import { randomBytes, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { filtrePermissions, ROLES_PAR_DEFAUT } from '../src/organisations/roles-par-defaut.ts';
import { afficherResume, completer } from './seed-complement.ts';
import * as D from './seed-donnees.ts';
import {
  AUJ, chiffres, choisir, comptes, connecter, d, email, entier, euros, FENETRES, hasard, hhmm, ins, instant, iso,
  jourSemaine, maintenant, melanger, plus, pondere, proba, sansAccent, semer, telephone, travaillerDans, Y,
} from './seed-outils.ts';

// --- Paramètres -------------------------------------------------------------------------

const { values: options } = parseArgs({
  options: {
    nom: { type: 'string', default: 'Conservatoire de démonstration' },
    familles: { type: 'string', default: '40' },
    graine: { type: 'string', default: '2026' },
    'mot-de-passe': { type: 'string' },
    test: { type: 'boolean', default: false },
  },
});
const NB_FAMILLES = Number(options.familles);
if (!Number.isInteger(NB_FAMILLES) || NB_FAMILLES < 5 || NB_FAMILLES > 500) throw new Error('--familles : entre 5 et 500.');
const MOT_DE_PASSE = options['mot-de-passe'] ?? randomBytes(9).toString('base64url');
if (MOT_DE_PASSE.length < 12) throw new Error('--mot-de-passe : 12 caractères minimum.');

semer(Number(options.graine));
const { client, url } = connecter(options.test);
let ORG = '';

// --- Types de travail -----------------------------------------------------------------------

interface Personne { id: string; nom: string; prenom: string; sexe: 'F' | 'M'; naissance?: Date; email?: string }
type Profil = 'instrument' | 'eveil' | 'danse';
interface Eleve {
  personne: Personne;
  id: string;
  foyer: Foyer;
  age: number;
  adulte: boolean;
  profil: Profil;
  instrument?: D.Discipline;
  cycle: number; // indice dans D.CYCLES
  inscriptionId?: string;
  demission?: boolean;
}
interface Foyer {
  id: string;
  libelle: string;
  commune: (typeof D.COMMUNES)[number];
  adresse: string;
  responsables: Personne[];
  enfants: Personne[];
  zoneId: string;
  trancheId: string;
  echeances: number;
  paiement: 'total' | 'premiere' | 'prelevement' | 'impaye';
  mandatId?: string;
}
interface Creneau { jour: number; debut: number; fin: number }

// =============================================================================================

async function principal() {
  await client.connect();
  const nomPris = await client.query('select 1 from authentification.lister_organisations() where lower(nom) = lower($1)', [options.nom]);
  if (nomPris.rowCount) {
    throw new Error(`Un établissement « ${options.nom} » existe déjà. Choisissez un autre nom (--nom) : le seed ne modifie jamais l'existant.`);
  }
  const hacheur = new PasswordHasher();
  const empreinte = await hacheur.hash(MOT_DE_PASSE);

  await client.query('begin');
  await client.query(`set local timezone = 'Europe/Paris'`);
  ORG = randomUUID();
  await travaillerDans(ORG);

  // --- Établissement, rôles, sites, années ----------------------------------------------------
  const profil = (await client.query(`select id from socle.profil where code = 'artistique'`)).rows[0].id;
  await ins('socle.organisation', {
    id: ORG, profil_id: profil, nom: options.nom, type_structure: 'association', multisite: true,
    parametres: { donnees_de_demonstration: true },
  });
  const roles: Record<string, string> = {};
  for (const r of ROLES_PAR_DEFAUT) {
    roles[r.code] = await ins('socle.role', { code: r.code, libelle: r.libelle, systeme: true });
    const f = filtrePermissions(r.permissions);
    const filtre = f.mode === 'toutes' ? '' : f.mode === 'sauf' ? `where code <> all($3::text[])` : `where code = any($3::text[])`;
    const res = await client.query(
      `insert into socle.role_permission (organisation_id, role_id, permission_code) select $1, $2, code from socle.permission ${filtre}`,
      f.mode === 'toutes' ? [ORG, roles[r.code]] : [ORG, roles[r.code], f.codes],
    );
    comptes.set('socle.role_permission', (comptes.get('socle.role_permission') ?? 0) + (res.rowCount ?? 0));
  }

  const montreuil = D.COMMUNES[0];
  const siteCentre = await ins('socle.site', {
    nom: 'Site central', adresse: '12 rue de Paris', code_postal: montreuil.cp, ville: montreuil.nom,
    telephone: '01 23 45 67 89', email: 'accueil@conservatoire-demo.test',
    horaires_accueil: { lundi: '14h-19h', mercredi: '9h-12h, 13h-19h', samedi: '9h-17h' },
    horaires_frequentation: { lundi: '14h-21h', mercredi: '9h-21h', samedi: '9h-18h' },
  });
  const siteNord = await ins('socle.site', {
    nom: 'Annexe Nord', adresse: '3 place de la Mairie', code_postal: montreuil.cp, ville: montreuil.nom,
    horaires_accueil: { mercredi: '13h-18h', samedi: '9h-12h' },
    horaires_frequentation: { mercredi: '13h-19h', samedi: '9h-13h' },
  });

  const annees = {
    precedente: await ins('socle.annee_scolaire', { libelle: `${Y - 1}-${Y}`, date_debut: `${Y - 1}-09-01`, date_fin: `${Y}-07-04`, etat: 'cloturee' }),
    courante: await ins('socle.annee_scolaire', { libelle: `${Y}-${Y + 1}`, date_debut: `${Y}-09-01`, date_fin: `${Y + 1}-07-04`, etat: 'en_cours' }),
    suivante: await ins('socle.annee_scolaire', { libelle: `${Y + 1}-${Y + 2}`, date_debut: `${Y + 1}-09-01`, date_fin: `${Y + 2}-07-04`, etat: 'preparation' }),
  };
  // Périodes d'activité (approximatives : ce ne sont pas les vacances officielles d'une zone).
  const PERIODES = [
    [`${Y}-09-07`, `${Y}-10-16`], [`${Y}-11-02`, `${Y}-12-18`], [`${Y + 1}-01-04`, `${Y + 1}-02-19`],
    [`${Y + 1}-03-08`, `${Y + 1}-04-16`], [`${Y + 1}-05-03`, `${Y + 1}-06-26`],
  ];
  for (const [i, [debut, fin]] of PERIODES.entries()) {
    await ins('socle.periode_activite', { annee_scolaire_id: annees.courante, libelle: `Période d’activité ${i + 1}`, date_debut: debut, date_fin: fin });
  }
  // Jours fériés : ajoutés par la base à chaque année créée (migration 0006). Relus pour les séances.
  const joursFermes = new Set(
    (await client.query<{ j: string }>('select date_fermeture::text as j from socle.jour_ferme where annee_scolaire_id = $1', [annees.courante])).rows.map((r) => r.j),
  );

  // --- Listes de valeurs, champs personnalisés -------------------------------------------------
  const liste = async (type: string, valeurs: { code: string; libelle: string }[]) => {
    const ids: Record<string, string> = {};
    for (const [i, v] of valeurs.entries()) ids[v.code] = await ins('socle.liste_valeur', { type_liste: type, code: v.code, libelle: v.libelle, ordre: i });
    return ids;
  };
  const categories = await liste('categorie_materiel', D.CATEGORIES_MATERIEL);
  const motifs = await liste('motif_absence', D.MOTIFS_ABSENCE);
  const banques = Object.values(await liste('banque', D.BANQUES.map((b) => ({ code: sansAccent(b), libelle: b }))));
  const ecoles = Object.values(await liste('etablissement_scolaire', D.ETABLISSEMENTS_SCOLAIRES.map((e) => ({ code: sansAccent(e), libelle: e }))));
  await ins('socle.champ_personnalise', { entite: 'eleve', code: 'instrument_personnel', libelle: 'Possède son propre instrument', type_donnee: 'booleen', ordre: 1 });
  await ins('socle.champ_personnalise', { entite: 'eleve', code: 'allergies', libelle: 'Allergies ou traitement à signaler', type_donnee: 'texte', ordre: 2 });

  // --- Zones, communes, quotient familial -------------------------------------------------------
  const zones: Record<string, string> = {};
  for (const z of D.ZONES) zones[z.code] = await ins('finance.zone_tarif', { code: z.code, libelle: z.libelle, hors_territoire: z.code === 'EXTERIEUR' });
  const communes = new Map<string, string>();
  for (const c of D.COMMUNES) communes.set(c.insee, await ins('finance.commune', { code_insee: c.insee, code_postal: c.cp, nom: c.nom, zone_tarif_id: zones[c.zone] }));
  const bareme = await ins('finance.bareme_qf', { annee_scolaire_id: annees.courante, libelle: `Barème ${Y}-${Y + 1}` });
  const TRANCHES = [
    { code: 'A', libelle: 'QF inférieur à 700 €', min: 0, max: 700 },
    { code: 'B', libelle: 'QF de 700 à 1 400 €', min: 700, max: 1400 },
    { code: 'C', libelle: 'QF de 1 400 € et plus', min: 1400, max: null },
  ];
  const tranches: Record<string, string> = {};
  for (const t of TRANCHES) tranches[t.code] = await ins('finance.tranche_qf', { bareme_qf_id: bareme, code: t.code, libelle: t.libelle, qf_min: t.min, qf_max: t.max });
  const trancheDe = (qf: number) => TRANCHES.find((t) => qf >= t.min && (t.max === null || qf < t.max))!.code;

  // --- Personnes ---------------------------------------------------------------------------------
  const personne = async (p: Omit<Personne, 'id'> & Record<string, unknown>): Promise<Personne> => {
    const { naissance, ...reste } = p;
    const id = await ins('personnes.personne', {
      ...reste,
      civilite: p.naissance && Y - p.naissance.getUTCFullYear() < 18 ? undefined : p.sexe === 'F' ? 'Mme' : 'M',
      date_naissance: naissance ? iso(naissance) : undefined,
    });
    return { id, nom: p.nom, prenom: p.prenom, sexe: p.sexe, naissance, email: p.email };
  };
  const naissancePourAge = (age: number) => plus(d(`${Y - age - 1}-09-02`), entier(0, 364));
  const adulte = async (extra: Record<string, unknown> = {}, domaine = 'exemple.test') => {
    const sexe = proba(0.55) ? 'F' : 'M';
    const prenom = choisir(sexe === 'F' ? D.PRENOMS_ADULTES_F : D.PRENOMS_ADULTES_M);
    const nom = (extra.nom as string) ?? choisir(D.NOMS);
    return personne({ nom, prenom, sexe, naissance: naissancePourAge(entier(30, 58)), email: email(prenom, nom, domaine), telephone_mobile: telephone(), ...extra });
  };

  // Équipe : direction, secrétariat, régie ; enseignants.
  const equipe = async (fonction: string) => {
    const p = await adulte({ adresse_ligne1: `${entier(1, 90)} ${choisir(D.RUES)}`, code_postal: montreuil.cp, ville: montreuil.nom, commune_id: communes.get(montreuil.insee) }, 'conservatoire-demo.test');
    await ins('personnes.personnel', { personne_id: p.id, fonction, site_id: siteCentre, date_entree: `${entier(2008, Y - 1)}-09-01` });
    return p;
  };
  const direction = await equipe('Direction');
  const secretaire = await equipe('Secrétariat pédagogique');
  await equipe('Accueil et régie');

  const professeurs = new Map<string, { enseignantId: string; personne: Personne }[]>();
  const tousProfs: { enseignantId: string; personne: Personne }[] = [];
  const nouveauProf = async () => {
    const p = await adulte({}, 'conservatoire-demo.test');
    const enseignantId = await ins('personnes.enseignant', {
      personne_id: p.id, type: 'enseignant', statut: choisir(['titulaire', 'titulaire', 'contractuel', 'vacataire']),
      date_entree: `${entier(2004, Y - 1)}-09-01`, assurance_numero: `RC-${chiffres(8)}`, assurance_echeance: `${Y + 1}-08-31`,
    });
    const prof = { enseignantId, personne: p };
    tousProfs.push(prof);
    return prof;
  };
  for (const disc of D.DISCIPLINES.filter((x) => x.type !== 'ensemble')) {
    const liste: { enseignantId: string; personne: Personne }[] = [];
    for (let i = 0; i < (disc.professeurs ?? 1); i++) liste.push(await nouveauProf());
    professeurs.set(disc.code, liste);
  }
  // Les ensembles sont dirigés par des professeurs existants.
  professeurs.set('ORC', [professeurs.get('VLN')![0]]);
  professeurs.set('CHO', [professeurs.get('FM')![1]]);

  // Comptes : direction (administration), secrétariat, consultation, et un parent (portail famille).
  const compte = async (adresse: string, personneId: string | null, role?: string) => {
    const id = await ins('socle.utilisateur', { email: adresse, personne_id: personneId, mot_de_passe_hash: empreinte });
    if (role) await ins('socle.attribution_role', { utilisateur_id: id, role_id: roles[role] });
    return id;
  };
  const utilDirection = await compte(direction.email!, direction.id, 'administration');
  const utilSecretariat = await compte(secretaire.email!, secretaire.id, 'secretariat');
  await compte('consultation@conservatoire-demo.test', null, 'consultation');

  // --- Foyers, parents, enfants -------------------------------------------------------------------
  const foyers: Foyer[] = [];
  const eleves: Eleve[] = [];
  const instruments = D.DISCIPLINES.filter((x) => x.type === 'individuel');
  for (let f = 0; f < NB_FAMILLES; f++) {
    const commune = pondere(D.COMMUNES, (c) => c.poids);
    const nom = choisir(D.NOMS);
    const adresse = `${entier(1, 140)} ${choisir(D.RUES)}`;
    const coords = { adresse_ligne1: adresse, code_postal: commune.cp, ville: commune.nom, commune_id: communes.get(commune.insee) };
    const r1 = await adulte({ nom, ...coords });
    const responsables = [r1];
    if (proba(0.8)) responsables.push(await adulte({ nom: proba(0.75) ? nom : choisir(D.NOMS), ...coords }));
    const libelle = `Famille ${[...new Set(responsables.map((r) => r.nom.toUpperCase()))].join(' – ')}`;
    const foyerId = await ins('personnes.foyer', { libelle, ...coords });
    const qf = entier(250, 2600);
    const foyer: Foyer = {
      id: foyerId, libelle, commune, adresse, responsables, enfants: [],
      zoneId: zones[commune.zone], trancheId: tranches[trancheDe(qf)],
      echeances: choisir([1, 3, 3, 10]),
      paiement: pondere(['total', 'premiere', 'prelevement', 'impaye'] as const, (x) => ({ total: 30, premiere: 35, prelevement: 25, impaye: 10 })[x]),
    };
    await ins('personnes.foyer_annee', { foyer_id: foyerId, annee_scolaire_id: annees.courante, quotient_familial: qf, tranche_qf_id: foyer.trancheId, zone_tarif_id: foyer.zoneId, nb_echeances: foyer.echeances });
    for (const [i, r] of responsables.entries()) {
      await ins('personnes.membre_foyer', {
        foyer_id: foyerId, personne_id: r.id, role: i === 0 ? 'responsable_1' : 'responsable_2',
        lien_parente: r.sexe === 'F' ? 'mère' : 'père', payeur: i === 0, destinataire_courrier: i === 0,
      });
    }
    const nbEnfants = pondere([1, 2, 3], (n) => [0, 45, 40, 15][n]); // 1 enfant : 45 %, 2 : 40 %, 3 : 15 %
    const ages = Array.from({ length: nbEnfants }, () => entier(5, 17)).sort((a, b) => b - a);
    for (const [rang, age] of ages.entries()) {
      const sexe = proba(0.5) ? 'F' : 'M';
      const enfant = await personne({ nom: proba(0.85) ? nom : responsables.at(-1)!.nom, prenom: choisir(sexe === 'F' ? D.PRENOMS_F : D.PRENOMS_M), sexe, naissance: naissancePourAge(age), ...coords });
      foyer.enfants.push(enfant);
      await ins('personnes.membre_foyer', { foyer_id: foyerId, personne_id: enfant.id, role: 'enfant', rang_enfant: rang + 1, lien_parente: sexe === 'F' ? 'fille' : 'fils' });
      const profilEnfant: Profil = age <= 6 ? 'eveil' : proba(0.12) ? 'danse' : 'instrument';
      const pratique = Math.max(0, Math.min(D.CYCLES.length - 1, age - 7 - entier(0, 2)));
      eleves.push({ personne: enfant, id: '', foyer, age, adulte: false, profil: profilEnfant, instrument: profilEnfant === 'instrument' ? pondere(instruments, (x) => x.poids ?? 1) : undefined, cycle: profilEnfant === 'instrument' ? pratique : 0 });
    }
    // Un parent sur dix apprend lui aussi un instrument.
    if (proba(0.1)) eleves.push({ personne: r1, id: '', foyer, age: 40, adulte: true, profil: 'instrument', instrument: pondere(instruments, (x) => x.poids ?? 1), cycle: entier(0, 3) });
    foyers.push(foyer);
  }
  // Un parent a un compte sur le portail famille ; il a demandé deux corrections.
  const parent = foyers[0].responsables[0];
  const utilFamille = await compte(parent.email!, parent.id);
  await ins('socle.demande_modification', {
    origine: 'portail_famille', table_cible: 'personnes.personne', enregistrement_id: parent.id, operation: 'modification',
    valeurs_avant: { telephone_fixe: null }, valeurs_apres: { telephone_fixe: `01 ${chiffres(2)} ${chiffres(2)} ${chiffres(2)} ${chiffres(2)}` }, auteur_id: utilFamille,
  });
  await ins('socle.demande_modification', {
    origine: 'portail_famille', table_cible: 'personnes.foyer', enregistrement_id: foyers[0].id, operation: 'modification',
    valeurs_avant: { adresse_ligne2: null }, valeurs_apres: { adresse_ligne2: 'Bâtiment B' }, auteur_id: utilFamille,
    statut: 'acceptee', validateur_id: utilSecretariat, traitee_le: instant(plus(AUJ, -3), 10 * 60).toISOString(), commentaire: 'Adresse mise à jour.',
  });

  // --- Élèves ------------------------------------------------------------------------------------
  const NIVEAUX = ['GS', 'CP', 'CE1', 'CE2', 'CM1', 'CM2', '6e', '5e', '4e', '3e', '2de', '1re', 'Tle'];
  // numero_eleve : attribué par la base (AANNNNN, année scolaire d'inscription + rang), voir la migration 0005.
  for (const e of eleves) {
    const annees_ = e.profil === 'instrument' ? e.cycle : 0;
    e.id = await ins('personnes.eleve', {
      personne_id: e.personne.id,
      site_id: e.profil === 'eveil' && proba(0.5) ? siteNord : siteCentre,
      horaires_amenages: !e.adulte && e.cycle >= 4 && proba(0.3),
      etablissement_scolaire_id: e.adulte ? null : choisir(ecoles),
      niveau_scolaire: e.adulte ? null : NIVEAUX[Math.min(e.age - 5, NIVEAUX.length - 1)],
      date_premiere_inscription: `${Y - annees_}-09-0${entier(1, 9)}`,
      champs_perso: e.profil === 'instrument' && proba(0.4) ? { instrument_personnel: true } : {},
    });
    if (!e.adulte) {
      await ins('personnes.autorisation_annuelle', { personne_id: e.personne.id, annee_scolaire_id: annees.courante, type: 'droit_image', accordee: proba(0.85), date_reponse: `${Y}-09-${String(entier(2, 20)).padStart(2, '0')}` });
      if (e.age >= 11) await ins('personnes.autorisation_annuelle', { personne_id: e.personne.id, annee_scolaire_id: annees.courante, type: 'sortie_seul', accordee: proba(0.7), date_reponse: `${Y}-09-${String(entier(2, 20)).padStart(2, '0')}` });
    }
  }

  // Un élève (adolescent, instrument) a un accès à son espace : il ne voit que ses informations.
  const eleveConnecte = eleves.find((e) => !e.adulte && e.profil === 'instrument' && e.age >= 12) ?? eleves[0];
  await compte(email(eleveConnecte.personne.prenom, eleveConnecte.personne.nom, 'eleve-demo.test'), eleveConnecte.personne.id);

  // Pièces du dossier.
  const assurance = await ins('personnes.piece_requise', { annee_scolaire_id: annees.courante, libelle: 'Attestation d’assurance responsabilité civile', cible: 'personne' });
  const justifQF = await ins('personnes.piece_requise', { annee_scolaire_id: annees.courante, libelle: 'Justificatif de quotient familial', cible: 'foyer' });
  const validee = () => ({ statut: 'validee', valide_par: utilSecretariat, valide_le: instant(d(`${Y}-09-${String(entier(10, 28)).padStart(2, '0')}`), 11 * 60).toISOString() });
  for (const e of eleves.filter((x) => !x.adulte)) {
    if (proba(0.8)) await ins('personnes.piece_fournie', { piece_requise_id: assurance, personne_id: e.personne.id, date_expiration: `${Y + 1}-08-31`, ...(proba(0.85) ? validee() : { statut: 'recue' }) });
  }
  for (const [i, f] of foyers.entries()) {
    if (i === 1) await ins('personnes.piece_fournie', { piece_requise_id: justifQF, foyer_id: f.id, statut: 'refusee', motif_refus: 'Document de l’année précédente.' });
    else if (proba(0.85)) await ins('personnes.piece_fournie', { piece_requise_id: justifQF, foyer_id: f.id, ...validee() });
  }

  // Partenaires et prestataires.
  const partenaire = async (type: string, nom: string, contacts: number, avecFiche = false) => {
    const id = await ins('personnes.organisation_externe', { type, nom, ville: montreuil.nom, code_postal: montreuil.cp, email: `contact@${sansAccent(nom)}.test`, telephone: '01 98 76 54 32' });
    const personnes_: Personne[] = [];
    for (let i = 0; i < contacts; i++) {
      const sexe = proba(0.5) ? 'F' : 'M';
      const prenom = choisir(sexe === 'F' ? D.PRENOMS_ADULTES_F : D.PRENOMS_ADULTES_M);
      const nomC = choisir(D.NOMS);
      const fiche = avecFiche ? await personne({ nom: nomC, prenom, sexe, email: email(prenom, nomC) }) : null;
      if (fiche) personnes_.push(fiche);
      await ins('personnes.contact', { organisation_externe_id: id, personne_id: fiche?.id ?? null, nom: nomC, prenom, fonction: choisir(['Gérant', 'Responsable', 'Chargé de projets']), email: email(prenom, nomC) });
    }
    return { id, personnes: personnes_ };
  };
  const luthier = await partenaire('prestataire', 'Atelier de lutherie du Parc', 1);
  const accordeur = await partenaire('prestataire', 'Pianos et accords services', 1);
  await partenaire('etablissement_scolaire', 'Collège des Platanes', 1);
  const ensemble = await partenaire('partenaire', 'Ensemble vocal Les Voix d’Est', 1, true);
  const jures = await partenaire('partenaire', 'Réseau des conservatoires de l’Est', 2, true);

  // --- Pédagogie : départements, cursus, cycles, classes ---------------------------------------
  const departements: Record<string, string> = {};
  for (const dep of D.DEPARTEMENTS) {
    const premiere = D.DISCIPLINES.find((x) => x.departement === dep.code && professeurs.has(x.code));
    departements[dep.code] = await ins('pedagogie.departement', { code: dep.code, libelle: dep.libelle, discipline: dep.code === 'DANSE' ? 'danse' : 'musique', responsable_id: premiere ? professeurs.get(premiere.code)![0].enseignantId : null });
  }
  const cursus = {
    diplomant: await ins('pedagogie.cursus', { code: 'CURSUS', libelle: 'Cursus diplômant', diplomant: true }),
    parcours: await ins('pedagogie.cursus', { code: 'PARCOURS', libelle: 'Parcours personnalisé' }),
    eveil: await ins('pedagogie.cursus', { code: 'EVEIL', libelle: 'Éveil artistique' }),
    adultes: await ins('pedagogie.cursus', { code: 'ADULTES', libelle: 'Parcours adultes' }),
    cpes: await ins('pedagogie.cursus', { code: 'CPES', libelle: 'Classe préparatoire à l’enseignement supérieur', diplomant: true }),
  };
  // Le cycle préparatoire suit l'organisation supérieure : semestres, UE, EC et crédits ECTS.
  for (const [s, semestre] of ['S1', 'S2'].entries()) {
    const niveau = await ins('pedagogie.niveau', { cursus_id: cursus.cpes, code: semestre, libelle: `Semestre ${s + 1}`, ordre: s + 1 });
    const ue1 = await ins('pedagogie.unite_enseignement', { niveau_id: niveau, code: `UE${s + 1}1`, libelle: 'Pratique musicale', credits_ects: 18 });
    await ins('pedagogie.element_constitutif', { unite_enseignement_id: ue1, code: `EC${s + 1}11`, libelle: 'Instrument', credits_ects: 12, coefficient: 3 });
    await ins('pedagogie.element_constitutif', { unite_enseignement_id: ue1, code: `EC${s + 1}12`, libelle: 'Musique de chambre', credits_ects: 6, coefficient: 1 });
    const ue2 = await ins('pedagogie.unite_enseignement', { niveau_id: niveau, code: `UE${s + 1}2`, libelle: 'Culture musicale', credits_ects: 12 });
    await ins('pedagogie.element_constitutif', { unite_enseignement_id: ue2, code: `EC${s + 1}21`, libelle: 'Histoire de la musique', credits_ects: 6, coefficient: 1 });
    await ins('pedagogie.element_constitutif', { unite_enseignement_id: ue2, code: `EC${s + 1}22`, libelle: 'Analyse', credits_ects: 6, coefficient: 1 });
  }
  const cycles: string[] = [];
  for (const [i, c] of D.CYCLES.entries()) {
    cycles.push(await ins('pedagogie.cycle', { code: c.code, libelle: c.libelle, ordre: i + 1, duree_cours_minutes: c.duree, mode_passage: c.passage }));
  }
  for (let i = 0; i < cycles.length; i++) {
    await client.query('update pedagogie.cycle set cycle_suivant_reussite_id = $1, cycle_suivant_echec_id = $2 where id = $3', [
      cycles[i + 1] ?? null, D.CYCLES[i].passage === 'examen' ? cycles[i] : null, cycles[i],
    ]);
  }

  // Grilles d'évaluation.
  const modeleInstrument = await ins('suivi.modele_evaluation', { libelle: 'Évaluation instrumentale' });
  const modeleFM = await ins('suivi.modele_evaluation', { libelle: 'Évaluation de formation musicale' });
  const critere = (modele: string, libelle: string, type: string, ordre: number) =>
    ins('suivi.critere_evaluation', { modele_evaluation_id: modele, libelle, type_saisie: type, denominateur: type === 'note' ? 20 : null, ordre });
  const criteresInstrument = [
    { id: await critere(modeleInstrument, 'Technique', 'note', 1), type: 'note' },
    { id: await critere(modeleInstrument, 'Musicalité', 'note', 2), type: 'note' },
    { id: await critere(modeleInstrument, 'Investissement', 'appreciation', 3), type: 'appreciation' },
  ];
  const criteresFM = [
    { id: await critere(modeleFM, 'Lecture', 'note', 1), type: 'note' },
    { id: await critere(modeleFM, 'Écoute', 'note', 2), type: 'note' },
    { id: await critere(modeleFM, 'Rythme', 'lettre', 3), type: 'lettre' },
  ];

  const classes: Record<string, string> = {};
  for (const disc of D.DISCIPLINES) {
    classes[disc.code] = await ins('pedagogie.classe', {
      departement_id: departements[disc.departement], code: disc.code, libelle: disc.libelle, type_cours: disc.type,
      modele_evaluation_id: disc.type === 'individuel' ? modeleInstrument : disc.code === 'FM' ? modeleFM : null,
    });
    for (const prof of professeurs.get(disc.code) ?? []) {
      await ins('pedagogie.enseignant_discipline', { enseignant_id: prof.enseignantId, classe_id: classes[disc.code] });
    }
  }
  for (const e of eleves) {
    await client.query('update personnes.eleve set dominante_classe_id = $1, departement_id = (select departement_id from pedagogie.classe where id = $1) where id = $2', [
      classes[e.profil === 'eveil' ? 'EVE' : e.profil === 'danse' ? 'DCL' : e.instrument!.code], e.id,
    ]);
  }
  // Deux élèves de 3e cycle suivent le cycle préparatoire (CPES) : profil étudiant.
  const cpes = eleves.filter((e) => !e.adulte && e.cycle >= 7).slice(0, 2);
  for (const e of cpes) await ins('personnes.etudiant', { eleve_id: e.id, ine: `DEMO${chiffres(7)}`, numero_etudiant: `CPES-${chiffres(5)}`, regime: 'formation_initiale' });

  // --- Salles, équipements ------------------------------------------------------------------------
  type Genre = 'individuel' | 'collectif' | 'ensemble' | 'danse';
  const salles: { id: string; nom: string; site: string; genre: Genre; piano: boolean }[] = [];
  const salle = async (site: string, nom: string, genre: Genre, capacite: number, piano: boolean, louable = false, equipements: [string, number][] = []) => {
    const id = await ins('ressources.salle', { site_id: site, nom, capacite, surface_m2: capacite * 3, reservable: true, louable, localisation: genre === 'individuel' ? '1er étage' : 'Rez-de-chaussée' });
    // Les pianos sont créés plus loin, avec leur catégorie et leurs accords.
    for (const [libelle, quantite] of equipements.filter(([l]) => !l.startsWith('Piano'))) await ins('ressources.materiel', { site_id: site, salle_id: id, libelle, quantite });
    salles.push({ id, nom, site, genre, piano });
    return id;
  };
  for (let i = 1; i <= 6; i++) await salle(siteCentre, `Studio ${i}`, 'individuel', 4, i <= 3, false, [['Pupitre', 2], ...(i <= 3 ? [['Piano droit', 1] as [string, number]] : [])]);
  await salle(siteCentre, 'Salle de formation musicale A', 'collectif', 20, true, false, [['Piano droit', 1], ['Tableau blanc à portées', 1], ['Chaise', 20]]);
  await salle(siteCentre, 'Salle de formation musicale B', 'collectif', 18, true, false, [['Piano numérique', 1], ['Chaise', 18]]);
  const auditorium = await salle(siteCentre, 'Auditorium', 'ensemble', 120, true, true, [['Piano à queue', 1], ['Pupitre', 40], ['Système de sonorisation', 1]]);
  await salle(siteCentre, 'Salle de danse', 'danse', 25, false, false, [['Barre murale (mètres)', 18], ['Miroir', 6]]);
  await salle(siteNord, 'Studio Nord 1', 'individuel', 4, true, false, [['Piano droit', 1]]);
  const polyvalente = await salle(siteNord, 'Salle polyvalente', 'collectif', 30, false, true, [['Chaise', 30]]);

  // --- Planning : cours réguliers --------------------------------------------------------------
  const occupe = new Map<string, Creneau[]>(); // salle, professeur ou élève → créneaux pris
  const libre = (cle: string, c: Creneau) => !(occupe.get(cle) ?? []).some((x) => x.jour === c.jour && x.debut < c.fin && c.debut < x.fin);
  const prendre = (cle: string, c: Creneau) => occupe.set(cle, [...(occupe.get(cle) ?? []), c]);
  const cleEleve = (e: Eleve) => `eleve:${e.id}`;
  const dureePassage = (e: Eleve) => D.CYCLES[e.cycle].duree;
  // L'auditorium garde le samedi après-midi libre toute l'année : examens de juin, auditions, concerts.
  prendre(auditorium, { jour: 6, debut: 14 * 60, fin: 18 * 60 });

  /** Ordre de passage d'un cours individuel : à chaque instant, le premier élève libre pour tout son passage. */
  function ordonner(groupe: Eleve[], c: Creneau): Map<Eleve, number> | null {
    const passages = new Map<Eleve, number>();
    const reste = [...groupe];
    for (let t = c.debut; reste.length; ) {
      const i = reste.findIndex((e) => libre(cleEleve(e), { jour: c.jour, debut: t, fin: t + dureePassage(e) }));
      if (i < 0) return null;
      const [e] = reste.splice(i, 1);
      passages.set(e, t);
      t += dureePassage(e);
    }
    return passages;
  }
  /**
   * Premier créneau où la salle, le professeur et chaque élève sont libres : tout le cours pour
   * un cours collectif, son passage pour un cours individuel. Jours dans un ordre propre au cours.
   */
  function placer(sallesPossibles: typeof salles, profCle: string, duree: number, jours: number[], quoi: string, groupe: Eleve[], individuel: boolean) {
    for (const jour of jours) {
      for (const [ouverture, fermeture] of FENETRES[jour]) {
        for (let debut = ouverture; debut + duree <= fermeture; debut += 30) {
          const c = { jour, debut, fin: debut + duree };
          if (!libre(profCle, c)) continue;
          const passages = individuel ? ordonner(groupe, c) : groupe.every((e) => libre(cleEleve(e), c)) ? new Map(groupe.map((e) => [e, c.debut])) : null;
          const s = passages && sallesPossibles.find((x) => libre(x.id, c));
          if (!passages || !s) continue;
          prendre(s.id, c);
          prendre(profCle, c);
          for (const e of groupe) prendre(cleEleve(e), individuel ? { jour, debut: passages.get(e)!, fin: passages.get(e)! + dureePassage(e) } : c);
          return { salleId: s.id, c, passages };
        }
      }
    }
    throw new Error(`Aucun créneau libre de ${duree} minutes pour « ${quoi} » (salle, professeur ou élèves) : réduisez --familles.`);
  }
  const sallesDe = (genre: Genre, piano = false) => salles.filter((s) => s.genre === genre && (!piano || s.piano));
  interface CoursPlan { id: string; classe: string; c: Creneau; salleId: string; profId: string; places: { eleve: Eleve; heure?: number; duree?: number; cycleId?: string }[] }
  const coursPlan: CoursPlan[] = [];
  const nomProf = (p: Personne) => `${p.sexe === 'F' ? 'Mme' : 'M.'} ${p.nom}`;
  /** Crée le cours au premier créneau possible et y inscrit le groupe (cycle noté pour l'instrument et la FM). */
  const nouveauCours = async (disc: string, libelle: string, prof: { enseignantId: string; personne: Personne }, sallesPossibles: typeof salles, duree: number, jours: number[], groupe: Eleve[], cycleNote = false) => {
    const individuel = D.DISCIPLINES.find((x) => x.code === disc)!.type === 'individuel';
    const { salleId, c, passages } = placer(sallesPossibles, prof.enseignantId, duree, jours, libelle, groupe, individuel);
    const s = salles.find((x) => x.id === salleId)!;
    const id = await ins('pedagogie.cours', {
      annee_scolaire_id: annees.courante, classe_id: classes[disc], site_id: s.site, enseignant_id: prof.enseignantId, salle_id: salleId,
      libelle, jour_semaine: c.jour, heure_debut: hhmm(c.debut), heure_fin: hhmm(c.fin), capacite: groupe.length, marge: disc === 'FM' ? 2 : 0,
    });
    const plan: CoursPlan = { id, classe: disc, c, salleId, profId: prof.enseignantId, places: [] };
    for (const e of [...groupe].sort((a, b) => passages.get(a)! - passages.get(b)!)) {
      plan.places.push(individuel
        ? { eleve: e, heure: passages.get(e)!, duree: dureePassage(e), cycleId: cycles[e.cycle] }
        : { eleve: e, cycleId: cycleNote ? cycles[e.cycle] : undefined });
    }
    coursPlan.push(plan);
    return plan;
  };

  // Ordre de placement : du plus contraint au plus souple. Les ensembles n'ont qu'une salle et
  // un jour ; les cours collectifs doivent trouver un moment où tout le groupe est libre ; les
  // cours individuels s'ajustent en dernier, élève par élève.
  const orchestre = eleves.filter((e) => e.profil === 'instrument' && !e.adulte && e.cycle >= 2 && ['CORDES', 'VENTS'].includes(e.instrument!.departement));
  if (orchestre.length) await nouveauCours('ORC', 'Orchestre des élèves', professeurs.get('ORC')![0], [salles.find((s) => s.id === auditorium)!], 120, [6], orchestre);
  const chorale = eleves.filter((e) => e.profil === 'instrument' && !e.adulte && e.cycle <= 1 && proba(0.5));
  if (chorale.length) await nouveauCours('CHO', 'Chorale des enfants', professeurs.get('CHO')![0], [salles.find((s) => s.id === auditorium)!, ...sallesDe('collectif')], 60, [3, 6], chorale);

  // Formation musicale : un groupe par cycle (16 élèves au plus), pour les jeunes du cursus.
  const fmProfs = professeurs.get('FM')!;
  const enFM = eleves.filter((e) => e.profil === 'instrument' && !e.adulte);
  let rotation = 0;
  for (const [i, cyc] of D.CYCLES.entries()) {
    const groupe = enFM.filter((e) => e.cycle === i);
    for (let k = 0; k < groupe.length; k += 16) {
      const lettre = groupe.length > 16 ? ` ${String.fromCharCode(65 + k / 16)}` : '';
      await nouveauCours('FM', `FM ${cyc.code}${lettre}`, fmProfs[rotation++ % fmProfs.length], sallesDe('collectif').filter((s) => s.site === siteCentre), i < 4 ? 60 : 90, [3, 6, 1, 2, 4], groupe.slice(k, k + 16), true);
    }
  }
  // Éveil musical : groupes de 12, mercredi et samedi, sur les deux sites.
  const eveil = eleves.filter((e) => e.profil === 'eveil');
  for (let k = 0; k < eveil.length; k += 12) {
    await nouveauCours('EVE', `Éveil musical ${k / 12 + 1}`, professeurs.get('EVE')![0], sallesDe('collectif'), 45, [3, 6], eveil.slice(k, k + 12));
  }
  // Danse : trois groupes d'âge.
  const danse = eleves.filter((e) => e.profil === 'danse');
  for (const [libelle, min, max] of [['Danse classique — 7-9 ans', 0, 9], ['Danse classique — 10-13 ans', 10, 13], ['Danse classique — 14 ans et plus', 14, 99]] as const) {
    const groupe = danse.filter((e) => e.age >= min && e.age <= max);
    if (groupe.length) await nouveauCours('DCL', libelle, professeurs.get('DCL')![0], sallesDe('danse'), 75, [3, 1, 4, 6], groupe);
  }
  // Cours individuels : chaque professeur reçoit ses élèves par plages de 4 heures au plus.
  for (const disc of instruments) {
    const profs = professeurs.get(disc.code)!;
    const sesEleves = eleves.filter((e) => e.profil === 'instrument' && e.instrument!.code === disc.code).sort((a, b) => a.cycle - b.cycle);
    const parProf = profs.map(() => [] as Eleve[]);
    sesEleves.forEach((e, i) => parProf[i % profs.length].push(e));
    for (const [p, groupe] of parProf.entries()) {
      const reste = [...groupe];
      while (reste.length) {
        const bloc: Eleve[] = [];
        let duree = 0;
        while (reste.length && duree + dureePassage(reste[0]) <= 240) {
          duree += dureePassage(reste[0]);
          bloc.push(reste.shift()!);
        }
        const prof = profs[p];
        const possibles = disc.code === 'PNO' ? sallesDe('individuel', true) : melanger(sallesDe('individuel'));
        // Le jour et l'heure s'ajoutent d'eux-mêmes au libellé affiché (catalogue de l'API).
        await nouveauCours(disc.code, `${disc.libelle} — ${nomProf(prof.personne)}`, prof, possibles, duree, melanger([1, 2, 3, 4, 5, 6]), bloc);
      }
    }
  }
  // --- Inscriptions -------------------------------------------------------------------------------
  const RENTREE = PERIODES[0][0];
  const demissionnaire = eleves.find((e) => !e.adulte && e.profil === 'instrument' && e.cycle <= 2 && e.foyer.paiement !== 'impaye');
  const dateDemission = `${Y}-11-15`;
  const avecDemission = demissionnaire && d(dateDemission) <= AUJ;
  if (avecDemission) demissionnaire.demission = true;
  for (const e of eleves) {
    const anciennete = e.profil === 'instrument' ? e.cycle : 0;
    e.inscriptionId = await ins('pedagogie.inscription', {
      eleve_id: e.id, annee_scolaire_id: annees.courante, foyer_id: e.foyer.id,
      cursus_id: e.adulte ? cursus.adultes : e.profil === 'eveil' ? cursus.eveil : cpes.includes(e) ? cursus.cpes : e.profil === 'instrument' && proba(0.75) ? cursus.diplomant : cursus.parcours,
      site_id: siteCentre, statut: e.demission ? 'demission' : anciennete > 0 ? 'reinscrit' : 'inscrit',
      dossier_complet: proba(0.85), date_inscription: `${Y}-0${entier(6, 8)}-${String(entier(1, 28)).padStart(2, '0')}`,
      date_sortie: e.demission ? dateDemission : null,
    });
  }
  const inscriptionsCours: { id: string; eleve: Eleve; cours: CoursPlan }[] = [];
  for (const cours of coursPlan) {
    for (const place of cours.places) {
      const id = await ins('pedagogie.inscription_cours', {
        inscription_id: place.eleve.inscriptionId, cours_id: cours.id, cycle_id: place.cycleId ?? null,
        heure_passage: place.heure !== undefined ? hhmm(place.heure) : null, duree_minutes: place.duree ?? null,
        date_entree: RENTREE, date_sortie: place.eleve.demission ? dateDemission : null,
      });
      inscriptionsCours.push({ id, eleve: place.eleve, cours });
    }
  }

  // --- Séances : chaque semaine des périodes d'activité, hors jours fermés ---------------------
  const seancesPassees = new Map<string, { id: string; jour: Date }[]>(); // cours → séances réalisées
  for (const cours of coursPlan) {
    for (const [debut, fin] of PERIODES) {
      for (let jour = d(debut); jour <= d(fin); jour = plus(jour, 1)) {
        if (jourSemaine(jour) !== cours.c.jour || joursFermes.has(iso(jour))) continue;
        const fini = instant(jour, cours.c.fin) < maintenant;
        const annulee = fini && proba(0.015);
        const id = await ins('pedagogie.seance', {
          cours_id: cours.id, type: 'cours', salle_id: cours.salleId, enseignant_id: cours.profId,
          debut: `${iso(jour)} ${hhmm(cours.c.debut)}`, fin: `${iso(jour)} ${hhmm(cours.c.fin)}`,
          statut: annulee ? 'annulee' : fini ? 'realisee' : 'prevue', motif_annulation: annulee ? 'Absence de l’enseignant' : null,
        });
        if (fini && !annulee) seancesPassees.set(cours.id, [...(seancesPassees.get(cours.id) ?? []), { id, jour }]);
      }
    }
  }
  // Événements hors cours : concerts (auditorium, vendredi soir), réunion pédagogique, location.
  const vendredi = (x: Date) => plus(x, (5 - jourSemaine(x) + 7) % 7);
  const concerts: [Date, string][] = [[vendredi(d(`${Y}-12-11`)), 'Concert de Noël des élèves'], [vendredi(d(`${Y + 1}-06-11`)), 'Concert de fin d’année']];
  for (const [jour, libelle] of concerts) {
    await ins('pedagogie.seance', { type: 'evenement', libelle, salle_id: auditorium, debut: `${iso(jour)} 20:30`, fin: `${iso(jour)} 22:00`, statut: instant(jour, 22 * 60) < maintenant ? 'realisee' : 'prevue' });
  }
  const reunion = plus(d(`${Y}-09-01`), 0);
  await ins('pedagogie.seance', { type: 'reunion', libelle: 'Réunion pédagogique de rentrée', salle_id: sallesDe('collectif')[0].id, debut: `${iso(reunion)} 10:00`, fin: `${iso(reunion)} 12:00`, statut: 'realisee' });

  // --- Suivi : absences, évaluations, bulletins, répertoire ----------------------------------------
  for (const ic of inscriptionsCours) {
    for (const s of seancesPassees.get(ic.cours.id) ?? []) {
      if (ic.eleve.demission && iso(s.jour) > dateDemission) continue;
      const tirage = hasard();
      if (tirage < 0.035) {
        const justifiee = proba(0.6);
        await ins('suivi.absence', {
          inscription_cours_id: ic.id, seance_id: s.id, validee_le: instant(s.jour, 21 * 60).toISOString(), justifiee, motif_id: justifiee ? choisir(Object.values(motifs)) : null,
          saisie_par: utilSecretariat, notifiee_le: justifiee ? null : instant(s.jour, 21 * 60).toISOString(),
        });
      } else if (tirage < 0.05) {
        await ins('suivi.absence', { inscription_cours_id: ic.id, seance_id: s.id, validee_le: instant(s.jour, 21 * 60).toISOString(), justifiee: true, retard_minutes: choisir([5, 10, 15]), saisie_par: utilSecretariat });
      }
    }
  }
  const TRIMESTRES = [['Trimestre 1', `${Y}-12-05`], ['Trimestre 2', `${Y + 1}-03-20`], ['Trimestre 3', `${Y + 1}-06-12`]].filter(([, date]) => d(date) <= AUJ);
  const APPRECIATIONS = ['Très bon trimestre, travail régulier.', 'Des progrès nets, à poursuivre.', 'Bonne implication en cours.', 'Travail personnel à renforcer.', 'Élève sérieux et motivé.'];
  for (const ic of inscriptionsCours.filter((x) => !x.eleve.demission)) {
    const criteres = ic.cours.classe === 'FM' ? criteresFM : D.DISCIPLINES.find((x) => x.code === ic.cours.classe)!.type === 'individuel' ? criteresInstrument : null;
    if (!criteres) continue;
    const niveau = entier(10, 18);
    for (const [periode, date] of TRIMESTRES) {
      for (const c of criteres) {
        await ins('suivi.evaluation', {
          inscription_cours_id: ic.id, critere_evaluation_id: c.id, periode, date_evaluation: date,
          note: c.type === 'note' ? Math.min(20, Math.max(6, niveau + entier(-2, 2))) : null,
          valeur_texte: c.type === 'lettre' ? choisir(['A', 'B', 'B', 'C']) : null,
          appreciation: c.type === 'appreciation' ? choisir(APPRECIATIONS) : null,
        });
      }
    }
    if (criteres === criteresInstrument) {
      for (const [k, [titre, compositeur]] of melanger([...D.MORCEAUX_REPERTOIRE]).slice(0, entier(1, 3)).entries()) {
        await ins('suivi.repertoire', { inscription_cours_id: ic.id, titre, compositeur, duree_secondes: entier(60, 300), date_execution: k === 0 && concerts[0][0] <= AUJ ? iso(concerts[0][0]) : null });
      }
    }
  }
  for (const e of eleves.filter((x) => !x.demission)) {
    for (const [periode, date] of TRIMESTRES) {
      await ins('suivi.bulletin', { inscription_id: e.inscriptionId, periode, publie_le: instant(plus(d(date), 7), 9 * 60) < maintenant ? instant(plus(d(date), 7), 9 * 60).toISOString() : null });
    }
  }

  // Diplôme, unités de valeur, examens de fin de cycle (en juin, à venir).
  const cem = await ins('suivi.diplome', { cursus_id: cursus.diplomant, code: 'CEM', libelle: 'Certificat d’études musicales' });
  const uvs = {
    instrument: await ins('suivi.uv', { diplome_id: cem, code: 'UV-INST', libelle: 'Pratique instrumentale' }),
    fm: await ins('suivi.uv', { diplome_id: cem, code: 'UV-FM', libelle: 'Formation musicale' }),
    collectif: await ins('suivi.uv', { diplome_id: cem, code: 'UV-PC', libelle: 'Pratique collective' }),
  };
  for (const e of eleves.filter((x) => x.profil === 'instrument' && x.cycle >= 7)) {
    await ins('suivi.uv_acquise', { eleve_id: e.id, uv_id: uvs.fm, annee_scolaire_id: annees.precedente, date_obtention: `${Y}-06-${entier(10, 25)}`, mention: choisir(['Très bien', 'Bien', 'Assez bien']) });
  }
  const examen = await ins('suivi.examen', { annee_scolaire_id: annees.courante, libelle: `Examens de fin de cycle ${Y}-${Y + 1}`, type: 'fin_cycle', diplome_id: cem, date_debut: `${Y + 1}-06-05`, date_fin: `${Y + 1}-06-20` });
  const samediExamen = plus(d(`${Y + 1}-06-05`), (6 - jourSemaine(d(`${Y + 1}-06-05`)) + 7) % 7);
  let heureExamen = 14 * 60;
  let jourExamen = samediExamen;
  for (const disc of instruments) {
    const candidats = eleves.filter((e) => e.profil === 'instrument' && e.instrument!.code === disc.code && D.CYCLES[e.cycle].passage === 'examen' && !e.demission);
    if (!candidats.length) continue;
    const duree = 15 * candidats.length;
    if (heureExamen + duree > 18 * 60) {
      jourExamen = plus(jourExamen, 7);
      heureExamen = 14 * 60;
    }
    const jourEp = jourExamen;
    const seance = await ins('pedagogie.seance', { type: 'examen', libelle: `Examen de ${disc.libelle.toLowerCase()}`, salle_id: auditorium, debut: `${iso(jourEp)} ${hhmm(heureExamen)}`, fin: `${iso(jourEp)} ${hhmm(heureExamen + duree)}`, statut: 'prevue' });
    const epreuve = await ins('suivi.epreuve', { examen_id: examen, classe_id: classes[disc.code], cycle_id: cycles[candidats[0].cycle], uv_id: uvs.instrument, libelle: `Fin de cycle — ${disc.libelle}`, seance_id: seance, duree_passage_minutes: 15 });
    await ins('suivi.jury', { epreuve_id: epreuve, personne_id: direction.id, role: 'president' });
    for (const jure of jures.personnes) await ins('suivi.jury', { epreuve_id: epreuve, personne_id: jure.id, role: 'membre', indemnite: 80 });
    for (const [k, e] of candidats.entries()) {
      const [titre, compositeur] = choisir(D.MORCEAUX_REPERTOIRE);
      await ins('suivi.candidature', {
        epreuve_id: epreuve, eleve_id: e.id, ordre_passage: k + 1,
        heure_convocation: instant(jourEp, heureExamen + 15 * k - 15).toISOString(), morceaux: [{ titre, compositeur }],
      });
    }
    heureExamen += duree + 15;
  }

  // --- Ressources : parc instrumental, prêts, entretiens -----------------------------------------
  let inventaire = 0;
  const materiel = async (libelle: string, categorie: string, valeur: number, extra: Record<string, unknown> = {}) => {
    inventaire++;
    return ins('ressources.materiel', {
      libelle, categorie_id: categories[categorie], numero_inventaire: `INV-${String(inventaire).padStart(4, '0')}`,
      code_barres: `MAT${String(inventaire).padStart(6, '0')}`, valeur_achat: valeur, date_achat: `${entier(2012, Y - 1)}-0${entier(1, 9)}-15`,
      site_id: siteCentre, etat: 'bon', ...extra,
    });
  };
  const parc: { id: string; libelle: string; discipline: string }[] = [];
  const TAILLES: Record<string, string[]> = { VLN: ['1/4', '1/2', '3/4', '4/4'], ALT: ['36 cm', '38 cm'], VLC: ['1/2', '3/4'], FLT: [''], CLA: [''], SAX: ['alto'], TPT: [''] };
  for (const disc of instruments.filter((x) => x.parc)) {
    for (const taille of TAILLES[disc.code]) {
      for (let k = 0; k < (disc.code === 'VLN' ? 2 : 1); k++) {
        const libelle = `${disc.libelle}${taille ? ` ${taille}` : ''}${k ? ` n° ${k + 1}` : ''}`;
        parc.push({ id: await materiel(libelle, disc.parc!, entier(300, 1500), { louable: true, empruntable: true, marque: choisir(['Atelier Durand', 'Maison Lebrun', 'Facture Morel']) }), libelle, discipline: disc.code });
      }
    }
  }
  const enPanne = await materiel('Violoncelle 4/4 d’étude', 'cordes', 1800, { etat: 'a_reparer', louable: true, empruntable: true });
  await materiel('Trombone ténor', 'vents', 900, { etat: 'hors_service' });
  const pianos: string[] = [];
  for (const s of salles.filter((x) => x.piano)) {
    pianos.push(await materiel(s.nom === 'Auditorium' ? 'Piano à queue' : 'Piano droit', 'claviers', s.nom === 'Auditorium' ? 45000 : 6000, { salle_id: s.id, site_id: s.site }));
  }
  await materiel('Batterie acoustique', 'percussions', 2500, { salle_id: salles.find((s) => s.nom === 'Studio 6')!.id });
  await materiel('Console de mixage', 'sono', 1200, { salle_id: auditorium, empruntable: true });

  // Locations d'instruments aux débutants (facturées), tant qu'il reste un instrument adapté.
  interface Location { materielId: string; libelle: string; eleve: Eleve }
  const locations = new Map<string, Location[]>(); // foyer → locations
  const disponibles = [...parc];
  for (const e of eleves.filter((x) => x.profil === 'instrument' && !x.adulte && x.cycle <= 1 && x.instrument!.parc && proba(0.6))) {
    const i = disponibles.findIndex((m) => m.discipline === e.instrument!.code);
    if (i < 0) continue;
    const [m] = disponibles.splice(i, 1);
    locations.set(e.foyer.id, [...(locations.get(e.foyer.id) ?? []), { materielId: m.id, libelle: m.libelle, eleve: e }]);
  }
  // Entretiens et interventions.
  for (const pianoId of pianos) {
    const fait = await ins('ressources.maintenance', { materiel_id: pianoId, libelle: 'Accord annuel', periodicite_mois: 12, date_prevue: `${Y}-10-15`, realisee: d(`${Y}-10-15`) <= AUJ });
    const passage = `${Y}-10-1${entier(5, 9)}`;
    if (d(`${Y}-10-15`) <= AUJ) await ins('ressources.prestation', { maintenance_id: fait, materiel_id: pianoId, prestataire_id: accordeur.id, date_intervention: passage, date_realisation: d(passage) <= AUJ ? passage : null, description: 'Accord et réglage de la mécanique', cout: 110 });
    await ins('ressources.maintenance', { materiel_id: pianoId, libelle: 'Accord annuel', periodicite_mois: 12, date_prevue: `${Y + 1}-10-15` });
  }
  await ins('ressources.maintenance', { materiel_id: enPanne, libelle: 'Recollage de la table et changement de chevalet', date_prevue: iso(plus(AUJ, 20)) });
  await ins('ressources.prestation', { materiel_id: enPanne, prestataire_id: luthier.id, date_intervention: iso(plus(AUJ, -10)), date_realisation: iso(plus(AUJ, -10)), description: 'Diagnostic : fissure de la table', cout: 45 });
  await ins('ressources.maintenance', { salle_id: auditorium, libelle: 'Vérification du système de sonorisation', periodicite_mois: 6, date_prevue: `${Y + 1}-01-20` });
  // Prêt de la salle polyvalente à un partenaire (réservable) et location de l'auditorium (louable).
  const chef = ensemble.personnes[0];
  await ins('ressources.pret', { salle_id: polyvalente, emprunteur_id: chef.id, type: 'pret', date_debut: `${Y}-10-03`, date_fin_prevue: `${Y}-10-03`, date_retour: d(`${Y}-10-03`) <= AUJ ? `${Y}-10-03` : null });
  const jourLocation = plus(d(`${Y + 1}-03-14`), (7 - jourSemaine(d(`${Y + 1}-03-14`))) % 7); // un dimanche
  await ins('ressources.pret', { salle_id: auditorium, emprunteur_id: chef.id, type: 'location', date_debut: iso(jourLocation), date_fin_prevue: iso(jourLocation), caution: 500 });
  await ins('pedagogie.seance', { type: 'location_salle', libelle: 'Concert de l’Ensemble vocal Les Voix d’Est', salle_id: auditorium, debut: `${iso(jourLocation)} 15:00`, fin: `${iso(jourLocation)} 18:00`, statut: 'prevue' });

  // --- Médiathèque ----------------------------------------------------------------------------------
  const artistes = new Map<string, string>();
  for (const c of D.COMPOSITEURS) artistes.set(c.nom, await ins('ressources.artiste', { nom: c.nom, prenom: c.prenom, dates: c.dates }));
  const exemplaires: string[] = [];
  let codeMedia = 0;
  const notice = async (titre: string, type: string, extra: Record<string, unknown>, nbExemplaires: number) => {
    const id = await ins('ressources.notice_media', { titre, type, editeur: 'Éditions de démonstration', annee_edition: entier(1985, Y - 1), cote: `${type.slice(0, 3).toUpperCase()}-${String(++codeMedia).padStart(3, '0')}`, ...extra });
    for (let k = 0; k < nbExemplaires; k++) {
      exemplaires.push(await ins('ressources.exemplaire', { notice_media_id: id, site_id: siteCentre, code_barres: `MED${String(exemplaires.length + 1).padStart(6, '0')}` }));
    }
    return id;
  };
  for (const c of D.COMPOSITEURS) {
    for (const [titre, disc] of c.oeuvres) {
      const n = await notice(titre, 'partition', { formation: D.DISCIPLINES.find((x) => x.code === disc)?.libelle, niveau: choisir(['1er cycle', '2e cycle', '3e cycle']) }, entier(1, 3));
      await ins('ressources.notice_artiste', { notice_media_id: n, artiste_id: artistes.get(c.nom), role: 'compositeur' });
    }
  }
  for (const o of D.OUVRAGES) await notice(o.titre, o.type, { niveau: o.niveau, formation: o.formation }, entier(1, 2));
  // Un exemplaire perdu, un exemplaire de consultation sur place.
  await client.query(`update ressources.exemplaire set etat = 'perdu' where id = $1`, [exemplaires[1]]);
  await client.query(`update ressources.exemplaire set empruntable = false where id = $1`, [exemplaires[2]]);
  // Emprunts : rendus, en cours, en retard (un seul emprunt ouvert par exemplaire).
  const lecteurs = eleves.filter((e) => e.profil === 'instrument');
  for (const [k, ex] of exemplaires.entries()) {
    if (k === 1 || k === 2 || !proba(0.7)) continue;
    const debut1 = plus(d(RENTREE), entier(0, 30));
    if (debut1 > AUJ) continue;
    const retour1 = plus(debut1, entier(7, 28));
    const rendu = retour1 <= AUJ;
    await ins('ressources.emprunt_media', { exemplaire_id: ex, emprunteur_id: choisir(lecteurs).personne.id, date_emprunt: iso(debut1), date_retour_prevue: iso(plus(debut1, 21)), date_retour: rendu ? iso(retour1) : null, relances: 0 });
    const debut2 = plus(AUJ, -entier(3, 26)); // prêt de 21 jours : environ un emprunt en cours sur cinq est en retard
    if (rendu && proba(0.6) && debut2 > retour1) {
      const prevu = plus(debut2, 21);
      await ins('ressources.emprunt_media', { exemplaire_id: ex, emprunteur_id: choisir(lecteurs).personne.id, date_emprunt: iso(debut2), date_retour_prevue: iso(prevu), relances: prevu < AUJ ? 1 : 0 });
    }
  }

  // --- Finance : exercices, tarifs, factures, échéances, règlements --------------------------------
  const exercices: Record<number, string> = {};
  for (const annee of [Y, Y + 1]) exercices[annee] = await ins('finance.exercice_comptable', { libelle: String(annee), date_debut: `${annee}-01-01`, date_fin: `${annee}-12-31` });
  const exerciceCourant = exercices[AUJ.getUTCFullYear()];
  const comptesImput = {
    cotisation: await ins('finance.compte_imputation', { code: '7062', libelle: 'Cotisations des élèves' }),
    location: await ins('finance.compte_imputation', { code: '7083', libelle: 'Locations d’instruments' }),
    adhesion: await ins('finance.compte_imputation', { code: '756', libelle: 'Adhésions' }),
  };
  const MONTANTS = { COMMUNE: [180, 260, 340], VOISINES: [240, 330, 420], EXTERIEUR: [360, 450, 540] } as const;
  const tarif = async (code: string, libelle: string, extra: Record<string, unknown>) => ins('finance.tarif', { annee_scolaire_id: annees.courante, code, libelle, ...extra });
  const tCursus = await tarif('CURSUS', 'Cursus instrument et formation musicale', { cible: 'eleve', mode_calcul: 'zone_et_tranche', compte_imputation_id: comptesImput.cotisation });
  const prixCursus = new Map<string, number>(); // zone|tranche → montant
  for (const z of D.ZONES) {
    for (const [i, t] of TRANCHES.entries()) {
      const montant = MONTANTS[z.code][i];
      await ins('finance.montant_tarif', { tarif_id: tCursus, zone_tarif_id: zones[z.code], tranche_qf_id: tranches[t.code], montant });
      prixCursus.set(`${zones[z.code]}|${tranches[t.code]}`, montant);
    }
  }
  const tAdulte = await tarif('ADULTE', 'Parcours adultes', { cible: 'eleve', mode_calcul: 'zone', compte_imputation_id: comptesImput.cotisation });
  const prixAdulte = new Map<string, number>();
  for (const z of D.ZONES) {
    const montant = MONTANTS[z.code][2] + 60;
    await ins('finance.montant_tarif', { tarif_id: tAdulte, zone_tarif_id: zones[z.code], montant });
    prixAdulte.set(zones[z.code], montant);
  }
  const tEveil = await tarif('EVEIL', 'Éveil musical', { cible: 'eleve', mode_calcul: 'fixe', montant_base: 120, classe_id: classes.EVE, compte_imputation_id: comptesImput.cotisation });
  const tDanse = await tarif('DANSE', 'Danse classique', { cible: 'eleve', mode_calcul: 'tranche_qf', classe_id: classes.DCL, compte_imputation_id: comptesImput.cotisation });
  const prixDanse = new Map<string, number>();
  for (const [i, t] of TRANCHES.entries()) {
    await ins('finance.montant_tarif', { tarif_id: tDanse, tranche_qf_id: tranches[t.code], montant: [150, 200, 250][i] });
    prixDanse.set(tranches[t.code], [150, 200, 250][i]);
  }
  const tAdhesion = await tarif('ADHESION', 'Adhésion annuelle à l’association', { cible: 'foyer', nature: 'adhesion', mode_calcul: 'fixe', montant_base: 20, compte_imputation_id: comptesImput.adhesion });
  const tLocation = await tarif('LOCATION', 'Location d’instrument (année)', { cible: 'eleve', nature: 'location', mode_calcul: 'fixe', montant_base: 90, compte_imputation_id: comptesImput.location });
  const reductions = {
    2: { id: await ins('finance.reduction', { annee_scolaire_id: annees.courante, code: 'FRATRIE2', libelle: 'Réduction 2e enfant', type: 'pourcentage', valeur: 10, rang_enfant_min: 2, cumulable: false }), taux: 0.1 },
    3: { id: await ins('finance.reduction', { annee_scolaire_id: annees.courante, code: 'FRATRIE3', libelle: 'Réduction à partir du 3e enfant', type: 'pourcentage', valeur: 20, rang_enfant_min: 3, cumulable: false }), taux: 0.2 },
  };

  let rum = 0;
  let prelevementsAVenir = 0;
  let datePrelevement: Date | null = null;
  const facturesEmises: string[] = [];
  for (const f of foyers) {
    const sesEleves = eleves.filter((e) => e.foyer === f);
    if (!sesEleves.length) continue;
    const factureId = await ins('finance.facture', {
      foyer_id: f.id, exercice_comptable_id: exerciceCourant, annee_scolaire_id: annees.courante, nature: 'cotisation',
      date_limite_paiement: iso(plus(AUJ, 30)), commentaire: `Cotisations ${Y}-${Y + 1}`,
    });
    let ordre = 0;
    const ligne = async (libelle: string, prix: number, tarifAttribue: string, compteId: string, inscriptionId?: string) =>
      ins('finance.ligne_facture', { facture_id: factureId, ordre: ++ordre, libelle, prix_unitaire: euros(prix), tarif_attribue_id: tarifAttribue, compte_imputation_id: compteId, inscription_id: inscriptionId ?? null });
    const adh = await ins('finance.tarif_attribue', { foyer_id: f.id, tarif_id: tAdhesion });
    await ligne('Adhésion annuelle', 20, adh, comptesImput.adhesion);
    // Les enfants sont rangés du plus âgé au plus jeune : la réduction s'applique aux suivants.
    const enfants = sesEleves.filter((e) => !e.adulte);
    for (const e of sesEleves) {
      const [tarifId, prix] = e.adulte ? [tAdulte, prixAdulte.get(f.zoneId)!]
        : e.profil === 'eveil' ? [tEveil, 120]
        : e.profil === 'danse' ? [tDanse, prixDanse.get(f.trancheId)!]
        : [tCursus, prixCursus.get(`${f.zoneId}|${f.trancheId}`)!];
      const ta = await ins('finance.tarif_attribue', { inscription_id: e.inscriptionId, tarif_id: tarifId });
      await ligne(`${e.adulte ? 'Parcours adultes' : e.profil === 'eveil' ? 'Éveil musical' : e.profil === 'danse' ? 'Danse classique' : `Cursus ${e.instrument!.libelle.toLowerCase()} et FM`} — ${e.personne.prenom}`, prix, ta, comptesImput.cotisation, e.inscriptionId);
      const rang = enfants.indexOf(e) + 1;
      const reduc = rang >= 3 ? reductions[3] : rang === 2 ? reductions[2] : null;
      if (reduc) {
        const tr = await ins('finance.tarif_attribue', { inscription_id: e.inscriptionId, reduction_id: reduc.id });
        await ligne(`Réduction fratrie (${rang}e enfant) — ${e.personne.prenom}`, -euros(prix * reduc.taux), tr, comptesImput.cotisation, e.inscriptionId);
      }
    }
    for (const loc of locations.get(f.id) ?? []) {
      const ta = await ins('finance.tarif_attribue', { inscription_id: loc.eleve.inscriptionId, tarif_id: tLocation });
      await ligne(`Location d’instrument : ${loc.libelle}`, 90, ta, comptesImput.location, loc.eleve.inscriptionId);
      await ins('ressources.pret', {
        materiel_id: loc.materielId, emprunteur_id: f.responsables[0].id, type: 'location', date_debut: RENTREE,
        date_fin_prevue: `${Y + 1}-06-30`, caution: 150, etat_depart: 'Bon état, étui et archet fournis', facture_id: factureId,
      });
    }
    const numeroFacture = (await client.query('select finance.emettre_facture($1) as numero', [factureId])).rows[0].numero as string;
    facturesEmises.push(numeroFacture);
    const total = Number((await client.query('select montant_total from finance.facture where id = $1', [factureId])).rows[0].montant_total);

    // Échéancier : n mensualités à partir du mois prochain (la dernière absorbe les centimes).
    const echeances: { id: string; montant: number; date: Date }[] = [];
    const part = Math.floor((total / f.echeances) * 100) / 100;
    for (let r = 1; r <= f.echeances; r++) {
      const date = d(`${new Date(Date.UTC(AUJ.getUTCFullYear(), AUJ.getUTCMonth() + r, 10)).toISOString().slice(0, 10)}`);
      const montant = r === f.echeances ? euros(total - part * (f.echeances - 1)) : part;
      echeances.push({ id: await ins('finance.echeance', { facture_id: factureId, rang: r, date_echeance: iso(date), montant, prelevee: f.paiement === 'prelevement' }), montant, date });
    }
    if (f.paiement === 'prelevement') {
      f.mandatId = await ins('finance.mandat_sepa', {
        foyer_id: f.id, rum: `DEMO-${Y}-${String(++rum).padStart(4, '0')}`, titulaire: `${f.responsables[0].prenom} ${f.responsables[0].nom}`,
        iban: `FR76${chiffres(23)}`, bic: 'DEMOFRPPXXX', date_signature: `${Y}-09-${String(entier(5, 25)).padStart(2, '0')}`,
      });
      prelevementsAVenir += echeances[0].montant;
      datePrelevement = echeances[0].date;
    }
    // Règlements reçus aujourd'hui : tout, ou la première échéance.
    const payer = async (montant: number, couvertes: typeof echeances) => {
      const mode = choisir(['cheque', 'cheque', 'carte', 'virement'] as const);
      const reglement = await ins('finance.reglement', {
        foyer_id: f.id, mode, montant: euros(montant), date_reglement: iso(AUJ),
        reference: mode === 'cheque' ? chiffres(7) : mode === 'carte' ? `CB-${chiffres(6)}` : `VIR-${chiffres(8)}`,
        banque_id: mode === 'cheque' ? choisir(banques) : null, tireur: mode === 'cheque' ? `${f.responsables[0].prenom} ${f.responsables[0].nom}` : null,
      });
      for (const e of couvertes) await ins('finance.affectation_reglement', { reglement_id: reglement, facture_id: factureId, echeance_id: e.id, montant: e.montant });
    };
    if (f.paiement === 'total') await payer(total, echeances);
    if (f.paiement === 'premiere') await payer(echeances[0].montant, [echeances[0]]);
    // Un chèque revenu impayé, annulé (il reste dans l'historique).
    if (f === foyers[2]) {
      await ins('finance.reglement', { foyer_id: f.id, mode: 'cheque', montant: euros(echeances[0].montant), date_reglement: iso(plus(AUJ, -1)), reference: chiffres(7), banque_id: choisir(banques), annule: true, motif_annulation: 'Chèque rejeté : provision insuffisante.' });
    }
    // Avoir : démission en cours d'année, la moitié de la cotisation est remboursée.
    if (avecDemission && demissionnaire.foyer === f) {
      const prix = prixCursus.get(`${f.zoneId}|${f.trancheId}`)!;
      const avoir = await ins('finance.facture', { foyer_id: f.id, exercice_comptable_id: exerciceCourant, annee_scolaire_id: annees.courante, type: 'avoir', facture_origine_id: factureId, commentaire: `Démission de ${demissionnaire.personne.prenom} le ${dateDemission.split('-').reverse().join('/')}` });
      await ins('finance.ligne_facture', { facture_id: avoir, ordre: 1, libelle: `Remboursement de la cotisation au prorata — ${demissionnaire.personne.prenom}`, prix_unitaire: euros(prix / 2), inscription_id: demissionnaire.inscriptionId, compte_imputation_id: comptesImput.cotisation });
      facturesEmises.push((await client.query('select finance.emettre_facture($1) as numero', [avoir])).rows[0].numero);
    }
  }
  // Prochain prélèvement en préparation (les règlements seront créés à son traitement).
  if (datePrelevement) {
    await ins('finance.remise_prelevement', { exercice_comptable_id: exercices[datePrelevement.getUTCFullYear()] ?? exerciceCourant, date_prelevement: iso(datePrelevement), statut: 'preparation', montant_total: euros(prelevementsAVenir) });
  }

  // --- Échanges : modèles, courriel de rentrée, espaces numériques des cours de FM ----------------
  const modeles: Record<string, string> = {};
  for (const [type, code, libelle, sujet, contenu] of [
    ['email', 'RENTREE', 'Courriel de rentrée', 'Rentrée {{annee}}', 'Bonjour {{responsable.prenom}},\n\nLes cours reprennent le {{date_rentree}}. Retrouvez l’emploi du temps de {{eleve.prenom}} sur le portail.\n\nL’équipe du conservatoire'],
    ['email', 'RELANCE', 'Relance de paiement', 'Facture {{facture.numero}} : rappel', 'Bonjour,\n\nSauf erreur de notre part, la facture {{facture.numero}} reste à régler ({{facture.reste}} €).'],
    ['convocation', 'CONVOC_EXAMEN', 'Convocation à un examen', 'Convocation', '{{eleve.prenom}} {{eleve.nom}} est convoqué(e) le {{epreuve.date}} à {{candidature.heure}}.'],
    ['attestation', 'ATTEST_INSCRIPTION', 'Attestation d’inscription', null, 'Nous attestons que {{eleve.prenom}} {{eleve.nom}} est inscrit(e) pour l’année {{annee}}.'],
  ] as const) {
    modeles[code] = await ins('echanges.modele_document', { type, code, libelle, sujet, contenu });
  }
  const envoi = await ins('echanges.envoi', { canal: 'email', modele_document_id: modeles.RENTREE, sujet: `Rentrée ${Y}`, auteur_id: utilDirection, statut: 'envoye', envoye_le: instant(d(`${Y}-09-01`), 9 * 60).toISOString() });
  for (const f of foyers) {
    const r = f.responsables[0];
    await ins('echanges.destinataire_envoi', { envoi_id: envoi, personne_id: r.id, foyer_id: f.id, adresse: r.email, statut: pondere(['delivre', 'ouvert', 'echec'] as const, (x) => ({ delivre: 40, ouvert: 55, echec: 5 })[x]), envoye_le: instant(d(`${Y}-09-01`), 9 * 60).toISOString() });
  }
  for (const cours of coursPlan.filter((c) => c.classe === 'FM')) {
    const espace = await ins('echanges.espace_ent', { annee_scolaire_id: annees.courante, type: 'cours', cours_id: cours.id, libelle: `Espace ${(await client.query('select libelle from pedagogie.cours where id = $1', [cours.id])).rows[0].libelle}` });
    const prof = tousProfs.find((p) => p.enseignantId === cours.profId)!.personne;
    await ins('echanges.membre_espace', { espace_ent_id: espace, personne_id: prof.id, role: 'responsable' });
    for (const place of cours.places) await ins('echanges.membre_espace', { espace_ent_id: espace, personne_id: place.eleve.personne.id, role: 'membre' });
    const message = await ins('echanges.message', { espace_ent_id: espace, auteur_id: prof.id, contenu: 'Bonjour à tous, pensez à apporter votre cahier de musique la semaine prochaine.' });
    if (cours.places[0]) await ins('echanges.message', { espace_ent_id: espace, auteur_id: cours.places[0].eleve.personne.id, parent_id: message, contenu: 'Merci, c’est noté !' });
    const exercice = await ins('echanges.exercice_ent', { espace_ent_id: espace, auteur_id: prof.id, titre: 'Lecture rythmique', consigne: 'Travailler les exercices 1 à 4 de la page 12.', date_limite: instant(plus(AUJ, 7), 18 * 60).toISOString() });
    for (const place of cours.places.filter(() => proba(0.4))) {
      await ins('echanges.rendu', { exercice_ent_id: exercice, eleve_id: place.eleve.id, commentaire: 'Voici mon travail.', rendu_le: instant(plus(AUJ, -entier(0, 3)), 18 * 60).toISOString() });
    }
  }

  const complement = await completer(client);
  await client.query('commit');
  return { facturesEmises, nbEleves: eleves.length, complement };
}

// =============================================================================================

try {
  const debut = Date.now();
  const { facturesEmises, nbEleves, complement } = await principal();
  const total = [...comptes.values()].reduce((s, n) => s + n, 0);
  console.log(`\nÉtablissement « ${options.nom} » créé dans ${url.pathname.slice(1)} en ${((Date.now() - debut) / 1000).toFixed(1)} s.`);
  console.log(`${total} lignes dans ${comptes.size} tables, dont ${NB_FAMILLES} foyers, ${nbEleves} élèves, ${facturesEmises.length} pièces émises (${facturesEmises[0]} à ${facturesEmises.at(-1)}).\n`);
  for (const [table, n] of [...comptes.entries()].sort()) console.log(`  ${table.padEnd(34)} ${n}`);
  afficherResume(complement);
  console.log(`\nComptes de l'établissement (mot de passe commun : ${MOT_DE_PASSE}) :`);
  await client.query('begin');
  await client.query(`select set_config('app.organisation_id', $1, true)`, [ORG]);
  const util = await client.query(`select u.email,
            coalesce(string_agg(ro.libelle, ', '),
                     case when exists (select 1 from personnes.eleve e where e.personne_id = u.personne_id) then 'espace élève'
                          else 'portail famille, sans rôle' end) as roles
      from socle.utilisateur u left join socle.attribution_role a on a.utilisateur_id = u.id left join socle.role ro on ro.id = a.role_id
     group by u.email, u.personne_id order by 2`);
  await client.query('commit');
  for (const x of util.rows) console.log(`  ${String(x.email).padEnd(45)} ${x.roles}`);
} catch (erreur) {
  await client.query('rollback').catch(() => undefined);
  console.error(`\nÉchec, rien n'a été écrit : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
