// Formulaires de fiches, construits à partir de la description renvoyée par l'API.

import { annoncer, api, el, message } from '../commun.js';
import { ajouterCommune, brancherRechercheCommune, lierCodePostalVille, remplirOfficiel } from '../communes.js';
import { avertir, confirmer } from '../dialogues.js';
import { peut } from '../etat.js';
import { icone } from '../icones.js';
import { infoColonne } from '../infos.js';
import { repli } from '../repli.js';
import { champChoixMultiple } from './choix-multiple.js';
import { suivreLibelle } from './codes.js';
import { champHoraires } from './horaires.js';
import { ECRANS, NON_SAISIES, REFERENCES_NON_SAISIES } from './ecrans.js';
import { choixParDefaut, depuisChamp, estHeure, estHorodatage, JOURS, libelleColonne, libelleValeur, versChamp } from './valeurs.js';

// --- Champs de formulaire ---------------------------------------------------------------

const requis = (c) => !c.nullable && c.defaut === null;

/** Liste des fiches référencées, avec recherche quand il y en a beaucoup. */
function choixReference(entite, c, valeur, libelleActuel) {
  const vide = ECRANS[entite]?.vides?.[c.nom] ?? '— aucun —';
  const select = el('select', { name: c.nom, 'data-initial': valeur ?? '', disabled: !c.modifiable },
    el('option', { value: valeur ?? '', selected: true }, valeur ? (libelleActuel ?? valeur) : vide));
  const recherche = el('input', { type: 'search', placeholder: 'Rechercher…', hidden: true, 'aria-label': `Rechercher : ${libelleColonne(c.nom)}` });
  let minuterie;

  async function charger(texte) {
    const actuelle = select.value;
    try {
      const { options, complet } = await api('GET', `/fiches/${entite}/options/${c.nom}?recherche=${encodeURIComponent(texte)}`);
      const connue = options.some((o) => o.id === actuelle);
      // replaceChildren ne déplie pas les tableaux : chaque option est passée une à une (...).
      select.replaceChildren(
        el('option', { value: '' }, requis(c) ? '— choisir —' : vide),
        ...(actuelle && !connue ? [el('option', { value: actuelle, selected: true }, select.selectedOptions[0]?.textContent ?? actuelle)] : []),
        ...options.map((o) => el('option', { value: o.id, selected: o.id === actuelle }, o.libelle ?? o.id)),
      );
      if (!complet || texte) recherche.hidden = false;
      if (!options.length && !texte) select.append(el('option', { value: '', disabled: true }, '(aucune fiche : créez-en une d’abord)'));
    } catch (erreur) {
      select.title = erreur.message;
    }
  }
  recherche.addEventListener('input', () => {
    clearTimeout(minuterie);
    minuterie = setTimeout(() => charger(recherche.value.trim()), 250);
  });
  if (c.modifiable) charger('');
  // Une personne se crée sur place : elle n'a pas de liste à elle.
  const creer = c.reference === 'personnes.personne' && c.modifiable && peut('personnes.modifier')
    ? el('button', { type: 'button', class: 'secondaire nouvelle-personne', onclick: () => nouvellePersonne(select).catch((erreur) => avertir(erreur.message)) }, icone('plus'), 'Nouvelle personne') : '';
  return el('div', { class: 'reference' }, recherche, select, creer);
}

/** Crée une personne dans une fenêtre, puis la choisit dans la liste `select`. */
async function nouvellePersonne(select) {
  const entite = 'personnes.personne';
  const { description, droits } = await api('GET', `/fiches/${entite}?limite=1`);
  const titre = `titre-personne-${++numeroAide}`;
  const dialogue = el('dialog', { class: 'dialogue dialogue-fiche', 'aria-labelledby': titre }, el('h2', { id: titre }, 'Nouvelle personne'));
  const form = formulaireFiche(entite, description, droits, null, {}, ({ cle }) => {
    const nom = ['nom', 'prenom'].map((n) => form.elements.namedItem(n).value.trim()).join(' ');
    select.append(el('option', { value: cle.id, selected: true }, nom));
    select.value = cle.id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    dialogue.close();
    annoncer(`${nom} : personne créée et choisie.`);
  });
  ajouterAnnuler(form, () => dialogue.close());
  dialogue.append(form);
  dialogue.addEventListener('close', () => {
    dialogue.remove();
    select.focus();
  });
  document.body.append(dialogue);
  dialogue.showModal();
  form.querySelector('input:not([type=hidden]), select')?.focus();
}

function controle(entite, c, ligne) {
  const valeur = ligne?.[c.nom] ?? null;
  const initial = versChamp(c, valeur);
  const commun = { name: c.nom, 'data-initial': initial, disabled: !c.modifiable, required: requis(c) };
  const options = (paires, vide) =>
    el('select', commun,
      vide ? el('option', { value: '' }, vide) : '',
      paires.map(([v, t]) => el('option', { value: v, selected: v === choisi }, t)));
  // Nouvelle fiche : la valeur par défaut de la base est déjà choisie, sous son vrai nom.
  const defaut = ligne ? null : (ECRANS[entite]?.choixInitial?.[c.nom] ?? choixParDefaut(c.defaut));
  const choisi = defaut ?? initial;
  // Choix vide seulement si la colonne accepte NULL, ou s'il faut choisir soi-même.
  const vide = c.nullable ? (ECRANS[entite]?.vides?.[c.nom] ?? '— aucun —') : !ligne && defaut === null ? (c.defaut === null ? '— choisir —' : '— automatique —') : null;

  if (c.reference === 'finance.commune' && c.modifiable) return champCommune(c, valeur, ligne?.[`${c.nom}__libelle`]);
  if (c.reference) return choixReference(entite, c, valeur, ligne?.[`${c.nom}__libelle`]);
  if (c.valeursPermises) return options(c.valeursPermises.map((v) => [v, libelleValeur(c.nom, v)]), vide);
  if (c.nom === 'jour_semaine') return options(JOURS.map((j, i) => [String(i + 1), j]), vide);
  if (c.categorie === 'B') return options([['true', 'oui'], ['false', 'non']], vide);
  if (c.type.startsWith('json') || c.categorie === 'A') return el('textarea', { ...commun, rows: 3 }, initial);
  if (/^(commentaire|motif_|consignes_|adresse$)/.test(c.nom)) return el('textarea', { ...commun, rows: 2 }, initial);
  const type = c.type === 'date' ? 'date'
    : estHorodatage(c) ? 'datetime-local'
    : estHeure(c) ? 'time'
    : c.categorie === 'N' ? 'number'
    : c.nom.includes('email') ? 'email'
    : 'text';
  const pas = type === 'number' ? (/^(integer|smallint|bigint)$/.test(c.type) ? '1' : 'any') : undefined;
  return el('input', { ...commun, type, step: pas, value: initial, autocomplete: 'off' });
}

/** Onglet Communes : recherche seule, la commune choisie est ajoutée à l'établissement. */
export function rechercheCommune(choisir) {
  const champ = el('input', { type: 'search', placeholder: 'Ex. Montreuil ou 93100', autocomplete: 'off' });
  const resultats = el('ul', { class: 'resultats' });
  const zoneMessage = el('div');
  const bloc = el('div', { class: 'recherche-commune' }, el('label', {}, 'Nom ou code postal de la commune', champ), resultats, zoneMessage);
  brancherRechercheCommune(champ, resultats, zoneMessage, async (c) => choisir(await ajouterCommune(c)));
  return bloc;
}

/**
 * Champ « Commune » d'une fiche (personne, foyer) : on tape directement le nom ou le code postal
 * et on choisit dans le référentiel officiel ; le code postal et la ville de la fiche sont remplis.
 * L'inverse aussi : `bloc.retenir(commune)` suit le code postal ou la ville saisis. La commune n'est
 * ajoutée à l'établissement qu'à l'enregistrement (`bloc.enregistrer()`), qui met son id dans le champ caché.
 */
function champCommune(c, valeur, libelleActuel) {
  const cache = el('input', { type: 'hidden', name: c.nom, value: valeur ?? '', 'data-initial': valeur ?? '' });
  let retenu = valeur ? (libelleActuel ?? '') : '';
  let enAttente = null;
  const champ = el('input', {
    type: 'search', value: retenu, autocomplete: 'off', required: requis(c), 'data-champ': c.nom,
    placeholder: 'Tapez un nom ou un code postal',
  });
  const resultats = el('ul', { class: 'resultats' });
  const zoneMessage = el('div');
  const bloc = el('div', { class: 'champ-commune' }, cache, champ, resultats, zoneMessage);
  const fermer = () => {
    champ.value = retenu;
    resultats.replaceChildren();
  };

  bloc.retenir = (commune) => {
    enAttente = commune;
    cache.value = '';
    retenu = commune ? `${commune.nom} (${commune.codePostal})` : '';
    fermer();
  };
  bloc.enregistrer = async () => {
    if (!enAttente) return;
    cache.value = (await ajouterCommune(enAttente)).id;
    enAttente = null;
  };
  brancherRechercheCommune(champ, resultats, zoneMessage, (commune) => {
    bloc.retenir(commune);
    remplirOfficiel(cache.form?.elements.namedItem('code_postal'), commune.codePostal);
    remplirOfficiel(cache.form?.elements.namedItem('ville'), commune.nom);
  });
  // Vider le texte retire la commune de la fiche ; quitter le champ sans choisir revient à la commune retenue.
  champ.addEventListener('input', () => {
    if (champ.value.trim() === '') {
      cache.value = '';
      retenu = '';
      enAttente = null;
    }
  });
  // Échap vide un champ de recherche par défaut, ce qui retirerait la commune : on referme seulement.
  champ.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    fermer();
  });
  bloc.addEventListener('focusout', (e) => { if (!bloc.contains(e.relatedTarget)) fermer(); });
  return bloc;
}

export const saisissable = (c, ecran) =>
  !c.masquee && !NON_SAISIES.has(c.nom) && !REFERENCES_NON_SAISIES.has(c.reference) && !(ecran.cacher ?? []).includes(c.nom);

/** Copie des colonnes où `nom` est placé juste avant `repere` (sans effet si l'un des deux manque). */
function placerAvant(colonnes, nom, repere) {
  const deplacee = colonnes.find((c) => c.nom === nom);
  if (!deplacee || !colonnes.some((c) => c.nom === repere)) return colonnes;
  return colonnes.filter((c) => c !== deplacee).flatMap((c) => (c.nom === repere ? [deplacee, c] : [c]));
}

/** Ordre de saisie : la ville propose ses codes postaux, le libellé propose le code. */
function ordonner(colonnes, ecran) {
  const parVille = placerAvant(colonnes, 'ville', 'code_postal');
  return ecran.codeDepuis ? placerAvant(parVille, ecran.codeDepuis, 'code') : parVille;
}

let numeroAide = 0;

/**
 * Formulaire de création (ligne = null) ou de modification d'une fiche.
 * `fixes` : valeurs imposées et non affichées (la fiche parente d'une sous-liste).
 * `cacher` : champs sans objet dans ce contexte (ex. la salle, dans les prêts d'un matériel).
 * En modification, seuls les champs changés sont envoyés ; un champ vidé devient vide (NULL), et
 * « Annuler » rétablit la fiche enregistrée. À la création, l'appelant ajoute le sien (ajouterAnnuler).
 */
export function formulaireFiche(entite, description, droits, ligne, fixes, apres, cacher = []) {
  const ecran = ECRANS[entite] ?? {};
  const nouvelle = !ligne;
  const permis = nouvelle ? droits.inserer : droits.modifier;
  const colonnes = ordonner(description.colonnes, ecran)
    .filter((c) => saisissable(c, ecran) && !(c.nom in fixes) && !cacher.includes(c.nom))
    // Rempli par la base quand il est laissé vide : facultatif à la création.
    .map((c) => (nouvelle && ecran.automatiques?.includes(c.nom) ? { ...c, defaut: 'automatique' } : c))
    .map((c) => (permis ? c : { ...c, modifiable: false }));
  const zoneMessage = el('div', { class: 'pleine message-fiche' });
  const aDesObligatoires = permis && colonnes.some((c) => c.modifiable && requis(c));
  const nom = (c) => libelleColonne(c.nom ?? c, entite);

  /**
   * Champ avec son étiquette, sa marque « obligatoire » et son aide. L'étiquette vise le champ
   * réellement saisi (la liste, pas sa recherche) : sans cela, un lecteur d'écran lit une liste sans nom.
   */
  const champ = (c) => {
    if (ecran.horaires?.includes(c.nom)) return champHoraires(c, ligne?.[c.nom], nom(c), ecran.aides[c.nom]);
    if (c.referenceMultiple) return champChoixMultiple(entite, c, ligne?.[c.nom], nom(c), ecran.vides[c.nom]);
    const saisie = controle(entite, c, ligne);
    const cible = saisie.matches('input, select, textarea') ? saisie : (saisie.querySelector('select') ?? saisie.querySelector('textarea, input:not([type=hidden])'));
    cible.id ||= `champ-${++numeroAide}`;
    if (requis(c)) cible.setAttribute('aria-required', 'true');
    const codeSuivi = nouvelle && ecran.codeDepuis && c.nom === 'code';
    const aide = !permis ? undefined : codeSuivi ? 'Proposé d’après le libellé. Vous pouvez le modifier.' : ecran.aides?.[c.nom];
    if (aide) cible.setAttribute('aria-describedby', [cible.getAttribute('aria-describedby'), `${cible.id}-aide`].filter(Boolean).join(' '));
    // Aide écrite : elle est déjà visible. Sinon, une infobulle si le champ en a une.
    const info = aide ? undefined : (ecran.aides?.[c.nom] ?? infoColonne(entite, c.nom));
    if (info) cible.dataset.info = info;
    return el('div', { class: 'champ' },
      el('label', { for: cible.id }, el('span', { 'data-info': info }, nom(c), requis(c) ? el('span', { class: 'requis', 'aria-hidden': 'true' }, ' *') : '')),
      saisie,
      aide ? el('small', { class: 'aide', id: `${cible.id}-aide` }, aide) : '');
  };

  /** Champs moins courants, dans un menu déroulant ; son titre dit combien sont remplis. */
  const groupes = (ecran.groupes ?? []).map((g) => ({ titre: g.titre, champs: colonnes.filter((c) => g.champs.includes(c.nom)) })).filter((g) => g.champs.length);
  const range = (c) => groupes.some((g) => g.champs.includes(c));
  const menu = (g) => {
    const remplis = g.champs.filter((c) => ligne?.[c.nom] != null).length;
    return repli(`${entite}|${ligne?.id ?? 'nouvelle'}|${g.titre}`, g.titre, nouvelle ? 'facultatif' : `${remplis} sur ${g.champs.length} renseigné${remplis > 1 ? 's' : ''}`,
      { class: 'groupe-champs pleine' }, el('div', { class: 'formulaire grille' }, g.champs.map(champ)));
  };

  const form = el('form', { class: 'formulaire grille', novalidate: true },
    aDesObligatoires ? el('p', { class: 'legende-requis' }, 'Les champs marqués ', el('span', { class: 'requis' }, '*'), ' sont obligatoires.') : '',
    // Les blocs d'horaires à la suite, après les champs simples.
    colonnes.filter((c) => !ecran.horaires?.includes(c.nom) && !range(c)).map(champ),
    colonnes.filter((c) => ecran.horaires?.includes(c.nom)).map(champ),
    groupes.map(menu),
    zoneMessage,
    permis
      ? el('div', { class: 'actions pleine' }, el('button', { type: 'submit' }, nouvelle ? 'Créer' : 'Enregistrer les modifications'))
      : el('p', { class: 'aide pleine' }, 'Lecture seule : votre rôle ne permet pas de modifier ces fiches.'),
  );

  if (permis && !nouvelle) {
    ajouterAnnuler(form, () => {
      if (form.querySelector('button[type=submit]').disabled) return; // enregistrement en cours
      // Refait à neuf : horaires, cases à cocher et communes ont un état qu'un simple « reset » ne rétablit pas.
      const neuf = formulaireFiche(entite, description, droits, ligne, fixes, apres, cacher);
      form.replaceWith(neuf);
      message(neuf.querySelector('.message-fiche'), 'Modifications annulées.', 'info');
      neuf.querySelector('.annuler').focus();
    });
  }

  // Code postal et ville se remplissent l'un l'autre ; la commune de la fiche (tarif) suit.
  lierCodePostalVille(form, entite === 'finance.commune'
    ? { nomVille: 'nom', surChoix: (c) => remplirOfficiel(form.elements.namedItem('code_insee'), c?.codeInsee ?? '') }
    : { surChoix: (c) => form.querySelectorAll('.champ-commune').forEach((bloc) => bloc.retenir?.(c)) });

  if (permis && nouvelle && ecran.codeDepuis) {
    suivreLibelle(form.elements.namedItem(ecran.codeDepuis), form.elements.namedItem('code'), codesExistants(entite));
  }

  // Le champ visible d'une colonne (pour la commune : la zone de recherche, pas l'id caché).
  const champVisible = (n) => form.querySelector(`[data-champ="${n}"]`) ?? form.elements.namedItem(n);
  const signaler = (noms, texte) => {
    for (const n of noms) champVisible(n)?.setAttribute?.('aria-invalid', 'true');
    message(zoneMessage, texte);
    const ferme = champVisible(noms[0])?.closest?.('details');
    if (ferme) ferme.open = true;
    champVisible(noms[0])?.focus?.();
  };
  form.addEventListener('input', (e) => e.target.removeAttribute('aria-invalid'));
  form.addEventListener('change', (e) => e.target.removeAttribute('aria-invalid'));

  form.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    for (const bloc of form.querySelectorAll('.horaires, .choix-multiple')) {
      const erreur = bloc.verifier();
      if (!erreur) continue;
      erreur.champ.setAttribute('aria-invalid', 'true');
      message(zoneMessage, erreur.texte);
      return erreur.champ.focus();
    }
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    try {
      for (const bloc of form.querySelectorAll('.champ-commune')) await bloc.enregistrer?.();
    } catch (erreur) {
      return message(zoneMessage, erreur.message);
    } finally {
      bouton.disabled = false;
    }
    const valeurs = nouvelle ? { ...fixes } : {};
    for (const c of colonnes.filter((x) => x.modifiable)) {
      const saisie = form.elements.namedItem(c.nom);
      if (!nouvelle && saisie.value === saisie.dataset.initial) continue;
      const v = depuisChamp(c, saisie.value);
      if (nouvelle && v === null) continue;
      valeurs[c.nom] = v;
    }
    const manquants = colonnes.filter((c) => c.modifiable && requis(c) && (nouvelle ? valeurs[c.nom] == null : valeurs[c.nom] === null));
    if (manquants.length) return signaler(manquants.map((c) => c.nom), `À remplir : ${manquants.map(nom).join(', ')}.`);

    // « L'un ou l'autre » : exactement un champ rempli dans chaque groupe (valeur finale de la fiche).
    const finale = (n) => (n in valeurs ? valeurs[n] : nouvelle ? null : ligne[n] ?? null);
    for (const groupe of ecran.unParmi ?? []) {
      const remplis = groupe.filter((n) => finale(n) !== null && finale(n) !== undefined);
      if (remplis.length !== 1) {
        const visibles = groupe.filter((n) => colonnes.some((c) => c.nom === n));
        return signaler(visibles, `Choisissez soit « ${nom(groupe[0])} », soit « ${nom(groupe[1])} » : un seul des deux.`);
      }
    }
    if (!nouvelle && !Object.keys(valeurs).length) return message(zoneMessage, 'Aucun changement.', 'info');

    bouton.disabled = true;
    bouton.setAttribute('aria-busy', 'true');
    try {
      const avertissement = await ecran.avertir?.(valeurs, ligne);
      const accord = !avertissement || (avertissement.texte
        ? await confirmer(avertissement.texte, avertissement.action, 'accent')
        : await confirmer(`${avertissement} Enregistrer quand même ?`, 'Enregistrer quand même'));
      if (!accord) {
        bouton.disabled = false;
        bouton.removeAttribute('aria-busy');
        return;
      }
      const resultat = nouvelle
        ? await api('POST', `/fiches/${entite}`, { valeurs })
        : await api('PATCH', `/fiches/${entite}`, { cle: cleDe(description, ligne), valeurs });
      await apres(resultat);
    } catch (erreur) {
      message(zoneMessage, erreur.message);
      bouton.disabled = false;
      bouton.removeAttribute('aria-busy');
    }
  });
  return form;
}

/** Codes déjà pris, pour ne pas en proposer un. Sans réponse, la base refuse de toute façon un doublon. */
async function codesExistants(entite) {
  try {
    const { lignes } = await api('GET', `/fiches/${entite}?limite=200`);
    return lignes.map((l) => l.code);
  } catch {
    return [];
  }
}

/** Bouton « Annuler » rangé à côté du bouton d'envoi. */
export function ajouterAnnuler(form, action) {
  const bouton = el('button', { type: 'button', class: 'secondaire annuler', onclick: action }, 'Annuler');
  (form.querySelector('.actions') ?? form).append(bouton);
}

/** Texte lu par les lecteurs d'écran pour distinguer des boutons identiques (« Ouvrir : Martin Léa »). */
export const pour = (ligne) => el('span', { class: 'visuellement-cache' }, ` : ${ligne.__libelle ?? ''}`);

export const cleDe = (description, ligne) => Object.fromEntries(description.cle.map((c) => [c, ligne[c]]));
export const ouvrable = (description) => description.cle.length === 1 && description.cle[0] === 'id' && ECRANS[`${description.schema}.${description.table}`];

