// « Nouvelle inscription » : l'élève, sa famille, l'adresse et les cours sur un seul écran.
// Le serveur enregistre tout ensemble ou rien (src/eleves/nouvelle-inscription.service.ts).

import { annoncer, api, el, message } from './commun.js';
import { ajouterCommune, lierCodePostalVille, memeNom } from './communes.js';
import { choixCours, horaire } from './cours-eleve.js';
import { avertir, confirmer } from './dialogues.js';
import { champ, liste, pour } from './formulaires.js';
import { icone } from './icones.js';

const dateFr = (d) => d.split('-').reverse().join('/');
const LIENS = [['', '— choisir —'], ...['mère', 'père', 'beau-parent', 'grand-parent', 'tuteur ou tutrice', 'autre'].map((l) => [l, l])];
const CIVILITES = [['', '— non précisée —'], ['Mme', 'Mme'], ['M', 'M.'], ['Mx', 'Mx']];
const SEXES = [['', '— non précisé —'], ['F', 'Féminin'], ['M', 'Masculin'], ['X', 'Autre']];

/** 18 ans révolus à ce jour (dates « aaaa-mm-jj »). */
export const estMajeur = (naissance, jour) => `${Number(naissance.slice(0, 4)) + 18}${naissance.slice(4)}` <= jour;

/** Cours choisis qui tombent en même temps, deux par deux. */
export function chevauchements(cours) {
  return cours.flatMap((a, i) => cours.slice(i + 1)
    .filter((b) => a.jour && a.jour === b.jour && a.debut < b.fin && b.debut < a.fin)
    .map((b) => [a, b]));
}

const obligatoire = (libelle) => el('span', {}, libelle, el('span', { class: 'requis', 'aria-hidden': 'true' }, ' *'));
const texteOuNull = (v) => v?.trim() || null;

/** Saisie d'une personne : nouvelle, ou déjà enregistrée. `utiliser(personne, foyer)` : l'utilisateur l'a reconnue. */
function saisiePersonne(cle, { eleve = false, aujourdhui, utiliser }) {
  let connue = null;
  let homonyme = false;
  let numero = 0;
  const saisie = {};
  const entree = (nom, libelle, attributs = {}, aide) => {
    const c = champ(attributs.required ? obligatoire(libelle) : libelle, { name: `${cle}_${nom}`, autocomplete: 'off', ...attributs }, aide);
    saisie[nom] = c.querySelector('input');
    return c;
  };
  const choix = (nom, libelle, options) => {
    const c = liste(libelle, `${cle}_${nom}`, options);
    saisie[nom] = c.querySelector('select');
    return c;
  };
  const avis = el('div', { class: 'pleine homonymes' });
  const reconnue = el('div', { class: 'pleine choisi', hidden: true });
  const naissance = eleve ? entree('naissance', 'Date de naissance', { type: 'date', required: true, min: '1900-01-02', max: aujourdhui }) : '';
  const nouveaux = [
    ...(eleve ? [] : [choix('civilite', 'Civilité', CIVILITES)]),
    entree('nom', 'Nom', { required: true, maxlength: 200 }),
    entree('prenom', 'Prénom', { required: true, maxlength: 200 }),
    ...(eleve ? [choix('sexe', 'Sexe', SEXES)] : []),
    entree('email', eleve ? 'E-mail de l’élève' : 'E-mail', { type: 'email', maxlength: 320 }, eleve ? 'Surtout utile pour un adulte.' : 'Sert à prévenir en cas d’absence.'),
    entree('telephone', eleve ? 'Téléphone de l’élève' : 'Téléphone', { type: 'tel', maxlength: 40 }),
  ];
  const blocs = [avis, reconnue, ...nouveaux.slice(0, eleve ? 2 : 3), naissance, ...nouveaux.slice(eleve ? 2 : 3)];

  const dessiner = () => {
    nouveaux.forEach((n) => { n.hidden = Boolean(connue); });
    if (naissance) naissance.hidden = Boolean(connue?.naissance);
    reconnue.hidden = !connue;
    reconnue.replaceChildren(...(connue ? [
      el('span', {}, icone('personnes'), el('strong', {}, `${connue.prenom} ${connue.nom}`), connue.naissance ? `, né(e) le ${dateFr(connue.naissance)}` : '', ' — fiche déjà enregistrée, reprise telle quelle.'),
      el('button', { type: 'button', class: 'secondaire', onclick: () => { choisir(null); saisie.nom.focus(); } }, 'Saisir quelqu’un d’autre'),
    ] : []));
  };
  function choisir(personne) {
    connue = personne;
    homonyme = false;
    numero++;
    avis.replaceChildren();
    dessiner();
    saisie.nom.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /** « Une personne du même nom existe déjà » : la reprendre, rejoindre sa famille, ou continuer. */
  const signaler = (personnes) => {
    if (!personnes.length) return avis.replaceChildren();
    const bouton = (texte, qui, action) => el('button', { type: 'button', class: 'secondaire', onclick: action }, texte, pour(qui));
    avis.replaceChildren(el('div', { class: 'message info', role: 'status' }, el('div', {},
      el('p', {}, el('strong', {}, personnes.length > 1 ? 'Des personnes du même nom existent déjà.' : 'Une personne du même nom existe déjà.'), ' Est-ce la même ?'),
      el('ul', {}, personnes.map((p) => {
        const qui = `${p.prenom} ${p.nom}`;
        return el('li', {},
          el('span', {}, [qui, p.naissance && `né(e) le ${dateFr(p.naissance)}`, p.profil, p.foyers.map((f) => f.libelle).join(', ') || 'sans famille'].filter(Boolean).join(' · ')),
          el('div', { class: 'actions' },
            p.foyers.map((f) => bouton(`Oui, inscrire avec ${f.libelle}`, qui, () => { utiliser(p, f); })),
            bouton(p.foyers.length ? 'Oui, mais dans une nouvelle famille' : 'Oui, utiliser sa fiche', qui, () => { choisir(p); })));
      })),
      el('button', { type: 'button', class: 'secondaire', onclick: () => {
        homonyme = true;
        avis.replaceChildren();
        annoncer('Une nouvelle fiche sera créée.');
        (saisie.naissance ?? saisie.email).focus();
      } }, 'Non, c’est quelqu’un d’autre'))));
  };
  const verifier = async () => {
    const moi = ++numero;
    const [nom, prenom, ne] = [saisie.nom.value.trim(), saisie.prenom.value.trim(), saisie.naissance?.value];
    if (connue || homonyme || !nom || !prenom) return avis.replaceChildren();
    // Simple aide : si la vérification échoue, le serveur la refait à l'enregistrement.
    const trouves = await api('GET', `/inscriptions/nouvelle/homonymes?${new URLSearchParams({ nom, prenom, ...(ne ? { naissance: ne } : {}) })}`).catch(() => null);
    if (trouves && moi === numero) signaler(trouves);
  };
  for (const c of [saisie.nom, saisie.prenom, saisie.naissance]) {
    c?.addEventListener('change', (e) => { if (e.isTrusted || !connue) { homonyme = false; verifier(); } });
  }
  dessiner();

  return {
    blocs, saisie, choisir, signaler,
    connue: () => connue,
    nom: () => (connue?.nom ?? saisie.nom.value).trim(),
    naissance: () => connue?.naissance ?? saisie.naissance?.value ?? '',
    vide: () => !connue && !saisie.nom.value.trim() && !saisie.prenom.value.trim(),
    lire: () => (connue
      ? { id: connue.id, ...(eleve && !connue.naissance ? { naissance: saisie.naissance.value } : {}) }
      : {
          nom: saisie.nom.value.trim(), prenom: saisie.prenom.value.trim(), email: texteOuNull(saisie.email.value), telephone: texteOuNull(saisie.telephone.value), homonyme,
          ...(eleve ? { naissance: saisie.naissance.value, sexe: saisie.sexe.value || null } : { civilite: saisie.civilite.value || null }),
        }),
  };
}

/** Recherche d'une famille déjà enregistrée, par son nom ou celui d'un membre. */
function rechercheFamille(choisir) {
  const resultats = el('ul', { class: 'resultats' });
  const zoneMessage = el('div');
  let numero = 0;
  let minuterie;
  const saisie = champ('Rechercher la famille', { name: 'famille_recherche', type: 'search', autocomplete: 'off', maxlength: 100, placeholder: 'Nom d’un enfant ou d’un parent' });
  const entree = saisie.querySelector('input');
  const chercher = async () => {
    const moi = ++numero;
    const texte = entree.value.trim();
    if (texte.length < 2) return resultats.replaceChildren();
    try {
      const { lignes } = await api('GET', `/fiches/personnes.foyer?limite=8&recherche=${encodeURIComponent(texte)}`);
      if (moi !== numero) return;
      message(zoneMessage, '');
      resultats.replaceChildren(...(lignes.length
        ? lignes.map((l) => el('li', {}, el('button', { type: 'button', class: 'secondaire', onclick: () => choisir({ id: l.id, libelle: l.libelle, membres: l.__apercu }) },
            el('span', {}, el('strong', {}, l.libelle), ` — ${[l.__apercu, l.ville].filter(Boolean).join(' · ') || 'aucun membre'}`))))
        : [el('li', { class: 'vide' }, 'Aucune famille trouvée.')]));
      annoncer(lignes.length ? `${lignes.length} famille${lignes.length > 1 ? 's' : ''}.` : 'Aucune famille trouvée.');
    } catch (erreur) {
      if (moi === numero) message(zoneMessage, erreur.message);
    }
  };
  entree.addEventListener('input', () => { clearTimeout(minuterie); minuterie = setTimeout(chercher, 250); });
  // Entrée lance la recherche, sans envoyer toute l'inscription.
  entree.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(minuterie); chercher(); } });
  return el('div', { class: 'pleine recherche-commune' }, saisie, resultats, zoneMessage);
}

/** Cours de l'année : ajout un par un, avec les places et les horaires qui se chevauchent. */
function saisieCours(d) {
  let choisis = [];
  const liste_ = el('div');
  const picker = choixCours(() => d.cours.filter((c) => !choisis.some((x) => x.id === c.id)), '');
  const dessiner = () => {
    const genes = chevauchements(choisis);
    liste_.replaceChildren(
      choisis.length
        ? el('ul', { class: 'cours-choisis' }, choisis.map((c) => el('li', {},
            el('span', {}, el('strong', {}, c.nom), ` — ${horaire(c)}`, c.depasser ? ' — cours complet, ajout confirmé' : ''),
            el('button', { type: 'button', class: 'secondaire', onclick: () => { choisis = choisis.filter((x) => x !== c); dessiner(); picker.select.focus(); } }, 'Retirer', pour(c.nom)))))
        : el('p', { class: 'aide' }, 'Aucun cours choisi. Vous pourrez aussi en ajouter plus tard depuis la fiche de l’élève.'),
      genes.length ? el('p', { class: 'message info', role: 'status' }, `En même temps : ${genes.map(([a, b]) => `${a.nom} et ${b.nom}`).join(' ; ')}. Vous pouvez continuer si c’est voulu.`) : '');
    picker.rafraichir();
  };
  const ajouter = async () => {
    const c = d.cours.find((x) => x.id === picker.select.value);
    if (!c) return picker.select.focus();
    if (c.complet && !(await confirmer(`« ${c.nom} » est complet : ${c.inscrits} inscrits. Ajouter quand même ?`, 'Ajouter quand même'))) return;
    choisis.push({ ...c, depasser: c.complet });
    dessiner();
    annoncer(`${c.nom} ajouté.`);
  };
  dessiner();
  return {
    blocs: d.cours.length
      ? [liste_, el('div', { class: 'formulaire grille' }, picker.champs, el('div', { class: 'pleine' }, el('button', { type: 'button', class: 'secondaire', onclick: ajouter }, icone('plus'), 'Ajouter ce cours')))]
      : [el('p', { class: 'aide' }, 'Aucun cours n’est encore créé pour cette année. Vous pourrez les ajouter plus tard depuis la fiche de l’élève.')],
    lire: () => choisis.map((c) => ({ id: c.id, depasser: c.depasser })),
    trouver: (id) => choisis.find((c) => c.id === id),
    /** Le cours s'est rempli entre-temps, et la personne confirme. */
    depasser: (id) => { choisis.find((c) => c.id === id).depasser = true; dessiner(); },
  };
}

/** `depart` : { personne, foyer } déjà connus (fiche reprise, frère ou sœur). `apres(resultat)` après l'enregistrement. */
function formulaireInscription(d, depart, { apres, recommencer }) {
  let foyer = null;
  let commune = null;
  let cours = saisieCours(d);
  const zoneMessage = el('div');
  const grille = (...enfants) => el('div', { class: 'formulaire grille' }, enfants.flat());
  const section = (titre, ...enfants) => {
    const id = `inscription-${titre.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}`;
    return el('section', { class: 'panneau', 'aria-labelledby': id }, el('h2', { id }, titre), enfants.flat());
  };

  const rejoindre = (f) => {
    foyer = f;
    if (f) modes.connue.checked = true;
    dessiner();
  };
  /** Personne reconnue avec sa famille : l'élève garde sa fiche, un parent désigne la famille à rejoindre. */
  const reconnaitre = (bloc) => (personne, f) => {
    if (bloc === 'eleve') eleve.choisir(personne);
    rejoindre(f);
    annoncer(`${f.libelle} choisie.`);
    familleChoisie.querySelector('button')?.focus();
  };
  const eleve = saisiePersonne('eleve', { eleve: true, aujourdhui: d.aujourdhui, utiliser: (p, f) => reconnaitre('eleve')(p, f) });
  const responsables = [1, 2].map((n) => saisiePersonne(`responsable_${n}`, { utiliser: (p, f) => reconnaitre('responsable')(p, f) }));

  // --- Famille
  const modes = {};
  const mode = (cle, texte) => {
    modes[cle] = el('input', { type: 'radio', name: 'mode_famille', value: cle, checked: cle === 'nouvelle', onchange: () => dessiner() });
    return el('label', { class: 'choix' }, modes[cle], texte);
  };
  const recherche = rechercheFamille((f) => { rejoindre(f); familleChoisie.querySelector('button')?.focus(); });
  const familleChoisie = el('div', { class: 'pleine choisi' });
  const role = liste('Place dans la famille', 'famille_role', [['enfant', 'Enfant'], ['autre', 'Autre membre (parent, conjoint…)']]);
  const existante = grille(recherche, familleChoisie, role);

  const aideMajeur = el('p', { class: 'aide pleine' }, 'L’élève est majeur : les responsables sont facultatifs. Sans responsable, il paie et reçoit le courrier lui-même.');
  const lien = (n) => liste('Lien avec l’élève', `responsable_${n}_lien`, LIENS);
  const liens = [lien(1), lien(2)];
  const autreAdresse = el('input', { type: 'checkbox', name: 'autre_adresse', onchange: () => dessiner() });
  const adresse2 = [
    champ('Adresse', { name: 'r2_ligne1', autocomplete: 'off', maxlength: 200 }), champ('Complément', { name: 'r2_ligne2', autocomplete: 'off', maxlength: 200 }),
    champ('Ville', { name: 'r2_ville', autocomplete: 'off', maxlength: 200 }), champ('Code postal', { name: 'r2_code_postal', autocomplete: 'off', maxlength: 12 }),
  ];
  let deux = false;
  const deuxieme = (oui) => { deux = oui; dessiner(); (oui ? responsables[1].saisie.civilite : ajouterDeuxieme).focus(); };
  const ajouterDeuxieme = el('button', { type: 'button', class: 'secondaire pleine', onclick: () => deuxieme(true) }, icone('plus'), 'Ajouter un deuxième responsable');
  const bloc1 = el('fieldset', { class: 'pleine' }, el('legend', {}, 'Premier responsable'), grille(liens[0], responsables[0].blocs));
  const bloc2 = el('fieldset', { class: 'pleine' }, el('legend', {}, 'Deuxième responsable'), grille(liens[1], responsables[1].blocs,
    el('label', { class: 'choix pleine' }, autreAdresse, 'Habite à une autre adresse (il recevra aussi le courrier)'), adresse2,
    el('div', { class: 'pleine' }, el('button', { type: 'button', class: 'secondaire', onclick: () => deuxieme(false) }, 'Retirer le deuxième responsable'))));
  const payeur = el('fieldset', { class: 'pleine' }, el('legend', {}, 'Qui paie ?'),
    ['Le premier responsable', 'Le deuxième responsable'].map((t, i) => el('label', { class: 'choix' }, el('input', { type: 'radio', name: 'payeur', value: i, checked: i === 0 }), t)));
  const nouvelle = grille(
    champ(obligatoire('Adresse'), { name: 'ligne1', required: true, autocomplete: 'off', maxlength: 200 }), champ('Complément', { name: 'ligne2', autocomplete: 'off', maxlength: 200 }),
    champ(obligatoire('Ville'), { name: 'ville', required: true, autocomplete: 'off', maxlength: 200 }), champ(obligatoire('Code postal'), { name: 'code_postal', required: true, autocomplete: 'off', maxlength: 12 }),
    aideMajeur, bloc1, ajouterDeuxieme, bloc2, payeur);

  // --- Inscription
  const options = (l, vide) => [...(vide ? [['', vide]] : []), ...l.map((x) => [x.id, x.libelle])];
  const zoneCours = el('div', { class: 'inscription-cours' });
  const annee = liste('Année scolaire', 'annee', options(d.annees), d.annee);
  annee.querySelector('select').addEventListener('change', async (e) => {
    const selection = e.target;
    if (cours.lire().length && !(await confirmer('Changer d’année retire les cours déjà choisis : chaque année a les siens.', 'Changer d’année'))) return void (selection.value = d.annee);
    bouton.disabled = true;
    try {
      d = await api('GET', `/inscriptions/nouvelle?annee=${selection.value}`);
      cours = saisieCours(d);
      zoneCours.replaceChildren(...cours.blocs);
    } catch (erreur) {
      selection.value = d.annee;
      await avertir(erreur.message);
    } finally {
      bouton.disabled = false;
    }
  });
  zoneCours.replaceChildren(...cours.blocs);

  const bouton = el('button', { type: 'submit' }, 'Inscrire l’élève');
  const annuler = el('button', { type: 'button', class: 'secondaire', onclick: async () => {
    if (bouton.disabled) return; // enregistrement en cours
    if (!eleve.vide() && !(await confirmer('Effacer tout ce qui est saisi dans ce formulaire ?', 'Effacer'))) return;
    recommencer();
    annoncer('Saisie annulée.');
  } }, 'Annuler');
  const form = el('form', { class: 'inscription', novalidate: true },
    el('p', { class: 'legende-requis' }, 'Les champs marqués ', el('span', { class: 'requis' }, '*'), ' sont obligatoires. Rien n’est enregistré avant le bouton « Inscrire l’élève ».'),
    section('Élève', grille(eleve.blocs)),
    section('Famille', el('fieldset', { class: 'inscription-mode' }, el('legend', { class: 'visuellement-cache' }, 'Famille de l’élève'),
      mode('nouvelle', 'Nouvelle famille'), mode('connue', 'Famille déjà enregistrée (frère, sœur, ancien élève…)')), nouvelle, existante),
    section('Inscription et cours', grille(annee,
      champ(obligatoire('Date d’inscription'), { name: 'date_inscription', type: 'date', required: true, value: d.aujourdhui, min: '2000-01-01', max: '2099-12-31' }, 'Sert au calcul du tarif si l’élève arrive en cours d’année.'),
      d.sites.length > 1 ? liste('Site', 'site', options(d.sites, '— non précisé —')) : '',
      d.cursus.length ? liste('Cursus', 'cursus', options(d.cursus, '— aucun —')) : ''), el('h3', {}, 'Cours'), zoneCours),
    zoneMessage, el('div', { class: 'actions' }, bouton, annuler));

  function dessiner() {
    const connue = modes.connue.checked;
    const majeur = Boolean(eleve.naissance()) && estMajeur(eleve.naissance(), d.aujourdhui);
    nouvelle.hidden = connue;
    existante.hidden = !connue;
    recherche.hidden = Boolean(foyer);
    familleChoisie.hidden = !foyer;
    familleChoisie.replaceChildren(...(foyer ? [
      el('span', {}, icone('personnes'), el('strong', {}, foyer.libelle), foyer.membres ? ` — ${foyer.membres}` : ''),
      el('button', { type: 'button', class: 'secondaire', onclick: () => { rejoindre(null); recherche.querySelector('input').focus(); } }, 'Choisir une autre famille'),
    ] : []));
    role.hidden = !foyer || !majeur;
    aideMajeur.hidden = !majeur;
    bloc2.hidden = payeur.hidden = !deux;
    ajouterDeuxieme.hidden = deux;
    adresse2.forEach((a) => { a.hidden = !autreAdresse.checked; });
    // Majeur sans responsable saisi : ces champs ne bloquent pas.
    const facultatif = majeur && !deux && responsables[0].vide();
    for (const c of [responsables[0].saisie.nom, responsables[0].saisie.prenom]) c.required = !facultatif;
  }
  form.addEventListener('change', dessiner);
  form.addEventListener('input', (e) => e.target.removeAttribute('aria-invalid'));
  lierCodePostalVille(form, { surChoix: (c) => { commune = c; } });
  if (depart.personne) {
    eleve.choisir(depart.personne);
    if (depart.personne.foyers.length === 1) foyer = depart.personne.foyers[0];
    // Plusieurs familles (parents séparés) : à l'utilisateur de dire laquelle paie.
    else if (depart.personne.foyers.length) modes.connue.checked = true;
  }
  foyer = depart.foyer ?? foyer;
  if (foyer) modes.connue.checked = true;
  dessiner();

  const valeur = (nom) => texteOuNull(form.elements.namedItem(nom)?.value);
  const lire = async () => {
    const v = {
      anneeId: d.annee, dateInscription: valeur('date_inscription'), siteId: d.sites.length === 1 ? d.sites[0].id : valeur('site'), cursusId: valeur('cursus'),
      eleve: eleve.lire(), cours: cours.lire(),
    };
    if (foyer) return { ...v, famille: { id: foyer.id, role: role.hidden ? 'enfant' : valeur('famille_role') } };
    // La commune donne la zone tarifaire : gardée seulement si elle correspond toujours à l'adresse saisie.
    const juste = commune && commune.codePostal === valeur('code_postal') && memeNom(commune.nom, valeur('ville') ?? '');
    const presents = responsables.slice(0, deux ? 2 : 1).filter((r) => !r.vide());
    return { ...v, famille: {
      adresse: { ligne1: valeur('ligne1'), ligne2: valeur('ligne2'), codePostal: valeur('code_postal'), ville: valeur('ville') },
      communeId: juste ? (await ajouterCommune(commune)).id : null,
      payeur: deux ? Number(form.elements.namedItem('payeur').value) : 0,
      responsables: presents.map((r, i) => ({ personne: r.lire(), lien: valeur(`responsable_${i + 1}_lien`),
        ...(i === 1 && autreAdresse.checked ? { adresse: { ligne1: valeur('r2_ligne1'), ligne2: valeur('r2_ligne2'), codePostal: valeur('r2_code_postal'), ville: valeur('r2_ville') } } : {}) })),
    } };
  };

  /** Vrai si tout ce qui est visible est rempli ; sinon le premier champ fautif reçoit le focus. */
  const verifier = () => {
    form.querySelectorAll('[aria-invalid]').forEach((c) => c.removeAttribute('aria-invalid'));
    const fautifs = [...form.elements].filter((c) => c.willValidate && !c.validity.valid && !c.closest('[hidden]'));
    if (fautifs.length) {
      fautifs.forEach((c) => c.setAttribute('aria-invalid', 'true'));
      message(zoneMessage, `${fautifs[0].labels[0]?.textContent.replace('*', '').trim()} : ${fautifs[0].validationMessage}`);
      fautifs[0].focus();
      return false;
    }
    if (modes.connue.checked && !foyer) {
      message(zoneMessage, 'Choisissez la famille de l’élève, ou « Nouvelle famille ».');
      recherche.querySelector('input').focus();
      return false;
    }
    return true;
  };

  async function enregistrer() {
    for (;;) {
      try {
        const demande = await lire();
        return { ...(await api('POST', '/inscriptions/nouvelle', demande)), sansCommune: 'adresse' in demande.famille && !demande.famille.communeId };
      } catch (erreur) {
        const { code, coursId, homonymes } = erreur.corps ?? {};
        if (code === 'homonyme') {
          for (const h of homonymes) (h.champ === 'eleve' ? eleve : responsables[Number(h.champ.at(-1)) - 1]).signaler(h.personnes);
          message(zoneMessage, `${erreur.message} Rien n’est encore enregistré.`);
          form.querySelector('.homonymes button')?.focus();
          return null;
        }
        // Rempli depuis l'ouverture du formulaire : même question que pour un cours déjà complet.
        if (code !== 'cours_complet' || !cours.trouver(coursId)) throw erreur;
        if (!(await confirmer(`« ${cours.trouver(coursId).nom} » : ${erreur.message} Ajouter quand même ?`, 'Ajouter quand même'))) return null;
        cours.depasser(coursId);
      }
    }
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (bouton.disabled) return;
    message(zoneMessage, '');
    if (!verifier()) return;
    bouton.disabled = true;
    bouton.setAttribute('aria-busy', 'true');
    try {
      const resultat = await enregistrer();
      if (resultat) return apres(resultat);
    } catch (erreur) {
      message(zoneMessage, erreur.message);
    }
    bouton.disabled = false;
    bouton.removeAttribute('aria-busy');
  });
  return form;
}

/** Onglet « Nouvelle inscription ». `personneId` : fiche déjà créée, à reprendre. */
export async function afficherNouvelleInscription(zone, _droits, _apres, personneId) {
  const [d, personne] = await Promise.all([
    api('GET', '/inscriptions/nouvelle'),
    personneId ? api('GET', `/inscriptions/nouvelle/personnes/${encodeURIComponent(personneId)}`) : null,
  ]);
  if (!d.annees.length) return zone.append(el('p', { class: 'vide' }, 'Créez d’abord une année scolaire dans Mon établissement › Années scolaires.'));

  const contenu = el('div');
  const ouvrir = (donnees, depart, focus = true) => {
    const form = formulaireInscription(donnees, depart, { apres: terminer, recommencer: () => ouvrir(donnees, {}) });
    contenu.replaceChildren(form);
    if (!focus) return;
    scrollTo(0, 0);
    form.querySelector('input:not([type=hidden])')?.focus();
  };
  /** Relit les places des cours avant une nouvelle saisie. */
  const encore = async (depart) => {
    try {
      ouvrir(await api('GET', '/inscriptions/nouvelle'), depart);
    } catch (erreur) {
      await avertir(erreur.message);
    }
  };
  function terminer(r) {
    const titre = el('h2', { tabindex: '-1' }, `${r.nom} : inscription ${r.annee} enregistrée`);
    contenu.replaceChildren(el('section', { class: 'panneau' }, titre,
      el('p', { class: 'message succes' }, r.cours ? `${r.cours} cours ajouté${r.cours > 1 ? 's' : ''}.` : 'Aucun cours pour l’instant : ajoutez-les depuis sa fiche.'),
      r.conflits.length ? el('p', { class: 'message info' }, `Cours qui tombent en même temps que d’autres : ${r.conflits.join(', ')}. Vérifiez son emploi du temps.`) : '',
      r.sansCommune ? el('p', { class: 'message info' }, el('span', {}, 'La commune n’a pas été reconnue, le tarif ne peut donc pas être calculé. Choisissez-la dans ', el('a', { href: `#personnes/personnes.foyer/${r.foyerId}` }, 'la fiche de la famille'), '.')) : '',
      el('div', { class: 'actions' },
        el('a', { class: 'bouton', href: `#personnes/personnes.eleve/${r.eleveId}` }, 'Ouvrir la fiche de l’élève'),
        el('button', { type: 'button', class: 'secondaire', onclick: async () => {
          const { lignes } = await api('GET', `/fiches/personnes.foyer?filtre=id&valeur=${r.foyerId}&limite=1`).catch(() => ({ lignes: [] }));
          encore({ foyer: { id: r.foyerId, libelle: lignes[0]?.libelle ?? 'Même famille', membres: lignes[0]?.__apercu } });
        } }, 'Inscrire quelqu’un d’autre de cette famille'),
        el('button', { type: 'button', class: 'secondaire', onclick: () => encore({}) }, 'Autre inscription'))));
    scrollTo(0, 0);
    titre.focus({ preventScroll: true });
  }
  zone.append(contenu);
  ouvrir(d, { personne }, false);
}
