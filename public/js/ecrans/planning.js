// Planning des salles : emploi du temps d'une salle (jours en colonnes) ou d'une journée (salles en colonnes).

import { annoncer, api, el, message } from '../commun.js';
import { etat } from '../etat.js';
import { JOURS } from '../fiches/valeurs.js';
import { icone } from '../icones.js';
import { amplitude, conflits, decaler, disposer, heureLisible, minutes } from '../planning/calculs.js';
import { couleurs } from '../statistiques/calculs.js';

const TYPES = { examen: 'Examen', location_salle: 'Location', evenement: 'Événement', reunion: 'Réunion', cours: 'Cours' };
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
    // Une couleur par département, la même sur toutes les planches.
    const departements = [...new Map(d.occupations.filter((o) => o.departement_id).map((o) => [o.departement_id, o.departement]))]
      .sort((a, b) => collateur.compare(a[1], b[1])).map(([cle, libelle]) => ({ cle, libelle }));
    const couleur = couleurs(departements.slice(0, 8), new Map());
    const periode = date_ ? `Semaine du ${dateLongue.format(enDate(d.lundi))}` : `Semaine type ${d.annee?.libelle ?? ''}`;
    const nomJour = (j) => (date_ ? `${JOURS[j - 1]} ${jourMois.format(enDate(decaler(d.lundi, j - 1)))}` : JOURS[j - 1]);
    const fermeture = (j, siteId) => d.fermetures.find((f) => f.jour === j && (!f.site_id || f.site_id === siteId))?.libelle;

    const planche = (titre, colonnes) => {
      const siennes = colonnes.flatMap((c) => c.occupations);
      const presents = departements.filter((x) => siennes.some((o) => o.departement_id === x.cle));
      return el('section', { class: 'panneau planche', 'aria-label': `Planning : ${titre}` },
        el('div', { class: 'planche-titre' }, el('h2', {}, titre), el('p', { class: 'aide' }, `${etat.compte.organisation.nom} · ${periode}`)),
        grille(colonnes, amplitude(siennes), couleur, enConflit),
        presents.length ? el('ul', { class: 'legende-series', 'aria-label': 'Couleurs : départements' }, presents.map((x) => el('li', {}, el('span', { class: `pastille serie-${couleur(x.cle)}`, 'aria-hidden': 'true' }), x.libelle))) : '');
    };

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

/** La grille : heures à gauche, une colonne par jour ou par salle, chaque occupation à sa hauteur exacte. */
function grille(colonnes, { debut, fin }, couleur, enConflit) {
  const total = (fin - debut) * 60;
  const position = (noeud, proprietes) => {
    // Par le CSSOM : la politique de sécurité des pages peut refuser un attribut style.
    for (const [nom, valeur] of Object.entries(proprietes)) noeud.style.setProperty(nom, valeur);
    return noeud;
  };
  const pourcent = (m) => `${(100 * (m - debut * 60)) / total}%`;
  const heures = Array.from({ length: fin - debut + 1 }, (_, i) => debut + i);

  const bloc = ({ o, voie, voies }) => {
    const plage = `${heureLisible(o.debut)} – ${heureLisible(o.fin)}`;
    const sujet = o.discipline ?? o.libelle ?? TYPES[o.type] ?? o.type;
    const precision = o.type === 'cours' ? null : TYPES[o.type];
    const dates = [o.du && `à partir du ${jourMois.format(enDate(o.du))}`, o.au && `jusqu’au ${jourMois.format(enDate(o.au))}`].filter(Boolean).join(', ');
    const info = [o.libelle && o.libelle !== sujet ? o.libelle : null, dates, enConflit.has(o.id) && 'Chevauche un autre cours dans cette salle'].filter(Boolean).join(' · ');
    const court = minutes(o.fin) - minutes(o.debut) < 60;
    return position(el('li', { class: 'creneau' },
      el('a', {
        href: `#cours/${o.entite}/${o.id}`, 'data-info': `${plage}, ${sujet}${o.enseignant ? `, ${o.enseignant}` : ''}${info ? `. ${info}` : ''}. Cliquez pour modifier.`,
        class: `creneau-carte serie-${o.departement_id ? couleur(o.departement_id) : 0}${court ? ' court' : ''}${enConflit.has(o.id) ? ' conflit' : ''}`,
      },
      el('span', { class: 'creneau-heure' }, plage), ' ',
      el('strong', {}, precision && precision !== sujet ? `${precision} : ${sujet}` : sujet), ' ',
      o.enseignant ? el('span', {}, o.enseignant) : '',
      dates ? el('small', {}, ` (${dates})`) : '')),
    { top: pourcent(minutes(o.debut)), height: `${(100 * (minutes(o.fin) - minutes(o.debut))) / total}%`, left: `${(100 * voie) / voies}%`, width: `${100 / voies}%` });
  };

  return position(el('div', { class: 'planning', role: 'region', 'aria-label': 'Emploi du temps', tabindex: '0' },
    el('div', { class: 'planning-heures', 'aria-hidden': 'true' }, heures.map((h) => position(el('span', {}, `${h}h`), { top: pourcent(h * 60) }))),
    colonnes.map((c) => el('section', { class: `planning-colonne${c.ferme ? ' ferme' : ''}`, 'aria-label': [c.titre, c.detail].filter(Boolean).join(', ') },
      el('h3', {}, c.titre, c.detail ? el('small', {}, c.detail) : '', c.ferme ? el('small', { class: 'fermeture' }, `Fermé : ${c.ferme}`) : ''),
      el('ul', { class: 'planning-piste' }, disposer(c.occupations).map(bloc))))),
  { '--nb-heures': fin - debut, '--nb-colonnes': colonnes.length });
}
