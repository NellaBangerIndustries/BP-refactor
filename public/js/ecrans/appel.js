// L'appel : séances du jour, liste des élèves, suivi des absences et création des séances de l'année.
// Adresses : #appel, #appel/seance/<id>, #appel/absences, #appel/annee

import { annoncer, api, el, message } from '../commun.js';
import { avertir, confirmer } from '../dialogues.js';
import { peut } from '../etat.js';
import { pour } from '../formulaires.js';
import { icone } from '../icones.js';
import { decaler } from '../planning/calculs.js';

const s = (n) => (n > 1 ? 's' : '');
const compter = (n, mot) => `${n} ${mot}${s(n)}`;
const dateLongue = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const enClair = (iso) => dateLongue.format(new Date(`${iso}T00:00:00Z`));
const bilan = (x) => (x.absents || x.retards ? [x.absents && compter(x.absents, 'absent'), x.retards && compter(x.retards, 'retard')].filter(Boolean).join(', ') : 'tous présents');

/** Jour affiché, gardé quand on revient d'une séance. */
let jourChoisi = null;
/** Résultat du dernier appel, montré au retour à la liste. */
let annonce = null;

export async function afficherAppel(zone, [vue, id], rafraichir) {
  if (vue === 'seance' && id) return afficherSeance(zone, id);
  // Un enseignant n'a que l'appel : pas d'onglets.
  const onglets = [['', 'Appel'], ...(peut('personnes.lire') ? [['absences', 'Absences']] : []), ...(peut('plannings.gerer') ? [['annee', 'Séances de l’année']] : [])];
  const actuel = onglets.some(([v]) => v === vue) ? vue : '';
  if (onglets.length > 1) {
    zone.append(el('nav', { class: 'onglets', 'aria-label': 'Rubriques de l’appel' },
      onglets.map(([v, titre]) => el('a', { href: `#appel${v ? `/${v}` : ''}`, 'aria-current': v === actuel ? 'page' : undefined }, titre))));
  }
  if (annonce) {
    zone.append(el('p', { class: 'message succes', role: 'status' }, annonce));
    annonce = null;
  }
  if (actuel === 'absences') return afficherAbsences(zone);
  if (actuel === 'annee') return afficherAnnee(zone);
  return afficherJour(zone, rafraichir);
}

// --- Séances du jour ----------------------------------------------------------------------

async function afficherJour(zone, rafraichir) {
  const d = await api('GET', `/appel${jourChoisi ? `?date=${jourChoisi}` : ''}`);
  if (!d.relie) {
    return zone.append(el('p', { class: 'message info' }, 'Votre compte n’est relié à aucune fiche enseignant : vos séances ne peuvent pas s’afficher. Demandez au secrétariat de créer votre accès depuis votre fiche enseignant.'));
  }
  const aller = (jour) => {
    jourChoisi = jour === d.aujourdhui ? null : jour;
    return rafraichir();
  };
  const carte = (x, avecDate) => {
    const annulee = x.statut === 'annulee' || x.statut === 'reportee';
    const contenu = [
      el('span', { class: 'appel-heure' }, avecDate ? `${enClair(x.date)}, ${x.debut}` : `${x.debut} – ${x.fin}`),
      el('strong', {}, x.cours),
      el('span', { class: 'aide' }, [d.toutes && x.enseignant, x.salle, compter(x.eleves, 'élève')].filter(Boolean).join(' · ')),
      annulee ? el('span', { class: 'badge neutre' }, x.statut === 'annulee' ? 'Annulée' : 'Reportée')
        : x.fait ? el('span', { class: 'badge' }, `Appel fait : ${bilan(x)}`)
          : x.date > d.aujourdhui ? el('span', { class: 'aide' }, 'À venir')
            : x.eleves ? el('span', { class: 'badge inactif' }, 'Appel à faire') : '',
    ];
    return el('li', {}, annulee || x.date > d.aujourdhui ? el('div', { class: 'appel-seance' }, contenu) : el('a', { class: 'appel-seance', href: `#appel/seance/${x.id}` }, contenu));
  };
  const auj = d.jour === d.aujourdhui;
  zone.append(
    el('div', { class: 'appel-jour' },
      el('button', { type: 'button', class: 'secondaire', 'aria-label': 'Jour précédent', onclick: () => aller(decaler(d.jour, -1)) }, icone('retour')),
      el('h2', {}, auj ? `Aujourd’hui, ${enClair(d.jour)}` : enClair(d.jour)),
      el('button', { type: 'button', class: 'secondaire', 'aria-label': 'Jour suivant', onclick: () => aller(decaler(d.jour, 1)) }, icone('suivant')),
      auj ? '' : el('button', { type: 'button', class: 'secondaire', onclick: () => aller(d.aujourdhui) }, 'Aujourd’hui')),
    d.seances.length ? el('ul', { class: 'appel-liste' }, d.seances.map((x) => carte(x)))
      : el('p', { class: 'vide' }, 'Aucune séance ce jour-là.',
        peut('plannings.gerer') ? [' ', el('a', { href: '#appel/annee' }, 'Créer les séances de l’année')] : ''));
  if (d.oublies.length) {
    zone.append(el('section', { class: 'panneau', 'aria-labelledby': 'titre-oublies' },
      el('h2', { id: 'titre-oublies' }, `${compter(d.oublies.length, 'appel')} non fait${s(d.oublies.length)} depuis 14 jours`),
      el('ul', { class: 'appel-liste' }, d.oublies.map((x) => carte(x, true)))));
  }
}

// --- Appel d'une séance -------------------------------------------------------------------

async function afficherSeance(zone, id) {
  const { seance: x, eleves } = await api('GET', `/appel/seances/${id}`);
  const annulee = x.statut === 'annulee' || x.statut === 'reportee';
  zone.append(
    el('a', { href: '#appel', class: 'retour' }, icone('retour'), 'Retour aux séances'),
    el('div', { class: 'titre-fiche' }, el('div', {}, el('h2', {}, x.cours),
      el('p', { class: 'aide' }, [`${enClair(x.date)}, ${x.debut} – ${x.fin}`, x.salle, x.enseignant].filter(Boolean).join(' · ')))));
  if (annulee || x.future) return zone.append(el('p', { class: 'message info' }, annulee ? 'Cette séance est annulée ou reportée : il n’y a pas d’appel à faire.' : 'L’appel se fera le jour de la séance.'));
  if (!eleves.length) return zone.append(el('p', { class: 'vide' }, 'Aucun élève inscrit à ce cours à cette date.'));

  const resume = el('p', { class: 'appel-resume', role: 'status' });
  const zoneMessage = el('div');
  const bouton = el('button', { type: 'submit', class: 'accent' }, x.fait ? 'Corriger l’appel' : 'Valider l’appel');
  const lignes = eleves.map((e) => {
    const minutes = el('input', { type: 'number', inputmode: 'numeric', min: 1, max: 600, value: e.retard ?? 5, 'aria-label': `Minutes de retard de ${e.prenom} ${e.nom}` });
    const zoneMinutes = el('label', { class: 'appel-minutes' }, minutes, 'min');
    const choix = (valeur, texte) => el('label', { class: `appel-${valeur}` },
      el('input', { type: 'radio', class: 'visuellement-cache', name: e.id, value: valeur, checked: e.etat === valeur, disabled: e.verrouille }), el('span', {}, texte));
    const groupe = el('div', { class: 'segments' }, choix('present', 'Présent'), choix('absent', 'Absent'), choix('retard', 'Retard'));
    const noeud = el('li', {}, el('fieldset', {},
      el('legend', {}, el('strong', {}, `${e.prenom} ${e.nom}`), e.passage ? el('span', { class: 'aide' }, ` ${e.passage}`) : '', e.verrouille ? el('span', { class: 'aide' }, ' validé par le secrétariat') : ''),
      el('div', { class: 'appel-choix' }, groupe, zoneMinutes)));
    const etat = () => groupe.querySelector('input:checked').value;
    return { e, noeud, etat, minutes, zoneMinutes };
  });
  const actualiser = () => {
    for (const l of lignes) l.zoneMinutes.hidden = l.etat() !== 'retard';
    const n = (etat) => lignes.filter((l) => l.etat() === etat).length;
    resume.textContent = `${compter(eleves.length, 'élève')} : ${bilan({ absents: n('absent'), retards: n('retard') })}`;
  };
  const form = el('form', { class: 'appel-form', novalidate: true }, el('ul', { class: 'appel-eleves' }, lignes.map((l) => l.noeud)), zoneMessage,
    el('div', { class: 'appel-pied' }, resume, bouton));
  form.addEventListener('change', actualiser);
  form.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const fausse = lignes.find((l) => l.etat() === 'retard' && !(l.minutes.value && l.minutes.validity.valid));
    if (fausse) {
      message(zoneMessage, `Indiquez le retard de ${fausse.e.prenom} ${fausse.e.nom} en minutes, de 1 à 600.`);
      return fausse.minutes.focus();
    }
    bouton.disabled = true;
    message(zoneMessage, '');
    try {
      const r = await api('POST', `/appel/seances/${id}`, {
        absences: lignes.filter((l) => l.etat() !== 'present').map((l) => ({ inscriptionCoursId: l.e.id, retard: l.etat() === 'retard' ? Number(l.minutes.value) : null })),
      });
      annonce = `Appel enregistré, ${x.cours} : ${bilan(r)}.`;
      location.hash = '#appel';
    } catch (erreur) {
      // Réseau coupé en salle : la saisie reste à l'écran, il suffit de valider à nouveau.
      bouton.disabled = false;
      message(zoneMessage, erreur.message);
    }
  });
  actualiser();
  zone.append(form);
}

// --- Suivi des absences (secrétariat) -----------------------------------------------------

const filtres = { du: '', au: '', etat: 'a_valider' };
/** Envoyées par demande : au-delà, on clique une seconde fois. */
const MAX_VALIDATION = 100;

async function afficherAbsences(zone) {
  const contenu = el('div');
  const resultat = el('div');
  const du = el('input', { type: 'date', onchange: (e) => { filtres.du = e.target.value; charger(); } });
  const au = el('input', { type: 'date', onchange: (e) => { filtres.au = e.target.value; charger(); } });
  zone.append(el('div', { class: 'panneau appel-filtres' },
    el('label', {}, 'Afficher', el('select', { onchange: (e) => { filtres.etat = e.target.value; resultat.replaceChildren(); charger(); } },
      [['a_valider', 'À valider'], ['non_justifiees', 'Validées, non justifiées'], ['justifiees', 'Justifiées'], ['', 'Toutes']].map(([v, t]) => el('option', { value: v, selected: v === filtres.etat }, t)))),
    el('label', {}, 'Du', du), el('label', {}, 'Au', au)), resultat, contenu);

  /** Valide, puis dit exactement ce qui est parti : personne ne doit croire à tort une famille prévenue. */
  const valider = async (ids, renvoyer = false) => {
    const r = await api('POST', '/appel/absences/valider', { ids, renvoyer });
    const phrases = [
      r.validees && `${compter(r.validees, 'absence')} ou retard${s(r.validees)} validé${s(r.validees)}.`,
      r.prevenus && (r.reel ? `E-mail envoyé à la famille de ${compter(r.prevenus, 'élève')}.` : `Aucun e-mail n’est parti : aucun serveur d’envoi n’est configuré. ${compter(r.prevenus, 'famille')} à prévenir plus tard.`),
      r.echecs.length && `L’e-mail n’est pas parti pour : ${r.echecs.join(', ')}. Réessayez avec « Renvoyer l’e-mail ».`,
      r.partiels.length && `Un seul des responsables a pu être prévenu pour : ${r.partiels.join(', ')}. Appelez l’autre.`,
      r.sansAdresse.length && `Pas d’adresse e-mail, à appeler : ${r.sansAdresse.join(', ')}.`,
    ].filter(Boolean);
    await charger();
    message(resultat, phrases.join(' ') || 'Déjà traité par quelqu’un d’autre.', r.echecs.length || r.partiels.length || (r.prevenus && !r.reel) ? 'erreur' : 'succes');
    resultat.scrollIntoView({ block: 'nearest' });
  };

  let demande = 0;
  async function charger() {
    const numero = ++demande;
    try {
      const d = await api('GET', `/appel/absences?${new URLSearchParams(Object.entries(filtres).filter(([, v]) => v))}`);
      if (numero !== demande) return;
      du.value = d.du;
      au.value = d.au;
      contenu.replaceChildren(
        el('p', { class: 'aide', role: 'status' }, d.total ? `${d.total} absence${s(d.total)} ou retard${s(d.total)}.${d.total > d.absences.length ? ` Les ${d.absences.length} plus récents sont affichés : réduisez la période.` : ''}` : 'Rien sur cette période.'),
        toutValider(d.absences, valider),
        el('ul', { class: 'appel-suivi' }, d.absences.map((a) => ligneAbsence(a, d.motifs, charger, valider))),
        d.motifs.length ? '' : el('p', { class: 'aide' }, 'Pour choisir un motif, ajoutez des valeurs de type « motif_absence » dans ', el('a', { href: '#etablissement/socle.liste_valeur' }, 'Listes de valeurs'), '.'));
    } catch (erreur) {
      if (numero === demande) message(contenu, erreur.message);
    }
  }
  await charger();
}

/** Un seul geste pour la journée, avec le nombre de familles qui vont recevoir un message. */
function toutValider(absences, valider) {
  const lot = absences.filter((a) => !a.validee).slice(0, MAX_VALIDATION);
  if (lot.length < 2) return '';
  const eleves = new Set(lot.filter((a) => !a.retard && !a.justifiee && a.destinataires).map((a) => a.eleve_id)).size;
  const bouton = el('button', { type: 'button', class: 'accent' }, `Tout valider (${lot.length})`);
  bouton.addEventListener('click', async () => {
    if (!(await confirmer(eleves ? `Valider ces ${lot.length} lignes ? La famille de ${compter(eleves, 'élève')} recevra un e-mail tout de suite.` : `Valider ces ${lot.length} lignes ? Aucun e-mail ne partira.`, 'Valider'))) return;
    bouton.disabled = true;
    try {
      await valider(lot.map((a) => a.id));
    } catch (erreur) {
      bouton.disabled = false;
      await avertir(erreur.message);
    }
  });
  return el('div', { class: 'actions appel-tout' }, bouton);
}

function ligneAbsence(a, motifs, apres, valider) {
  const motif = motifs.length || a.motif_id
    ? el('select', { 'aria-label': `Motif, ${a.eleve}` }, el('option', { value: '' }, 'Motif non précisé'),
        [...motifs, ...(a.motif_id && !motifs.some((m) => m.id === a.motif_id) ? [{ id: a.motif_id, libelle: a.motif }] : [])].map((m) => el('option', { value: m.id, selected: m.id === a.motif_id }, m.libelle)))
    : null;
  const commentaire = el('input', { type: 'text', maxlength: 500, value: a.commentaire ?? '', placeholder: 'Commentaire', 'aria-label': `Commentaire, ${a.eleve}` });
  const zoneMessage = el('div', { class: 'pleine' });
  const boutons = [];
  const enregistrer = (justifiee, texte) => async () => {
    boutons.forEach((b) => { b.disabled = true; });
    try {
      await api('PATCH', `/appel/absences/${a.id}`, { justifiee, motifId: motif?.value || null, commentaire: commentaire.value });
      await apres();
      annoncer(`${a.eleve} : ${texte}`);
    } catch (erreur) {
      boutons.forEach((b) => { b.disabled = false; });
      message(zoneMessage, erreur.message);
    }
  };
  const envoyer = (renvoyer) => async () => {
    boutons.forEach((b) => { b.disabled = true; });
    try {
      await valider([a.id], renvoyer);
    } catch (erreur) {
      boutons.forEach((b) => { b.disabled = false; });
      message(zoneMessage, erreur.message);
    }
  };
  const previent = !a.retard && a.destinataires > 0;
  if (!a.validee) boutons.push(el('button', { type: 'button', onclick: envoyer(false), 'data-info': a.retard ? 'Un retard ne donne pas lieu à un e-mail.' : previent ? 'La famille reçoit un e-mail tout de suite.' : 'Aucune adresse e-mail pour cette famille : à appeler.' }, previent ? 'Valider et prévenir' : 'Valider', pour(a.eleve)));
  else if (previent && !a.justifiee && !a.prevenue_le) boutons.push(el('button', { type: 'button', class: 'secondaire', onclick: envoyer(true) }, 'Renvoyer l’e-mail', pour(a.eleve)));
  boutons.push(...(a.justifiee
    ? [el('button', { type: 'button', class: 'secondaire', onclick: enregistrer(true, 'modifications enregistrées.') }, 'Enregistrer', pour(a.eleve)),
      el('button', { type: 'button', class: 'secondaire', onclick: enregistrer(false, 'à justifier de nouveau.') }, 'Annuler la justification', pour(a.eleve))]
    : [el('button', { type: 'button', class: 'secondaire', 'data-info': 'La famille a donné une raison. Aucun e-mail ne part.', onclick: enregistrer(true, 'justifié.') }, 'Justifier', pour(a.eleve))]));
  return el('li', { class: 'panneau' },
    el('div', {}, el('a', { href: `#personnes/personnes.eleve/${a.eleve_id}` }, el('strong', {}, a.eleve)), ' ',
      a.retard ? el('span', { class: 'badge neutre' }, `Retard ${a.retard} min`) : el('span', { class: 'badge inactif' }, 'Absence'),
      el('p', { class: 'aide' }, `${enClair(a.date)}, ${a.heure} · ${a.cours}`),
      a.retard || a.justifiee ? '' : el('p', { class: 'aide' }, a.prevenue_le ? `Famille prévenue le ${a.prevenue_le.split('-').reverse().join('/')}`
        : !a.destinataires ? 'Pas d’adresse e-mail : à appeler' : a.validee ? 'Famille pas encore prévenue' : '')),
    el('div', { class: 'appel-justifier' }, motif ?? '', commentaire, boutons), zoneMessage);
}

// --- Séances de l'année -------------------------------------------------------------------

async function afficherAnnee(zone) {
  const annees = await api('GET', '/appel/annees');
  if (!annees.length) return zone.append(el('p', { class: 'message info' }, el('span', {}, 'Aucune année scolaire ouverte. Créez-la dans ', el('a', { href: '#etablissement/socle.annee_scolaire' }, 'Mon établissement'), '.')));
  const depuis = el('input', { type: 'date', required: true });
  const choix = el('select', { onchange: () => regler() }, annees.map((a) => el('option', { value: a.id }, a.libelle)));
  const remplacer = el('input', { type: 'checkbox' });
  const resultat = el('div', { class: 'appel-resultat' });
  const bouton = el('button', { type: 'submit' }, 'Vérifier');
  const regler = () => {
    const a = annees.find((x) => x.id === choix.value);
    Object.assign(depuis, { min: a.debut, max: a.fin, value: a.depuis });
    resultat.replaceChildren();
  };
  regler();
  const form = el('form', { class: 'formulaire grille', novalidate: true },
    el('label', {}, 'Année scolaire', choix), el('label', {}, 'À partir du', depuis),
    el('label', { class: 'choix pleine' }, remplacer, 'Refaire les séances à venir qui ne correspondent plus à leur cours'),
    el('div', { class: 'actions pleine' }, bouton));
  form.addEventListener('change', () => resultat.replaceChildren());
  const envoyer = async (chemin) => {
    const corps = { annee: choix.value, depuis: depuis.value, remplacer: remplacer.checked };
    return api('POST', chemin, corps);
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!depuis.value || !depuis.validity.valid) {
      message(resultat, 'Choisissez une date dans l’année scolaire.');
      return depuis.focus();
    }
    bouton.disabled = true;
    try {
      const r = await envoyer('/appel/annee/apercu');
      const creer = el('button', { type: 'button', class: 'accent' }, r.remplacees ? `Refaire ${compter(r.remplacees, 'séance')} et en créer ${r.creees}` : `Créer ${compter(r.creees, 'séance')}`);
      creer.addEventListener('click', async () => {
        if (r.remplacees && !(await confirmer(`${compter(r.remplacees, 'séance')} à venir ser${r.remplacees > 1 ? 'ont supprimées' : 'a supprimée'} puis recréée${s(r.remplacees)} d’après l’horaire, la salle et le professeur du cours. Un remplaçant ou un déplacement noté à la main sera perdu.`, 'Refaire'))) return;
        creer.disabled = true;
        try {
          const fait = await envoyer('/appel/annee');
          message(resultat, `${compter(fait.creees, 'séance')} créée${s(fait.creees)}.`, 'succes');
        } catch (erreur) {
          message(resultat, erreur.message);
        }
      });
      const rien = !r.creees && !r.remplacees;
      resultat.replaceChildren(
        el('p', { role: 'status' }, rien ? 'Rien à créer : toutes les séances possibles existent déjà.' : el('strong', {}, `${compter(r.creees, 'séance')} à créer.`)),
        ...[
          r.decalees && `${compter(r.decalees, 'séance')} à venir ne correspond${r.decalees > 1 ? 'ent' : ''} plus à l’horaire, à la salle ou au professeur de leur cours. Vérifiez qu’il s’agit bien d’une erreur, puis cochez la case ci-dessus pour les refaire.`,
          r.conflits.length && `Salle déjà prise, séances non créées : ${r.conflits.map((c) => `${c.cours} (${c.n})`).join(', ')}.`,
          r.sansHoraire.length && `Cours sans horaire, ignorés : ${r.sansHoraire.join(', ')}.`,
        ].filter(Boolean).map((t) => el('p', { class: 'message info' }, t)),
        rien ? '' : el('div', { class: 'actions' }, creer));
    } catch (erreur) {
      message(resultat, erreur.message);
    } finally {
      bouton.disabled = false;
    }
  });
  zone.append(el('section', { class: 'panneau', 'aria-labelledby': 'titre-annee' }, el('h2', { id: 'titre-annee' }, 'Créer les séances de l’année'),
    el('p', { class: 'aide' }, 'Une séance par semaine pour chaque cours, sans les vacances ni les jours fermés. Relancez après avoir ajouté un cours : rien n’est créé en double. Les séances passées ne sont jamais modifiées.'),
    form, resultat));
}
