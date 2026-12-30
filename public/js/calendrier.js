// Calendrier officiel d'une année scolaire : vacances de l'académie (Éducation nationale) et
// jours fériés. Périodes d'activité et ponts se cochent ou se décochent ; à l'application,
// tous les jours fériés de l'année deviennent d'office des jours fermés.

import { annoncer, api, el, message } from './commun.js';

const MEMOIRE = 'calendrier.academie';
const FORMAT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const date = (iso) => FORMAT.format(new Date(`${iso}T00:00:00Z`));
const plage = (debut, fin) => (debut === fin ? date(debut) : `du ${date(debut)} au ${date(fin)}`);

/**
 * Panneau « Calendrier officiel » de la fiche année scolaire.
 * `apres(texte)` : appelé après l'ajout, pour annoncer le résultat et redessiner la fiche.
 */
export function panneauCalendrier(annee, apres) {
  const titre = el('h3', { id: 'titre-calendrier' }, 'Calendrier officiel');
  const academie = el('select', { name: 'academie', required: true }, el('option', { value: '' }, 'Chargement…'));
  const alsace = el('input', { type: 'checkbox', name: 'alsaceMoselle' });
  const zoneMessage = el('div');
  const resultats = el('div');
  const bouton = el('button', { type: 'submit', class: 'secondaire' }, 'Proposer');
  const formulaire = el('form', { class: 'barre', novalidate: true },
    el('label', {}, 'Académie', academie),
    el('label', { class: 'choix' }, alsace, 'Alsace-Moselle (Vendredi saint et 26 décembre fériés)'),
    bouton);

  // Académie et Alsace-Moselle : réglages de l'établissement (Informations), sinon le dernier choix ici.
  const reglages = api('GET', '/fiches/socle.organisation?limite=1').then(({ lignes }) => lignes[0] ?? {}, () => ({}));
  Promise.all([api('GET', '/calendrier/academies'), reglages]).then(
    ([liste, organisation]) => {
      alsace.checked = [true, 'true'].includes(organisation.alsace_moselle);
      const choisie = organisation.academie || localStorage.getItem(MEMOIRE);
      academie.replaceChildren(el('option', { value: '' }, 'Choisir…'),
        ...liste.map((a) => el('option', { value: a, selected: a === choisie }, a)));
    },
    (erreur) => {
      academie.replaceChildren(el('option', { value: '' }, 'Indisponible'));
      bouton.disabled = true;
      message(zoneMessage, erreur.message);
    });

  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    zoneMessage.replaceChildren();
    if (!academie.value) return message(zoneMessage, 'Choisissez l’académie de l’établissement.');
    localStorage.setItem(MEMOIRE, academie.value);
    bouton.disabled = true;
    resultats.replaceChildren(el('p', { class: 'chargement' }, 'Interrogation du calendrier officiel…'));
    try {
      const p = await api('GET', `/calendrier/annees/${annee.id}/propositions?academie=${encodeURIComponent(academie.value)}&alsaceMoselle=${alsace.checked}`);
      resultats.replaceChildren(...afficherPropositions(annee, p, alsace.checked, apres));
      const nouveaux = [...p.periodes, ...p.feries, ...p.ponts].filter((x) => !x.existe).length;
      annoncer(`${p.vacances.length} vacances trouvées pour l’académie de ${p.academie} ; ${nouveaux} ajout${nouveaux > 1 ? 's' : ''} proposé${nouveaux > 1 ? 's' : ''}.`);
    } catch (erreur) {
      resultats.replaceChildren();
      message(zoneMessage, erreur.message);
    } finally {
      bouton.disabled = false;
    }
  });

  return el('section', { class: 'panneau', 'aria-labelledby': 'titre-calendrier' },
    titre,
    el('p', { class: 'aide' },
      'Vacances scolaires de votre académie (ministère de l’Éducation nationale) et jours fériés de l’année. ',
      'Les cours ont lieu entre deux vacances : elles deviennent des périodes d’activité, à choisir, comme les ponts. ',
      'Les jours fériés sont déjà ajoutés aux jours fermés à la création de l’année ; ceux qui auraient été retirés sont rajoutés ici.'),
    formulaire, zoneMessage, resultats);
}

function afficherPropositions(annee, p, alsaceMoselle, apres) {
  if (!p.vacances.length) {
    return [el('p', { class: 'message info' }, `Le calendrier officiel ${p.annee.anneeScolaire} n’est pas (encore) publié pour l’académie de ${p.academie}.`)];
  }
  const zoneMessage = el('div');
  const dejaPresent = (existe) => (existe ? el('span', { class: 'badge neutre' }, 'déjà présent') : '');
  const case_ = (nom, valeur, existe, ...texte) =>
    el('li', {}, el('label', { class: 'choix' },
      el('input', { type: 'checkbox', name: nom, value: valeur, checked: !existe, disabled: existe }),
      el('span', {}, ...texte, dejaPresent(existe))));
  const nouveauxFeries = p.feries.filter((x) => !x.existe).length;

  const form = el('form', { class: 'calendrier-propositions', novalidate: true },
    el('div', { class: 'grille-calendrier' },
      el('section', { 'aria-labelledby': 'titre-vacances' },
        el('h4', { id: 'titre-vacances' }, `Vacances ${p.annee.anneeScolaire} — académie de ${p.academie}`),
        el('ul', { class: 'liste-simple' }, p.vacances.map((v) => el('li', {}, el('strong', {}, v.libelle), ' : ', plage(v.debut, v.fin))))),
      el('fieldset', {},
        el('legend', {}, 'Périodes d’activité proposées'),
        el('ul', { class: 'liste-simple' }, p.periodes.map((x, i) =>
          case_('periode', i, x.existe, el('strong', {}, x.libelle), ' : ', plage(x.debut, x.fin))))),
      el('div', { class: 'pile' },
        el('section', { 'aria-labelledby': 'titre-feries' },
          el('h4', { id: 'titre-feries' }, `Jours fériés${alsaceMoselle ? ' (Alsace-Moselle)' : ''} — ajoutés d’office`),
          el('ul', { class: 'liste-simple' }, p.feries.map((x) =>
            el('li', {}, el('strong', {}, x.libelle), ' : ', date(x.date), dejaPresent(x.existe))))),
        p.ponts.length
          ? el('fieldset', {},
              el('legend', {}, 'Ponts proposés'),
              el('ul', { class: 'liste-simple' }, p.ponts.map((x, i) =>
                case_('pont', i, x.existe, el('strong', {}, x.libelle), ' : ', date(x.date)))))
          : '')),
    zoneMessage,
    el('div', { class: 'actions' }, el('button', { type: 'submit' },
      nouveauxFeries ? `Appliquer le calendrier (dont ${nouveauxFeries} jour${nouveauxFeries > 1 ? 's' : ''} férié${nouveauxFeries > 1 ? 's' : ''})` : 'Appliquer le calendrier'),
      el('button', { type: 'button', class: 'secondaire', onclick: () => {
        if (form.querySelector('button[type=submit]').disabled) return; // ajout en cours
        const panneau = form.closest('.panneau');
        form.remove();
        panneau.querySelector('select[name=academie]').focus();
      } }, 'Annuler')));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const coches = (nom) => [...form.querySelectorAll(`input[name=${nom}]:checked:not(:disabled)`)].map((c) => Number(c.value));
    const periodes = coches('periode').map((i) => p.periodes[i]).map(({ libelle, debut, fin }) => ({ libelle, debut, fin }));
    const ponts = coches('pont').map((i) => p.ponts[i]).map(({ date: d, libelle }) => ({ date: d, libelle }));
    if (!periodes.length && !ponts.length && !nouveauxFeries) return message(zoneMessage, 'Tout est déjà dans l’année : rien à ajouter.');
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    try {
      const r = await api('POST', `/calendrier/annees/${annee.id}`, { periodes, ponts, alsaceMoselle });
      const n = (x, un, plusieurs) => `${x} ${x > 1 ? plusieurs : un}`;
      await apres(`Ajouté à ${annee.libelle} : ${n(r.periodes, 'période d’activité', 'périodes d’activité')}, `
        + `${n(r.joursFeries, 'jour férié', 'jours fériés')} et ${n(r.ponts, 'pont', 'ponts')} en jours fermés.`);
    } catch (erreur) {
      message(zoneMessage, erreur.message);
      bouton.disabled = false;
    }
  });
  return [form];
}
