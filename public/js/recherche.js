// Recherche (accueil et barre du haut) : retrouver un écran avec ses propres mots (« prix », « CAF »…), ou une personne.

import { annoncer, api, el } from './commun.js';
import { peut } from './etat.js';
import { ECRANS, SECTIONS_FICHES } from './fiches/ecrans.js';
import { icone } from './icones.js';
import { INFOS_ONGLETS } from './infos.js';

/** Écrans qui ne sont ni une section ni un onglet de fiches : [adresse, titre, description, droit]. */
export const AUTRES_ECRANS = [
  ['tarifs/grille', 'Grille tarifaire', 'Les prix de l’année par quotient familial, les frais, la majoration et la réduction.'],
  ['appel/absences', 'Absences', 'Valider les absences, prévenir les familles, noter une justification.', 'personnes.lire'],
  ['appel/annee', 'Séances de l’année', 'Créer toutes les séances d’après l’horaire des cours.', 'plannings.gerer'],
];

/** Autres mots que les gens emploient pour chaque écran, sans accent. Les deux premiers comptent plus que les suivants. */
export const SYNONYMES = {
  tarifs: 'facturation facture prix cout payer paiement tarif eleve cotisation quotient familial qf caf formule chamd cham adulte enfant location reduction remise mdph handicap',
  'tarifs/grille': 'facturation facture prix cout montant forfait tarif quotient familial qf caf tranche bareme frais administratifs majoration reduction remise chamd inclusif atelier location',
  appel: 'presence present absent retard pointage feuille emargement',
  'appel/absences': 'absent absenteisme retard justifier justificatif motif mail email prevenir famille parents valider',
  'appel/annee': 'seance generer calendrier creer planning',
  planning: 'emploi du temps edt horaire occupation salle libre semaine imprimer',
  statistiques: 'chiffres nombre effectif graphique camembert repartition export excel csv bilan rapport',
  utilisateurs: 'compte acces droit role mot de passe connexion inviter identifiant permission',
  audit: 'historique modification trace qui a modifie journal log',
  profil: 'mot de passe password email adresse mes coordonnees appareil deconnecter',
  parametres: 'apparence theme sombre clair couleur affichage interface taille texte',
  espace: 'mes cours mes absences mes prets',
  gestion: 'table base de donnees',
  etablissements: 'changer creer conservatoire ecole',
  'etablissement/socle.organisation': 'nom adresse telephone siret logo coordonnees conservatoire ecole',
  'etablissement/socle.site': 'lieu batiment antenne adresse horaire ouverture accueil',
  'etablissement/socle.annee_scolaire': 'vacances jours feries ferme fermeture calendrier rentree periode date',
  'etablissement/finance.commune': 'ville code postal village',
  'etablissement/finance.zone_tarif': 'majoration exterieur facturation tarif hors communaute de communes territoire',
  'etablissement/socle.liste_valeur': 'menu deroulant motif absence banque categorie choix',
  'personnes/personnes.foyer': 'famille parent contact adresse telephone email coordonnees annuaire responsable payeur facture facturation compte solde impaye reste a payer reglement quotient echeance',
  'personnes/personnes.eleve': 'enfant dossier etudiant inscrit fiche contact adresse telephone coordonnees',
  'personnes/personnes.enseignant': 'professeur prof intervenant fiche',
  'personnes/personnes.personnel': 'secretariat direction regie agent employe salarie equipe',
  'personnes/personnes.organisation_externe': 'entreprise association fournisseur prestataire college',
  'inscriptions/pedagogie.inscription': 'inscrit dossier demission liste eleve',
  'inscriptions/nouvelle-inscription': 'inscrire nouvel nouveau eleve enfant famille parent formulaire ajouter creer',
  'personnes/fiches-abandonnees': 'orpheline incomplete oubliee perdue retrouver brouillon nettoyer supprimer sans famille fiche',
  'inscriptions/reinscriptions': 'reinscrire renouveler annee suivante prochaine',
  'inscriptions/personnes.piece_requise': 'document justificatif attestation certificat assurance dossier',
  'classes/pedagogie.classe': 'discipline instrument matiere piano violon danse solfege',
  'classes/pedagogie.departement': 'responsable coordonnateur cordes vents claviers',
  'classes/pedagogie.cycle': 'niveau degre progression',
  'cours/pedagogie.cours': 'creneau horaire groupe professeur',
  'cours/pedagogie.seance': 'date rendez-vous reunion evenement annuler reporter',
  'cours/pedagogie.cursus': 'parcours diplome certifiant',
  'salles/ressources.salle': 'studio auditorium capacite equipement local securite',
  'materiel/ressources.materiel': 'instrument piano parc stock equipement',
  'materiel/rappels-materiel': 'rappel echeance alerte prevenir notification delai retard entretien pret location',
  'materiel/ressources.pret': 'louer location emprunter instrument rendre retour retard caution',
  'materiel/ressources.maintenance': 'accord accorder reviser revision',
  'materiel/ressources.prestation': 'reparation reparer panne facture prestataire',
  'mediatheque/ressources.notice_media': 'partition livre disque cd bibliotheque oeuvre',
  'mediatheque/ressources.exemplaire': 'code barres rayon livre partition',
  'mediatheque/ressources.emprunt_media': 'emprunter rendre retard livre partition pret',
  'mediatheque/ressources.artiste': 'compositeur auteur interprete',
};

/** Mots qui ne disent pas ce qu'on cherche. */
const VIDES = new Set('a ai au aux avec ce ces cette chercher cherche comment d dans de des du elle en est et faire il info infos information informations j je l la le les leur ma mes mon n ne ou par pas pour qu que qui recherche rechercher sais sa savoir se ses son sont sur trouve trouver un une veux voir y'.split(' '));

export const simplifier = (texte) => texte.normalize('NFD').replace(/\p{M}/gu, '').replace(/œ/gi, 'oe').toLowerCase();
const mots = (texte) => simplifier(texte).split(/[^a-z0-9]+/).filter(Boolean);
/** « tarifaires » trouve « tarifaire », et « fact » trouve « facturation ». */
const proches = (cherche, mot) => mot.startsWith(cherche) || (mot.length >= 4 && cherche.startsWith(mot) && cherche.length - mot.length <= 2);

/** Écrans ouverts à ce compte. `sections` : celles du menu ; `entites` : fiches lisibles. */
export function ecransAccessibles(sections, entites, aLeDroit) {
  return sections.filter((s) => s.id !== 'accueil').flatMap((s) => {
    if (SECTIONS_FICHES[s.id]) {
      return SECTIONS_FICHES[s.id].filter((e) => entites.has(ECRANS[e].selon ?? e) && (ECRANS[e].permissions ?? []).every(aLeDroit))
        .map((e) => ({ adresse: `${s.id}/${e}`, titre: ECRANS[e].titre, ou: s.titre, icone: s.id, description: INFOS_ONGLETS[e] ?? '' }));
    }
    return [{ adresse: s.id, titre: s.titre, ou: s.groupe, icone: s.id, description: s.description },
      ...AUTRES_ECRANS.filter(([adresse, , , droit]) => adresse.split('/')[0] === s.id && (!droit || aLeDroit(droit)))
        .map(([adresse, titre, description]) => ({ adresse, titre, ou: s.titre, icone: s.id, description }))];
  });
}

/** Les écrans qui répondent à tous les mots ; à défaut, à une partie. Le titre compte plus que le reste. */
export function chercherEcrans(ecrans, texte, max = 6) {
  const tous = mots(texte);
  const utiles = tous.filter((m) => !VIDES.has(m));
  const cherches = utiles.length ? utiles : tous;
  if (!cherches.length) return [];
  const notes = ecrans.map((e) => {
    const zones = [[mots(e.titre), 4], [mots(SYNONYMES[e.adresse] ?? '').slice(0, 2), 3], [mots(SYNONYMES[e.adresse] ?? '').slice(2), 2], [mots(`${e.ou} ${e.description}`), 1]];
    const points = cherches.map((c) => Math.max(0, ...zones.map(([liste, poids]) => (liste.includes(c) ? poids + 0.5 : liste.some((m) => proches(c, m)) ? poids : 0))));
    return { e, trouves: points.filter(Boolean).length, note: points.reduce((a, b) => a + b, 0) };
  }).filter((n) => n.trouves);
  const complets = notes.filter((n) => n.trouves === cherches.length);
  return (complets.length ? complets : notes).sort((a, b) => b.trouves - a.trouves || b.note - a.note).slice(0, max).map((n) => n.e);
}

const LIENS = { eleve: 'personnes/personnes.eleve', enseignant: 'personnes/personnes.enseignant', personnel: 'personnes/personnes.personnel', personne: 'personnes/personnes.personne', foyer: 'personnes/personnes.foyer' };
const TYPES = { eleve: 'Élève', enseignant: 'Enseignant', personnel: 'Personnel', personne: 'Personne', foyer: 'Famille' };
const ATTENTE = 250;

/** Champ et résultats, à placer dans un formulaire. `fiches` : un établissement est ouvert. */
function moteur(id, sections, fiches) {
  const personnes = fiches && peut('personnes.lire');
  /** Fiches lisibles par ce compte : demandées à la première frappe seulement. */
  let ecrans = null;
  const preparer = () => (ecrans ??= (fiches ? api('GET', '/fiches') : Promise.resolve([]))
    .then((l) => ecransAccessibles(sections, new Set(l.map((d) => d.entite)), peut))
    .catch((erreur) => { ecrans = null; throw erreur; }));

  const resultats = el('div', { class: 'recherche-resultats' });
  const champ = el('input', { type: 'search', id, autocomplete: 'off', maxlength: 100, placeholder: personnes ? 'Ex. facturation, vacances, un nom de famille…' : 'Ex. vacances, horaires…' });
  const lien = (adresse, nomIcone, titre, detail) => el('li', {}, el('a', { href: `#${adresse}` }, icone(nomIcone), el('span', {}, el('strong', {}, titre), el('span', { class: 'aide' }, detail))));
  const groupe = (titre, liens) => (liens.length ? [el('h3', {}, titre), el('ul', {}, liens)] : []);

  let numero = 0;
  let minuterie;
  const chercher = async () => {
    const moi = ++numero;
    const texte = champ.value.trim();
    if (texte.length < 2) return resultats.replaceChildren();
    try {
      const [liste, gens] = await Promise.all([preparer(), personnes ? api('GET', `/recherche?q=${encodeURIComponent(texte)}`) : []]);
      // Une réponse arrivée après une nouvelle frappe ne remplace pas la bonne.
      if (moi !== numero) return;
      const trouves = chercherEcrans(liste, texte);
      resultats.replaceChildren(
        ...groupe('Où le trouver', trouves.map((e) => lien(e.adresse, e.icone, e.ou ? `${e.ou} › ${e.titre}` : e.titre, e.description))),
        ...groupe('Personnes et familles', gens.map((g) => lien(`${LIENS[g.type]}/${g.id}`, 'personnes', g.nom, [TYPES[g.type], g.detail].filter(Boolean).join(' · ')))),
        ...(trouves.length || gens.length ? [] : [el('p', { class: 'vide' }, `Rien pour « ${texte} ». Essayez un autre mot, plus court ou plus courant.`)]));
      const n = trouves.length + gens.length;
      annoncer(n ? `${n} résultat${n > 1 ? 's' : ''}.` : 'Aucun résultat.');
    } catch (erreur) {
      if (moi === numero) resultats.replaceChildren(el('p', { class: 'message erreur', role: 'alert' }, erreur.message));
    }
  };
  champ.addEventListener('input', () => {
    clearTimeout(minuterie);
    minuterie = setTimeout(chercher, ATTENTE);
  });
  // Au clavier : flèches entre le champ et les résultats.
  const auClavier = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const tous = [...resultats.querySelectorAll('a')];
    if (!tous.length) return;
    const i = tous.indexOf(document.activeElement);
    e.preventDefault();
    const suivant = i + (e.key === 'ArrowDown' ? 1 : -1);
    (suivant < 0 ? champ : tous[Math.min(suivant, tous.length - 1)]).focus();
  };
  champ.addEventListener('keydown', auClavier);
  resultats.addEventListener('keydown', auClavier);
  /** Referme les résultats ; une réponse encore en route est ignorée. */
  const fermer = () => {
    clearTimeout(minuterie);
    numero++;
    resultats.replaceChildren();
  };
  const envoyer = async (e) => {
    e.preventDefault();
    clearTimeout(minuterie);
    await chercher();
    resultats.querySelector('a')?.focus();
  };
  return { champ, resultats, chercher, fermer, envoyer };
}

/** Accueil : la recherche en grand. */
export function panneauRecherche(sections, { fiches }) {
  const { champ, resultats, envoyer } = moteur('recherche-accueil', sections, fiches);
  return el('form', { class: 'panneau recherche', role: 'search', 'aria-label': 'Accueil', onsubmit: envoyer },
    el('label', { for: 'recherche-accueil' }, 'Que cherchez-vous ?'),
    el('div', { class: 'barre' }, champ, el('button', { type: 'submit' }, icone('recherche'), 'Rechercher')), resultats);
}

/** Barre du haut : la même, sur tous les écrans. Sur petit écran, un bouton l'ouvre. Ctrl+K y mène. */
export function rechercheEntete(sections, { fiches }) {
  const { champ, resultats, chercher, fermer, envoyer } = moteur('recherche-entete', sections, fiches);
  champ.placeholder = 'Rechercher…';
  champ.dataset.info = 'Un écran, une personne ou une famille. Raccourci : Ctrl + K.';
  champ.setAttribute('aria-keyshortcuts', 'Control+K');
  const form = el('form', { class: 'recherche-entete', role: 'search', 'aria-label': 'Toute l’application', id: 'zone-recherche-entete', onsubmit: envoyer },
    el('label', { for: 'recherche-entete', class: 'visuellement-cache' }, 'Rechercher un écran, une personne ou une famille'), icone('recherche'), champ, resultats);
  const bouton = el('button', { type: 'button', class: 'secondaire bouton-recherche', 'aria-expanded': 'false', 'aria-controls': 'zone-recherche-entete', onclick: () => basculer(!form.classList.contains('ouverte')) },
    icone('recherche'), el('span', { class: 'visuellement-cache' }, 'Rechercher'));
  function basculer(ouverte) {
    form.classList.toggle('ouverte', ouverte);
    bouton.setAttribute('aria-expanded', String(ouverte));
    if (ouverte) champ.focus();
    else fermer();
  }
  champ.addEventListener('focus', () => { if (champ.value.trim() && !resultats.childElementCount) chercher(); });
  form.addEventListener('focusout', (e) => { if (!form.contains(e.relatedTarget)) fermer(); });
  // Sinon le champ perd le focus, et la liste se referme avant le clic.
  resultats.addEventListener('mousedown', (e) => e.preventDefault());
  resultats.addEventListener('click', (e) => {
    if (!e.target.closest('a')) return;
    champ.value = '';
    basculer(false);
  });
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const ouvert = resultats.childElementCount > 0;
    if (ouvert) {
      e.preventDefault();
      champ.focus();
      fermer();
    } else if (!champ.value && form.classList.contains('ouverte')) {
      basculer(false);
      bouton.focus();
    }
  });
  return { elements: [bouton, form], ouvrir: () => { basculer(true); champ.select(); } };
}
