// Point d'entrée après connexion : menu, adresse (#section/entite/id) et affichage des écrans.

import { api, el, ErreurApi } from './commun.js';
import { aUnEspace, aUnEtablissement, estPersonnel, estSuperAdmin, etat, peut } from './etat.js';
import { afficherEspace } from './espace.js';
import { afficherAccueil } from './ecrans/accueil.js';
import { afficherAppel } from './ecrans/appel.js';
import { afficherAudit } from './ecrans/audit.js';
import { afficherEtablissements } from './ecrans/etablissements.js';
import { afficherGestion } from './ecrans/gestion.js';
import { afficherParametres } from './ecrans/parametres.js';
import { afficherPlanning } from './ecrans/planning.js';
import { afficherProfil } from './ecrans/profil.js';
import { afficherStatistiques } from './ecrans/statistiques.js';
import { afficherTarifs } from './ecrans/tarifs.js';
import { afficherUtilisateurs } from './ecrans/utilisateurs.js';
import { afficherFiches } from './fiches/listes.js';
import { icone } from './icones.js';
import { activerInfobulles } from './infobulles.js';
import { rechercheEntete } from './recherche.js';
import { reglage } from './reglages.js';

const contenu = document.getElementById('contenu');
const menu = document.getElementById('menu');
const boutonMenu = document.getElementById('bouton-menu');
const fiches = (section) => (zone, chemin, rafraichir) => afficherFiches(zone, section, chemin, rafraichir);

/** Sections du menu : visibles selon les droits (l'API vérifie de toute façon). `groupe` : nouvelle interface. */
const SECTIONS = [
  { id: 'accueil', groupe: '', titre: 'Accueil', description: 'Les chiffres du jour et vos raccourcis.', visible: () => true, afficher: afficherAccueil },
  { id: 'espace', groupe: '', titre: 'Mon espace', description: 'Mes cours, mes prochaines séances, mes absences et mes prêts.', visible: aUnEspace, afficher: afficherEspace, etablissement: true },
  { id: 'etablissements', groupe: 'Administration', titre: 'Établissements', description: 'Créer un établissement et choisir celui où travailler.', visible: estSuperAdmin, afficher: afficherEtablissements },
  { id: 'etablissement', groupe: 'Administration', titre: 'Mon établissement', description: 'Sites, années scolaires, communes, listes.', visible: estPersonnel, afficher: fiches('etablissement'), etablissement: true },
  { id: 'appel', groupe: 'Scolarité', titre: 'Appel', description: 'Noter les présents, les absents et les retards de chaque séance.', visible: () => peut('evaluations.saisir'), afficher: afficherAppel, etablissement: true },
  { id: 'personnes', groupe: 'Scolarité', titre: 'Personnes', description: 'Familles, élèves, enseignants, personnel, partenaires et fiches abandonnées.', visible: () => peut('personnes.lire'), afficher: fiches('personnes'), etablissement: true },
  { id: 'inscriptions', groupe: 'Scolarité', titre: 'Inscriptions', description: 'Inscriptions, réinscriptions et pièces à demander aux familles.', visible: () => peut('personnes.lire'), afficher: fiches('inscriptions'), etablissement: true },
  { id: 'classes', groupe: 'Scolarité', titre: 'Classes', description: 'Classes (disciplines), départements et cycles.', visible: estPersonnel, afficher: fiches('classes'), etablissement: true },
  { id: 'cours', groupe: 'Scolarité', titre: 'Cours', description: 'Créneaux, séances et cursus.', visible: estPersonnel, afficher: fiches('cours'), etablissement: true },
  { id: 'planning', groupe: 'Scolarité', titre: 'Planning des salles', description: 'L’emploi du temps de chaque salle, à consulter ou à imprimer.', visible: estPersonnel, afficher: afficherPlanning, etablissement: true },
  { id: 'salles', groupe: 'Ressources', titre: 'Salles', description: 'Salles, équipements, séances et locations.', visible: estPersonnel, afficher: fiches('salles'), etablissement: true },
  { id: 'materiel', groupe: 'Ressources', titre: 'Matériel', description: 'Inventaire, prêts, entretiens et réparations.', visible: estPersonnel, afficher: fiches('materiel'), etablissement: true },
  { id: 'mediatheque', groupe: 'Ressources', titre: 'Médiathèque', description: 'Catalogue, exemplaires, emprunts et artistes.', visible: estPersonnel, afficher: fiches('mediatheque'), etablissement: true },
  { id: 'tarifs', groupe: 'Administration', titre: 'Tarifs', description: 'La grille tarifaire de l’année et le tarif de chaque élève.', visible: () => peut('facturation.lire'), afficher: afficherTarifs, etablissement: true },
  { id: 'statistiques', groupe: 'Administration', titre: 'Statistiques', description: 'Répartition des élèves : discipline, classe, commune, âge, tarif…', visible: () => peut('personnes.lire'), afficher: afficherStatistiques, etablissement: true },
  { id: 'utilisateurs', groupe: 'Administration', titre: 'Utilisateurs et rôles', description: 'Comptes de l’établissement et leurs droits.', visible: () => peut('administration'), afficher: afficherUtilisateurs, etablissement: true },
  { id: 'gestion', groupe: 'Administration', titre: 'Gestion globale', description: 'Toutes les tables, ligne par ligne.', visible: estSuperAdmin, afficher: afficherGestion, etablissement: true },
  { id: 'audit', groupe: 'Administration', titre: 'Journal d’audit', description: 'Qui a modifié quoi, et quand.', visible: () => peut('administration'), afficher: afficherAudit, etablissement: true },
  { id: 'profil', groupe: 'Mon compte', titre: 'Mon profil', description: 'Vos coordonnées, votre mot de passe et vos appareils connectés.', visible: () => true, afficher: afficherProfil },
  { id: 'parametres', groupe: 'Mon compte', titre: 'Paramètres', description: 'L’apparence de l’application, sur cet appareil.', visible: () => true, afficher: afficherParametres },
];
const GROUPES = ['', 'Scolarité', 'Ressources', 'Administration', 'Mon compte'];

const sectionsVisibles = () => SECTIONS.filter((s) => s.visible());
/** Un enseignant qui se connecte arrive directement sur ses séances. */
const parDefaut = () => (peut('evaluations.saisir') && !peut('personnes.lire') ? 'appel' : 'accueil');
const adresse = () => (location.hash.slice(1) || parDefaut()).split('/').map(decodeURIComponent);
const versConnexion = () => location.replace('/connexion');

/** Adresse du dernier écran affiché : le focus ne bouge que si on a changé d'écran. */
let adresseAffichee = null;
/** Un clic rapide sur deux écrans : seul le dernier demandé s'affiche. */
let demande = 0;

async function demarrer() {
  try {
    etat.compte = await api('GET', '/auth/moi');
  } catch (erreur) {
    if (erreur instanceof ErreurApi && erreur.statut === 401) return versConnexion();
    contenu.replaceChildren(el('p', { class: 'message erreur', role: 'alert' }, erreur.message));
    return;
  }
  const deconnexion = document.getElementById('deconnexion');
  deconnexion.prepend(icone('sortie'));
  deconnexion.addEventListener('click', async () => {
    await api('POST', '/auth/deconnexion').catch(() => undefined);
    versConnexion();
  });
  boutonMenu.prepend(icone('menu'));
  boutonMenu.addEventListener('click', () => basculerMenu(boutonMenu.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !menu.classList.contains('ouvert')) return;
    basculerMenu(false);
    boutonMenu.focus();
  });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k' || !recherche || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    recherche.ouvrir();
  });
  document.querySelector('.lien-evitement').addEventListener('click', (e) => {
    // Le # sert d'adresse aux écrans : le lien déplace le focus sans changer d'écran.
    e.preventDefault();
    contenu.focus();
  });
  window.addEventListener('hashchange', () => {
    basculerMenu(false);
    afficher();
  });
  activerInfobulles();
  await afficher();
}

/** Menu sur petit écran : ouvert ou fermé (sur grand écran il est toujours visible). */
function basculerMenu(ouvert) {
  boutonMenu.setAttribute('aria-expanded', String(ouvert));
  menu.classList.toggle('ouvert', ouvert);
}

const initiales = (texte) => texte.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((m) => m[0].toUpperCase()).join('');

/** Recherche de la barre du haut, refaite seulement si l'établissement ouvert change : la saisie en cours reste. */
let recherche = null;
let rechercheDe;
function afficherRecherche(visibles) {
  const cle = etat.compte.organisation?.id ?? null;
  if (!estPersonnel() || (recherche && rechercheDe === cle)) return;
  rechercheDe = cle;
  recherche = rechercheEntete(visibles.filter((s) => aUnEtablissement() || !s.etablissement), { fiches: aUnEtablissement() });
  document.getElementById('recherche').replaceChildren(...recherche.elements);
}

function afficherEntete(actuelle) {
  const { compte } = etat;
  const nom = compte.nom ?? compte.email;
  document.getElementById('avatar').textContent = initiales(nom);
  document.getElementById('compte').replaceChildren(el('span', { class: 'visuellement-cache' }, 'Mon profil : '), nom);

  const etablissement = document.getElementById('etablissement');
  if (compte.organisation) etablissement.dataset.info = 'L’établissement où vous travaillez : tout ce qui est affiché le concerne.';
  else delete etablissement.dataset.info;
  etablissement.classList.toggle('aucun', !compte.organisation);
  etablissement.replaceChildren(
    icone('etablissements'),
    el('span', {}, el('span', { class: 'visuellement-cache' }, 'Établissement : '), compte.organisation?.nom ?? 'Aucun établissement choisi'),
  );

  const lien = (s) => el('li', {}, el('a', { href: `#${s.id}`, 'data-info': s.description, 'aria-current': s.id === actuelle ? 'page' : undefined }, icone(s.id), s.titre));
  const visibles = sectionsVisibles();
  afficherRecherche(visibles);
  if (reglage('interface') === 'classique') return menu.replaceChildren(el('ul', {}, visibles.map(lien)));
  menu.replaceChildren(...GROUPES.flatMap((groupe, i) => {
    const sections = visibles.filter((s) => s.groupe === groupe);
    if (!sections.length) return [];
    if (!groupe) return [el('ul', {}, sections.map(lien))];
    return [el('p', { class: 'menu-groupe', id: `groupe-${i}` }, groupe), el('ul', { 'aria-labelledby': `groupe-${i}` }, sections.map(lien))];
  }));
}

/**
 * Affiche l'écran désigné par l'adresse. Sur un changement d'écran, le focus va au titre :
 * le lecteur d'écran l'annonce et la tabulation repart du haut du contenu. Sur un simple
 * rafraîchissement (après un enregistrement), le focus ne bouge pas.
 */
async function afficher() {
  const numero = ++demande;
  const [idSection, ...chemin] = adresse();
  const visibles = sectionsVisibles();
  const section = visibles.find((s) => s.id === idSection) ?? visibles[0];
  afficherEntete(section.id);
  const premier = adresseAffichee === null;
  const nouvelEcran = location.hash !== adresseAffichee;
  adresseAffichee = location.hash;
  document.title = `${section.titre} — Scolarité`;

  const titre = el('h1', { id: 'titre-section', tabindex: '-1' }, section.titre);
  const zone = el('section', { 'aria-labelledby': 'titre-section' }, titre);
  if (nouvelEcran) contenu.replaceChildren(titre.cloneNode(true), el('p', { class: 'chargement', role: 'status' }, 'Chargement…'));
  contenu.setAttribute('aria-busy', 'true');
  try {
    if (section.etablissement && !aUnEtablissement()) {
      zone.append(el('p', { class: 'message info' }, el('span', {}, 'Choisissez d’abord un établissement dans la section ', el('a', { href: '#etablissements' }, 'Établissements'), '.')));
    } else {
      await section.afficher(zone, chemin, afficher, visibles);
    }
  } catch (erreur) {
    if (erreur instanceof ErreurApi && erreur.statut === 401) return versConnexion();
    zone.append(el('p', { class: 'message erreur', role: 'alert' }, erreur.message));
  }
  if (numero !== demande) return;
  contenu.replaceChildren(zone);
  contenu.removeAttribute('aria-busy');
  if (nouvelEcran && !premier) {
    scrollTo(0, 0);
    titre.focus({ preventScroll: true });
  }
}

demarrer();
