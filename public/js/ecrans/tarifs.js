// Tarifs : la grille de l'année et le tarif calculé de chaque élève. Rien n'est facturé ici.
// Adresses : #tarifs, #tarifs/eleve/<id de l'inscription>, #tarifs/grille

import { annoncer, api, el, message } from '../commun.js';
import { avertir, confirmer } from '../dialogues.js';
import { peut } from '../etat.js';
import { pour } from '../formulaires.js';
import { icone } from '../icones.js';

const FORMULES = {
  initiation: 'Initiation (éveil)', parcours: 'Parcours (certifiant, non certifiant, adulte)', atelier: 'Atelier hors cursus', inclusif: 'Parcours inclusif', chamd: 'CHAMD',
};
const FILTRES = { manques: 'À compléter', prets: 'Calculés', '': 'Tous' };
/** Au-delà, la recherche va plus vite que le défilement. */
const MAX_LIGNES = 200;

const s = (n) => (n > 1 ? 's' : '');
const compter = (n, mot) => `${n} ${mot}${s(n)}`;
const formatEuros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
export const euros = (centimes) => formatEuros.format(centimes / 100);
const dateFr = (d) => (d ? d.split('-').reverse().join('/') : '');
const badge = (texte, genre = '') => el('span', { class: `badge ${genre}` }, texte);
const sansAccent = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Réglages gardés quand on revient d'une fiche. */
const etat = { annee: '', filtre: 'manques', recherche: '' };

export async function afficherTarifs(zone, [vue, id]) {
  if (vue === 'eleve' && id) return afficherEleve(zone, id);
  const actuel = vue === 'grille' ? 'grille' : '';
  zone.append(el('nav', { class: 'onglets', 'aria-label': 'Rubriques des tarifs' },
    [['', 'Élèves'], ['grille', 'Grille tarifaire']].map(([v, titre]) => el('a', { href: `#tarifs${v ? `/${v}` : ''}`, 'aria-current': v === actuel ? 'page' : undefined }, titre))));
  const contenu = el('div');
  zone.append(contenu);
  await (actuel === 'grille' ? afficherGrille : afficherEleves)(contenu);
}

const choixAnnee = (d, apres) => el('label', {}, 'Année scolaire', el('select', { onchange: (e) => {
  etat.annee = e.target.value;
  apres().catch((erreur) => avertir(erreur.message));
} }, d.annees.map((a) => el('option', { value: a.id, selected: a.id === d.annee }, a.libelle))));
const parAnnee = () => (etat.annee ? `?annee=${etat.annee}` : '');
const aucuneAnnee = () => el('p', { class: 'message info' }, el('span', {}, 'Aucune année scolaire. Créez-la dans ', el('a', { href: '#etablissement/socle.annee_scolaire' }, 'Mon établissement'), '.'));

// --- Élèves -------------------------------------------------------------------------------

async function afficherEleves(zone) {
  const d = await api('GET', `/tarifs/eleves${parAnnee()}`);
  if (!d.annee) return zone.replaceChildren(aucuneAnnee());
  const recharger = () => afficherEleves(zone);
  if (d.sansGrille) {
    return zone.replaceChildren(el('div', { class: 'panneau appel-filtres' }, choixAnnee(d, recharger)),
      el('p', { class: 'message info' }, el('span', {}, 'Cette année n’a pas encore de grille tarifaire. ', el('a', { href: '#tarifs/grille' }, 'Enregistrer la grille'), '.')));
  }
  const liste = el('div');
  const montrer = () => {
    const mots = sansAccent(etat.recherche).split(/\s+/).filter(Boolean);
    const trouves = d.eleves.filter((e) => (etat.filtre === '' || (etat.filtre === 'manques') === e.tarif.manques.length > 0) && mots.every((m) => sansAccent(e.eleve).includes(m)));
    const prets = d.eleves.filter((e) => !e.tarif.manques.length);
    liste.replaceChildren(
      el('p', { class: 'aide', role: 'status' }, `${compter(trouves.length, 'élève')} affiché${s(trouves.length)}. En tout : ${prets.length} tarif${s(prets.length)} calculé${s(prets.length)} sur ${d.eleves.length}, soit ${euros(prets.reduce((n, e) => n + e.tarif.total, 0))}.`),
      trouves.length ? el('ul', { class: 'appel-suivi' }, trouves.slice(0, MAX_LIGNES).map((e) => ligneEleve(e, d)))
        : el('p', { class: 'vide' }, d.eleves.length ? 'Aucun élève ne correspond.' : 'Aucun élève inscrit cette année.'),
      trouves.length > MAX_LIGNES ? el('p', { class: 'aide' }, `Seuls les ${MAX_LIGNES} premiers sont affichés : cherchez un nom.`) : '');
  };
  zone.replaceChildren(
    el('div', { class: 'panneau appel-filtres' }, choixAnnee(d, recharger),
      el('label', {}, 'Afficher', el('select', { onchange: (e) => { etat.filtre = e.target.value; montrer(); } },
        Object.entries(FILTRES).map(([v, t]) => el('option', { value: v, selected: v === etat.filtre }, t)))),
      el('label', {}, 'Élève', el('input', { type: 'search', value: etat.recherche, oninput: (e) => { etat.recherche = e.target.value; montrer(); } }))),
    liste);
  montrer();
}

function ligneEleve(e, d) {
  const li = el('li', { class: 'panneau' });
  const zoneMessage = el('div', { class: 'pleine' });
  const lien = `#tarifs/eleve/${e.id}`;
  const dessiner = (x, focus) => {
    const t = x.tarif;
    const formule = el('select', { disabled: !peut('facturation.emettre') || x.cloturee, 'aria-label': `Formule de ${x.eleve}`, onchange: async () => {
      formule.disabled = true;
      try {
        const maj = await api('PATCH', `/tarifs/eleves/${x.id}`, { formule: formule.value });
        d.eleves[d.eleves.findIndex((y) => y.id === x.id)] = maj;
        zoneMessage.replaceChildren();
        // La ligne reste à sa place, même si elle ne répond plus au filtre : on enchaîne sans que la liste saute.
        dessiner(maj, true);
        annoncer(maj.tarif.manques.length ? `${x.eleve} : ${maj.tarif.manques.join(', ')}.` : `${x.eleve} : ${euros(maj.tarif.total)}.`);
      } catch (erreur) {
        dessiner(x, true);
        message(zoneMessage, erreur.message);
      }
    } }, x.formule ? '' : el('option', { value: '', selected: true, disabled: true }, 'Choisir la formule'),
    Object.entries(FORMULES).map(([v, titre]) => el('option', { value: v, selected: v === x.formule }, titre)));
    li.replaceChildren(
      el('div', {}, el('a', { href: lien }, el('strong', {}, x.eleve)), ' ', x.statut === 'demission' ? badge('Démission', 'neutre') : '',
        el('p', { class: 'aide' }, [`Tarif ${t.tranche}`, x.quotient === null && 'sans justificatif', t.adulte !== null && (t.adulte ? 'adulte' : 'enfant'), t.trimestres < 3 && `arrivée le ${dateFr(x.inscription)}`].filter(Boolean).join(' · ')),
        t.manques.length ? el('p', {}, t.manques.flatMap((m) => [badge(m, 'inactif'), ' '])) : ''),
      el('div', { class: 'appel-justifier' }, formule,
        el('strong', { class: 'tarif-montant' }, t.manques.length ? '—' : euros(t.total)),
        el('a', { href: lien, class: 'bouton secondaire' }, 'Détail', pour(x.eleve))), zoneMessage);
    if (focus) formule.focus();
  };
  dessiner(e);
  return li;
}

// --- Un élève -----------------------------------------------------------------------------

/** Lignes du calcul, réutilisées dans le dossier de l'élève. */
export function detailTarif(t) {
  return [
    t.lignes.length ? el('dl', { class: 'dossier-lignes tarif-lignes' }, t.lignes.flatMap((l) => [el('dt', {}, l.libelle), el('dd', {}, euros(l.montant))])) : '',
    t.manques.length ? el('ul', { class: 'dossier-liste' }, t.manques.map((m) => el('li', {}, badge(m, 'inactif')))) : '',
    t.lignes.length ? el('p', { class: 'dossier-total' }, t.manques.length ? 'Total provisoire ' : 'Total de l’année ', el('strong', {}, euros(t.total))) : '',
  ];
}

const enCentimes = (champ) => (champ.value.trim() === '' ? null : Math.round(champ.valueAsNumber * 100));

async function afficherEleve(zone, id) {
  let x = await api('GET', `/tarifs/eleves/${id}`);
  zone.append(el('a', { href: '#tarifs', class: 'retour' }, icone('retour'), 'Retour : Tarifs'));
  if (!x.tarif) return zone.append(el('p', { class: 'message info' }, el('span', {}, `L’année ${x.annee_libelle} n’a pas encore de grille tarifaire. `, el('a', { href: '#tarifs/grille' }, 'Enregistrer la grille'), '.')));
  const modifiable = peut('facturation.emettre') && !x.cloturee;

  const formule = el('select', { required: true }, x.formule ? '' : el('option', { value: '', selected: true, disabled: true }, 'Choisir'),
    Object.entries(FORMULES).map(([v, t]) => el('option', { value: v, selected: v === x.formule }, t)));
  const sup = el('input', { type: 'number', min: 0, max: 5, step: 1, required: true, value: x.supplements.length });
  const dates = Array.from({ length: 5 }, (_, i) => el('input', { type: 'date', value: x.supplements[i] ?? '' }));
  const champsDates = dates.map((d, i) => el('label', {}, `Discipline supplémentaire ${i + 1}, commencée le`, d, el('small', { class: 'aide' }, 'Vide = depuis l’inscription. En cours d’année : prorata par trimestre.')));
  const mdph = el('input', { type: 'date', value: x.mdphVueLe ?? '' });
  const location = el('input', { type: 'checkbox', checked: x.location });
  const trajet = el('input', { type: 'checkbox', checked: x.trajet });
  const premiere = el('select', {}, [['', `Automatique (${x.premiereDeduite ? 'oui' : 'non'})`], ['true', 'Oui'], ['false', 'Non']]
    .map(([v, t]) => el('option', { value: v, selected: v === String(x.premiereChoisie ?? '') }, t)));
  const quotient = el('input', { type: 'number', min: 0, max: 1000000, step: 0.01, value: x.quotient === null ? '' : x.quotient / 100, disabled: !x.foyer_id });
  const champSup = el('label', {}, 'Disciplines supplémentaires', sup);
  const champMdph = el('label', {}, 'Attestation MDPH vue le', mdph, el('small', { class: 'aide' }, 'Notez la date, ne gardez pas le document : c’est une donnée de santé.'));
  const champTrajet = el('label', { class: 'choix pleine' }, trajet, 'Tous ses cours sont dans une commune à plus de 10 km de son domicile');
  const champPremiere = el('label', {}, 'Première inscription', premiere);
  const adapter = () => {
    champSup.hidden = !['parcours', 'chamd'].includes(formule.value);
    champsDates.forEach((c, i) => { c.hidden = champSup.hidden || !(i < Number(sup.value)); });
    champMdph.hidden = formule.value !== 'inclusif';
    champTrajet.hidden = formule.value === 'chamd';
    champPremiere.hidden = formule.value === 'chamd';
  };
  adapter();
  formule.addEventListener('change', adapter);
  sup.addEventListener('input', adapter);

  const resultat = el('div');
  const zoneMessage = el('div', { class: 'pleine' });
  const bouton = el('button', { type: 'submit' }, 'Enregistrer et calculer');
  const dessiner = () => {
    const t = x.tarif;
    resultat.replaceChildren(
      el('p', { class: 'aide tarif-liens' }, [`Tarif ${t.tranche}${x.quotient === null ? ' (sans justificatif de quotient)' : ''}`, t.adulte !== null && (t.adulte ? 'adulte' : 'enfant'),
        x.zone && `${x.zone}${x.horsTerritoire ? ' (hors communauté)' : ''}`].filter(Boolean).join(' · ')),
      t.trimestres < 3 ? el('p', {}, `Inscription le ${dateFr(x.inscription)} : ${t.trimestres === 1 ? 'un trimestre dû' : 'deux trimestres dus'} sur trois. `, el('a', { href: `#inscriptions/pedagogie.inscription/${x.id}` }, 'Corriger la date')) : '',
      ...detailTarif(t),
      x.trajet && x.horsTerritoire && x.formule !== 'chamd' ? el('p', { class: 'aide' }, 'La réduction « plus de 10 km » ne s’applique pas hors de la communauté de communes.') : '');
  };
  dessiner();
  const form = el('form', { novalidate: true }, el('fieldset', { class: 'formulaire grille tarif-champs', disabled: !modifiable },
    el('legend', { class: 'visuellement-cache' }, 'Situation de l’élève'),
    el('label', { class: 'pleine' }, 'Formule', formule), champSup, champsDates, champMdph, champPremiere,
    el('label', {}, 'Quotient familial mensuel (€)', quotient, el('small', { class: 'aide' }, x.foyer_id ? `${x.foyer} : vaut pour toute la famille. Vide = pas de justificatif CAF, tarif le plus haut.`
      : x.plusieurs_foyers ? 'Plusieurs foyers : choisissez le foyer payeur dans l’inscription.' : 'Aucun foyer : rattachez l’élève à une famille.')),
    el('label', { class: 'choix pleine' }, location, 'Location d’un instrument (1re année de pratique, selon le stock)'), champTrajet,
    zoneMessage, modifiable ? el('div', { class: 'actions pleine' }, bouton, el('a', { href: '#tarifs', class: 'bouton secondaire' }, 'Annuler')) : ''));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const faux = [formule, ...(champSup.hidden ? [] : [sup]), ...dates.filter((_, i) => !champsDates[i].hidden), ...(champMdph.hidden ? [] : [mdph]), quotient].find((c) => !c.validity.valid);
    if (faux) {
      message(zoneMessage, faux === formule ? 'Choisissez une formule.' : faux === sup ? 'Indiquez un nombre de disciplines entre 0 et 5.' : faux.type === 'date' ? 'Date incomplète.' : 'Quotient familial : un nombre positif, deux décimales au plus.');
      return faux.focus();
    }
    bouton.disabled = true;
    try {
      x = await api('PATCH', `/tarifs/eleves/${id}`, {
        formule: formule.value, supplements: champSup.hidden ? [] : dates.slice(0, Number(sup.value)).map((c) => c.value || null), location: location.checked, trajet: trajet.checked,
        premiereInscription: premiere.value === '' ? null : premiere.value === 'true',
        ...(champMdph.hidden ? {} : { mdphVueLe: mdph.value || null }), ...(x.foyer_id ? { quotient: enCentimes(quotient) } : {}),
      });
      dessiner();
      message(zoneMessage, x.tarif.manques.length ? 'Enregistré. Il reste des informations à compléter.' : `Enregistré : ${euros(x.tarif.total)}.`, 'succes');
    } catch (erreur) {
      message(zoneMessage, erreur.message);
    }
    bouton.disabled = false;
  });
  zone.append(
    el('h2', {}, x.eleve, ' ', badge(x.annee_libelle, 'neutre')),
    el('p', { class: 'tarif-liens' }, el('a', { href: `#personnes/personnes.eleve/${x.eleve_id}` }, 'Dossier de l’élève'), ' · ', el('a', { href: `#inscriptions/pedagogie.inscription/${x.id}` }, 'Inscription'),
      x.foyer_id ? [' · ', el('a', { href: `#personnes/personnes.foyer/${x.foyer_id}` }, x.foyer)] : ''),
    el('div', { class: 'tarif-eleve' }, el('section', { class: 'panneau', 'aria-label': 'Situation' }, el('h3', {}, 'Situation'), form),
      el('section', { class: 'panneau', 'aria-label': 'Tarif calculé' }, el('h3', {}, 'Tarif calculé'), resultat)));
}

// --- Grille -------------------------------------------------------------------------------

const PAR_TRANCHE = [
  ['Initiation artistique, danse et musique', 'initiation'], ['Parcours, enfant', 'parcoursEnfant'], ['Parcours, adulte', 'parcoursAdulte'],
  ['Atelier, enfant', 'atelierEnfant'], ['Atelier, adulte', 'atelierAdulte'],
  ['Discipline supplémentaire, enfant', 'supplementEnfant'], ['Discipline supplémentaire, adulte', 'supplementAdulte'], ['Location d’instrument', 'location'],
];
const UNIQUES = [
  ['inclusif', 'Parcours inclusif (€)'], ['fraisPremiere', 'Frais administratifs, 1re inscription (€)'], ['fraisChamd', 'Frais administratifs CHAMD, chaque année (€)'],
  ['majorationHors', 'Majoration hors communauté de communes (%)'], ['reductionTrajet', 'Réduction plus de 10 km (%)'],
];

async function afficherGrille(zone) {
  const d = await api('GET', `/tarifs/grille${parAnnee()}`);
  if (!d.annee) return zone.replaceChildren(aucuneAnnee());
  const annee = d.annees.find((a) => a.id === d.annee);
  const g = d.grille ?? d.proposition.grille;
  const modifiable = peut('etablissement.parametrer') && !annee.cloturee;
  const nombre = (valeur, nom, plus = {}) => el('input', { type: 'number', min: 0, max: 1000000, step: 0.01, required: true, value: valeur, 'aria-label': nom, ...plus });
  const seuils = g.seuils.map((v, i) => nombre(v / 100, `Quotient maximum du tarif ${String.fromCharCode(65 + i)}, en euros`));
  const lettres = [...g.seuils, 0].map((_, i) => String.fromCharCode(65 + i));
  const prix = Object.fromEntries(PAR_TRANCHE.map(([titre, cle]) => [cle, g[cle].map((v, i) => nombre(v / 100, `${titre}, tarif ${lettres[i]}, en euros`))]));
  const estTaux = (cle) => cle === 'majorationHors' || cle === 'reductionTrajet';
  const uniques = Object.fromEntries(UNIQUES.map(([cle, titre]) => [cle, estTaux(cle) ? nombre(g[cle], titre, { min: 0.01, max: 100 }) : nombre(g[cle] / 100, titre)]));
  const zoneMessage = el('div');
  const bouton = el('button', { type: 'submit' }, 'Enregistrer la grille');

  const form = el('form', { novalidate: true }, el('fieldset', { class: 'formulaire tarif-grille', disabled: !modifiable }, el('legend', { class: 'visuellement-cache' }, `Grille ${annee.libelle}`),
    el('div', { class: 'tableau', tabindex: '0', role: 'region', 'aria-label': 'Prix par tranche de quotient familial' }, el('table', {},
      el('caption', { class: 'visuellement-cache' }, 'Prix par tranche de quotient familial, en euros'),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Forfait annuel (€)'), lettres.map((l) => el('th', { scope: 'col' }, `Tarif ${l}`)))),
      el('tbody', {},
        el('tr', {}, el('th', { scope: 'row' }, 'Quotient mensuel jusqu’à'), seuils.map((c) => el('td', {}, c)), el('td', {}, 'au-delà, ou sans justificatif')),
        PAR_TRANCHE.map(([titre, cle]) => el('tr', {}, el('th', { scope: 'row' }, titre), prix[cle].map((c) => el('td', {}, c))))))),
    el('div', { class: 'tarif-uniques' }, UNIQUES.map(([cle, titre]) => el('label', {}, titre, uniques[cle]))),
    zoneMessage, modifiable ? el('div', { class: 'actions' }, bouton, el('button', { type: 'button', class: 'secondaire', onclick: () => afficherGrille(zone).catch((erreur) => avertir(erreur.message)) }, 'Annuler')) : ''));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const faux = [...form.querySelectorAll('input')].find((c) => !c.validity.valid);
    if (faux) {
      message(zoneMessage, `${faux.getAttribute('aria-label')} : ${faux.value === '' ? 'valeur manquante' : 'valeur invalide'}.`);
      return faux.focus();
    }
    if (d.grille && !(await confirmer('Le tarif calculé de tous les élèves de cette année suivra la nouvelle grille. Les factures déjà émises ne changent pas.', 'Enregistrer'))) return;
    bouton.disabled = true;
    try {
      await api('POST', `/tarifs/grille/${d.annee}`, {
        seuils: seuils.map(enCentimes), ...Object.fromEntries(PAR_TRANCHE.map(([, cle]) => [cle, prix[cle].map(enCentimes)])),
        ...Object.fromEntries(UNIQUES.map(([cle]) => [cle, estTaux(cle) ? uniques[cle].valueAsNumber : enCentimes(uniques[cle])])),
      });
      await afficherGrille(zone);
      zone.prepend(el('p', { class: 'message succes', role: 'status' }, `Grille ${annee.libelle} enregistrée.`));
      scrollTo(0, 0);
    } catch (erreur) {
      bouton.disabled = false;
      message(zoneMessage, erreur.message);
    }
  });
  zone.replaceChildren(
    el('div', { class: 'panneau appel-filtres' }, choixAnnee(d, () => afficherGrille(zone))),
    d.grille ? '' : el('p', { class: 'message info' }, `Pas encore de grille pour ${annee.libelle}. ${d.proposition.origine ? `Celle de ${d.proposition.origine} est reprise ci-dessous` : 'La grille 2026-2027 du conservatoire est reprise ci-dessous'} : vérifiez chaque montant, puis enregistrez.`),
    annee.cloturee ? el('p', { class: 'message info' }, 'Année clôturée : la grille ne change plus.') : '',
    el('section', { class: 'panneau', 'aria-label': `Grille tarifaire ${annee.libelle}` }, el('h2', {}, `Grille tarifaire ${annee.libelle}`), form,
      el('p', { class: 'aide' }, 'La majoration s’applique aux communes des zones tarifaires marquées « Hors communauté de communes » dans ', el('a', { href: '#etablissement/finance.zone_tarif' }, 'Mon établissement'), '.')));
}
