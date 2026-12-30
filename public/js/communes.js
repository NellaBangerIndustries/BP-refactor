// Communes du référentiel officiel (API Géo, appelée par le serveur via /api/communes) :
// liste de résultats au clavier, et code postal / ville qui se remplissent l'un l'autre.

import { api, el, message } from './commun.js';

const rechercher = (q) => api('GET', `/communes/recherche?q=${encodeURIComponent(q)}`);

/** « St Denis », « SAINT-DENIS » et « Saint-Denis » sont le même nom. */
const normaliser = (nom) => nom.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim()
  .replace(/\bst(e?)\b/g, 'saint$1');
export const memeNom = (a, b) => normaliser(a) === normaliser(b);

/**
 * Que faire des communes trouvées ? `correspond` : la commune va avec l'autre champ, tel qu'il est ;
 * `remplacable` : l'autre champ est vide ou vient du référentiel, on peut donc l'écraser.
 * Renvoie { retenir } (sans hésitation), { proposer } (à l'utilisateur de choisir) ou null.
 */
export function decider(communes, correspond, remplacable) {
  if (!communes.length) return null;
  const deja = communes.filter(correspond);
  if (deja.length === 1) return { retenir: deja[0] };
  if (communes.length === 1 && remplacable) return { retenir: communes[0] };
  return { proposer: communes };
}

let numeroAide = 0;

/**
 * Résultats sous un champ. Au clavier : flèche bas depuis le champ va au premier, flèches haut/bas
 * parcourent la liste, Échap revient au champ. Le nombre de résultats est annoncé (zone `statut`).
 */
function listeResultats(champ, resultats, texteAide, choisir) {
  const aide = el('span', { id: `aide-commune-${++numeroAide}`, class: 'visuellement-cache' }, texteAide);
  const statut = el('span', { class: 'visuellement-cache', role: 'status' });
  champ.setAttribute('aria-describedby', [champ.getAttribute('aria-describedby'), aide.id].filter(Boolean).join(' '));
  champ.after(aide, statut);
  const boutons = () => [...resultats.querySelectorAll('button')];
  const vider = (annonce = '') => {
    resultats.replaceChildren();
    statut.textContent = annonce;
  };
  champ.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && boutons().length) {
      e.preventDefault();
      boutons()[0].focus();
    }
  });
  resultats.addEventListener('keydown', (e) => {
    const tous = boutons();
    const i = tous.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const suivant = i + (e.key === 'ArrowDown' ? 1 : -1);
      (suivant < 0 ? champ : tous[Math.min(suivant, tous.length - 1)]).focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      champ.focus();
      champ.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    }
  });
  // Cliquer un résultat ne doit pas faire perdre le focus au champ (sinon la liste se fermerait avant le clic).
  resultats.addEventListener('mousedown', (e) => e.preventDefault());

  const afficher = (communes) => {
    const s = communes.length > 1 ? 's' : '';
    statut.textContent = communes.length ? `${communes.length} commune${s} trouvée${s}.` : 'Aucune commune trouvée.';
    resultats.replaceChildren(...communes.map((c) => {
      const bouton = el('button', { type: 'button', class: 'secondaire' },
        el('span', {}, el('strong', {}, c.nom), ` — ${c.codePostal}`), el('span', { class: 'visuellement-cache' }, ', '), el('small', { class: 'aide' }, c.departement ?? ''));
      bouton.addEventListener('click', () => choisir(c, bouton));
      return el('li', {}, bouton);
    }));
  };
  return { afficher, vider };
}

/** Champ de recherche (nom ou code postal) : `choisir(commune)` reçoit la commune officielle retenue. */
export function brancherRechercheCommune(champ, resultats, zoneMessage, choisir) {
  let minuterie;
  let derniere = 0;
  const liste = listeResultats(champ, resultats, 'Tapez au moins deux caractères, puis flèche bas pour parcourir les communes trouvées.', async (c, bouton) => {
    bouton.disabled = true;
    try {
      await choisir(c);
    } catch (erreur) {
      message(zoneMessage, erreur.message);
      bouton.disabled = false;
    }
  });
  // Entrée ne doit pas envoyer le formulaire qui contient la recherche.
  champ.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  champ.addEventListener('input', () => {
    clearTimeout(minuterie);
    const numero = ++derniere;
    const q = champ.value.trim();
    if (q.length < 2) return liste.vider();
    minuterie = setTimeout(async () => {
      try {
        const communes = await rechercher(q);
        if (numero !== derniere) return; // une frappe plus récente a sa propre réponse
        message(zoneMessage, '');
        liste.afficher(communes);
        if (!communes.length) resultats.replaceChildren(el('li', { class: 'vide' }, 'Aucune commune trouvée.'));
      } catch (erreur) {
        if (numero === derniere) message(zoneMessage, erreur.message);
      }
    }, 300);
  });
}

/** Ajoute la commune à l'établissement (sans doublon) ; la réponse porte son id local. */
export const ajouterCommune = (c) => api('POST', '/communes', { codeInsee: c.codeInsee, codePostal: c.codePostal });

/** Écrit une valeur venue du référentiel : elle pourra être remplacée par une autre commune. */
export function remplirOfficiel(champ, valeur) {
  if (!champ) return;
  champ.value = valeur;
  champ.dataset.officiel = valeur;
  champ.removeAttribute('aria-invalid');
}

/**
 * Relie le code postal et la ville d'un formulaire : l'un remplit l'autre. S'il y a plusieurs
 * possibilités, la liste est proposée. Rien n'est imposé : une adresse à l'étranger ou un nom absent
 * du référentiel reste tel que saisi, et une panne du référentiel n'empêche pas d'enregistrer.
 * `surChoix(commune)` suit la commune retenue ; null quand l'ancienne ne va plus et qu'il faut choisir.
 */
export function lierCodePostalVille(form, { nomVille = 'ville', surChoix = () => {} } = {}) {
  const code = form.elements.namedItem('code_postal');
  const ville = form.elements.namedItem(nomVille);
  if (!code || !ville || code.disabled || ville.disabled) return;
  for (const c of [code, ville]) c.dataset.officiel = c.value;
  const remplacable = (c) => c.value.trim() === '' || c.value === c.dataset.officiel;
  const enFrance = () => ['', 'FR'].includes((form.elements.namedItem('pays')?.value ?? '').trim().toUpperCase());

  let derniere = 0;
  let minuterie;
  const listes = [];
  const fermer = () => listes.forEach((l) => l.vider());
  // « Annuler » : une réponse encore en route ne doit pas remplir les champs rétablis.
  form.addEventListener('reset', () => {
    clearTimeout(minuterie);
    derniere++;
    fermer();
    for (const c of [code, ville]) c.dataset.officiel = c.defaultValue;
  });
  const retenir = (c, champ) => {
    clearTimeout(minuterie);
    derniere++;
    remplirOfficiel(code, c.codePostal);
    remplirOfficiel(ville, c.nom);
    surChoix(c);
    fermer();
    champ.liste.vider(`${c.nom}, ${c.codePostal}.`);
  };
  const demander = async (q, suite) => {
    const numero = ++derniere;
    try {
      const communes = await rechercher(q);
      if (numero === derniere) suite(communes);
    } catch {
      // Simple aide à la saisie : sans réponse du référentiel, on continue à la main.
    }
  };
  const appliquer = (champ, autre, communes, correspond) => {
    const choix = decider(communes, correspond, remplacable(autre));
    if (choix?.retenir) return retenir(choix.retenir, champ);
    champ.liste.afficher(choix?.proposer ?? []);
    // L'ancienne valeur officielle ne va plus avec la nouvelle saisie : mieux vaut vide que faux.
    if (choix && remplacable(autre)) {
      remplirOfficiel(autre, '');
      surChoix(null);
    }
  };

  const equiper = (input, texteAide) => {
    const resultats = el('ul', { class: 'resultats' });
    const bloc = el('div', { class: 'champ-commune' });
    input.replaceWith(bloc);
    bloc.append(input, resultats);
    const champ = { input, bloc, modifie: false };
    champ.liste = listeResultats(input, resultats, texteAide, (c) => {
      champ.modifie = false;
      retenir(c, champ);
      input.focus();
    });
    listes.push(champ.liste);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      derniere++;
      champ.liste.vider();
    });
    form.addEventListener('focusin', (e) => { if (!bloc.contains(e.target)) champ.liste.vider(); });
    return champ;
  };

  const champCode = equiper(code, 'La ville se remplit d’après le code postal. S’il y a plusieurs communes, flèche bas pour choisir.');
  const champVille = equiper(ville, 'Le code postal se remplit d’après la ville. Flèche bas pour parcourir les communes trouvées.');

  code.addEventListener('input', () => {
    clearTimeout(minuterie);
    derniere++;
    fermer();
    const q = code.value.replace(/\s/g, '');
    if (!/^\d{5}$/.test(q) || !enFrance()) return;
    demander(q, (communes) => appliquer(champCode, ville, communes, (c) => memeNom(c.nom, ville.value)));
  });

  ville.addEventListener('input', () => {
    clearTimeout(minuterie);
    derniere++;
    champVille.modifie = true;
    champCode.liste.vider();
    const q = ville.value.trim();
    if (q.length < 2 || !enFrance()) return fermer();
    minuterie = setTimeout(() => demander(q, champVille.liste.afficher), 300);
  });
  // En quittant la ville : un nom complet et sans ambiguïté suffit, pas besoin de cliquer.
  champVille.bloc.addEventListener('focusout', (e) => {
    if (champVille.bloc.contains(e.relatedTarget) || !champVille.modifie) return;
    champVille.modifie = false;
    clearTimeout(minuterie);
    const q = ville.value.trim();
    if (q.length < 2 || !enFrance()) return;
    demander(q, (communes) => {
      const exactes = communes.filter((c) => memeNom(c.nom, q));
      if (exactes.length) appliquer(champVille, code, exactes, (c) => c.codePostal === code.value.trim());
    });
  });
}
