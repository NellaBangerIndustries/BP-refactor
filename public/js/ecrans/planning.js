// Planning des salles : emploi du temps d'une salle (jours en colonnes) ou d'une journée (salles en colonnes).

import { annoncer, api, el, message } from '../commun.js';
import { etat } from '../etat.js';
import { JOURS } from '../fiches/valeurs.js';
import { icone } from '../icones.js';
import { conflits, decaler } from '../planning/calculs.js';
import { departementsDe, planche as dessinerPlanche } from '../planning/planche.js';

const TOUTES = 'toutes';
const DEFAUT = { periode: 'type', vue: 'salle', annee: '', site: '', salle: '', jour: 1 };
const collateur = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

const jourMois = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateLongue = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const enDate = (iso) => new Date(`${iso}T00:00:00Z`);
const aujourdhui = () => new Intl.DateTimeFormat('en-CA').format(new Date());

const cleMemoire = () => `planning:${etat.compte.organisation.id}`;
function lireReglages() {
  try {
    return { ...DEFAUT, ...JSON.parse(localStorage.getItem(cleMemoire()) ?? '{}') };
  } catch {
    return { ...DEFAUT };
  }
}

export async function afficherPlanning(zone) {
  const r = lireReglages();
  let semaine = aujourdhui();
  let d = null;
  let demande = 0;

  const changer = (valeurs, recharger = false) => {
    Object.assign(r, valeurs);
    try {
      localStorage.setItem(cleMemoire(), JSON.stringify(r));
    } catch { /* stockage refusé : les réglages valent pour cette visite */ }
    return recharger ? charger() : dessiner();
  };
  const allerA = (date) => {
    semaine = date;
    return charger();
  };

  // --- Réglages ---------------------------------------------------------------------------
  const boutons = (nom, titre, choix, surChoix) => el('fieldset', { class: 'stat-vues' }, el('legend', { class: 'visuellement-cache' }, titre),
    el('div', { class: 'segments' }, Object.entries(choix).map(([valeur, texte]) => el('label', {},
      el('input', { type: 'radio', class: 'visuellement-cache', name: nom, value: valeur, checked: r[nom] === valeur, onchange: () => surChoix(valeur) }), el('span', {}, texte)))));
  const liste = (nom, titre, surChoix) => {
    const select = el('select', { name: nom, onchange: (e) => surChoix(e.target.value) });
    const champ = el('label', {}, titre, select);
    champ.remplir = (choix, actuel) => select.replaceChildren(...choix.map(([v, t]) => el('option', { value: v, selected: String(v) === String(actuel) }, t)));
    return champ;
  };
  const annee = liste('annee', 'Année scolaire', (v) => changer({ annee: v }, true));
  const site = liste('site', 'Site', (v) => changer({ site: v }));
  const salle = liste('salle', 'Salle', (v) => changer({ salle: v }));
  const jour = liste('jour', 'Jour', (v) => changer({ jour: Number(v) }));
  const date = el('input', { type: 'date', name: 'semaine', onchange: (e) => e.target.value && allerA(e.target.value) });
  const navigation = el('div', { class: 'planning-semaine' },
    el('label', {}, 'Semaine du', date),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'secondaire', 'aria-label': 'Semaine précédente', onclick: () => allerA(decaler(d?.lundi ?? semaine, -7)) }, icone('retour')),
      el('button', { type: 'button', class: 'secondaire', onclick: () => allerA(aujourdhui()) }, 'Cette semaine'),
      el('button', { type: 'button', class: 'secondaire', 'aria-label': 'Semaine suivante', onclick: () => allerA(decaler(d?.lundi ?? semaine, 7)) }, icone('suivant'))));
  const planches = el('div', { class: 'planches' });

  zone.append(
    el('section', { class: 'panneau planning-reglages', 'aria-label': 'Réglages du planning' },
      el('div', { class: 'stat-entete' },
        el('div', { class: 'actions' },
          boutons('periode', 'Période', { type: 'Semaine type', semaine: 'Semaine précise' }, (v) => changer({ periode: v }, true)),
          boutons('vue', 'Présentation', { salle: 'Par salle', jour: 'Par jour' }, (v) => changer({ vue: v }))),
        el('button', { type: 'button', class: 'accent', 'data-info': 'Imprime ce qui est affiché, en A4 paysage. Pour un PDF, choisissez « Enregistrer au format PDF ».', onclick: () => print() }, icone('imprimer'), 'Imprimer')),
      el('div', { class: 'stat-choix' }, navigation, annee, site, salle, jour)),
    planches);

  async function charger() {
    const numero = ++demande;
    planches.setAttribute('aria-busy', 'true');
    const parametres = new URLSearchParams(r.periode === 'semaine' ? { semaine } : r.annee ? { annee: r.annee } : {});
    try {
      let reponse;
      try {
        reponse = await api('GET', `/plannings/salles?${parametres}`);
      } catch (erreur) {
        // Année gardée en mémoire puis supprimée : on revient à l'année en cours.
        if (erreur.statut !== 404 || !r.annee) throw erreur;
        r.annee = '';
        reponse = await api('GET', '/plannings/salles');
      }
      if (numero !== demande) return;
      d = reponse;
      d.salles.sort((a, b) => collateur.compare(a.site, b.site) || collateur.compare(a.nom, b.nom));
      dessiner();
    } catch (erreur) {
      if (numero !== demande) return;
      d = null;
      message(planches, erreur.message);
    } finally {
      if (numero === demande) planches.removeAttribute('aria-busy');
    }
  }

  function dessiner() {
    if (!d) return;
    const date_ = r.periode === 'semaine';
    const sites = [...new Map(d.salles.map((s) => [s.site_id, s.site]))];
    if (!sites.some(([id]) => id === r.site)) r.site = '';
    const salles = d.salles.filter((s) => !r.site || s.site_id === r.site);
    const nomSalle = (s) => (sites.length > 1 && !r.site ? `${s.nom} — ${s.site}` : s.nom);
    const dansSalles = new Set(salles.map((s) => s.id));
    const occupations = d.occupations.filter((o) => dansSalles.has(o.salle_id));
    const occupees = (jourVoulu) => new Set(occupations.filter((o) => !jourVoulu || o.jour === jourVoulu).map((o) => o.salle_id));
    if (r.salle !== TOUTES && !dansSalles.has(r.salle)) r.salle = (salles.find((s) => occupees().has(s.id)) ?? salles[0])?.id ?? '';
    // Le dimanche n'est montré que s'il sert.
    const jours = [1, 2, 3, 4, 5, 6, ...(d.occupations.some((o) => o.jour === 7) ? [7] : [])];
    if (!jours.includes(r.jour)) r.jour = 1;

    annee.hidden = date_;
    navigation.hidden = !date_;
    site.hidden = sites.length < 2;
    salle.hidden = r.vue !== 'salle';
    jour.hidden = r.vue !== 'jour';
    annee.remplir(d.annees.map((a) => [a.id, a.libelle]), d.annee?.id);
    site.remplir([['', 'Tous les sites'], ...sites], r.site);
    salle.remplir([[TOUTES, 'Toutes (une page par salle)'], ...salles.map((s) => [s.id, nomSalle(s)])], r.salle);
    jour.remplir(jours.map((j) => [j, JOURS[j - 1]]), r.jour);
    if (d.lundi) date.value = d.lundi;

    if (!salles.length) {
      return planches.replaceChildren(el('p', { class: 'message info' }, el('span', {}, 'Aucune salle : ajoutez-en dans la section ', el('a', { href: '#salles' }, 'Salles'), '.')));
    }
    const enConflit = conflits(occupations);
    const departements = departementsDe(d.occupations);
    const periode = date_ ? `Semaine du ${dateLongue.format(enDate(d.lundi))}` : `Semaine type ${d.annee?.libelle ?? ''}`;
    const nomJour = (j) => (date_ ? `${JOURS[j - 1]} ${jourMois.format(enDate(decaler(d.lundi, j - 1)))}` : JOURS[j - 1]);
    const fermeture = (j, siteId) => d.fermetures.find((f) => f.jour === j && (!f.site_id || f.site_id === siteId))?.libelle;

    const planche = (titre, colonnes) => dessinerPlanche({ titre, sousTitre: `${etat.compte.organisation.nom} · ${periode}`, colonnes, departements, enConflit });

    const notes = [];
    let pages;
    if (r.vue === 'salle') {
      const prises = occupees();
      const choisies = r.salle === TOUTES ? salles.filter((s) => prises.has(s.id)) : salles.filter((s) => s.id === r.salle);
      const libres = r.salle === TOUTES ? salles.filter((s) => !prises.has(s.id)) : [];
      if (libres.length) notes.push(`Aucune occupation : ${libres.map(nomSalle).join(', ')}.`);
      pages = choisies.map((s) => planche(nomSalle(s), jours.map((j) => ({
        titre: nomJour(j), ferme: fermeture(j, s.site_id), occupations: occupations.filter((o) => o.salle_id === s.id && o.jour === j),
      }))));
    } else {
      const prises = occupees(r.jour);
      const choisies = salles.filter((s) => prises.has(s.id));
      const libres = salles.filter((s) => !prises.has(s.id));
      if (libres.length && choisies.length) notes.push(`Libres toute la journée : ${libres.map(nomSalle).join(', ')}.`);
      pages = choisies.length ? [planche(nomJour(r.jour), choisies.map((s) => ({
        titre: s.nom, detail: sites.length > 1 && !r.site ? s.site : '', ferme: fermeture(r.jour, s.site_id), occupations: occupations.filter((o) => o.salle_id === s.id && o.jour === r.jour),
      })))] : [];
    }
    if (enConflit.size) notes.unshift(el('strong', {}, `${enConflit.size} cours se chevauchent dans une même salle : ils sont encadrés en rouge. Ouvrez-les pour changer l’heure ou la salle.`));
    if (d.sansSalle) notes.push(el('span', {}, `${d.sansSalle} cours sans salle ${d.sansSalle > 1 ? 'n’apparaissent' : 'n’apparaît'} pas ici : `, el('a', { href: '#cours/pedagogie.cours' }, 'voir les cours'), '.'));
    planches.replaceChildren(
      ...(notes.length ? [el('div', { class: 'planning-notes' }, notes.map((n) => el('p', { class: 'aide' }, n)))] : []),
      ...(pages.length ? pages : [el('p', { class: 'vide' }, date_ ? 'Aucune séance dans ces salles à cette date.' : 'Aucun cours dans ces salles.')]));
    annoncer(`${pages.length} planning${pages.length > 1 ? 's' : ''} affiché${pages.length > 1 ? 's' : ''}, ${periode}.`);
  }

  await charger();
}
