// Plusieurs fiches liées à cocher (les sites d'une période d'activité), avec « toutes » en premier choix.

import { api, el } from '../commun.js';

/** Tableau d'identifiants PostgreSQL : « {a,b} » ↔ ['a', 'b'] ; vide (NULL) = toutes. Trié, pour comparer. */
export const lireTableau = (texte) => (texte ?? '').replace(/^\{|\}$/g, '').split(',').filter(Boolean).sort();
export const ecrireTableau = (ids) => (ids.length ? `{${[...ids].sort().join(',')}}` : '');

/**
 * Cases à cocher. La valeur envoyée est dans un champ caché ; `bloc.verifier()` renvoie
 * { champ, texte } si rien n'est coché : l'absence de choix ne doit pas valoir « toutes ».
 */
export function champChoixMultiple(entite, c, valeur, titre, tous) {
  const initial = ecrireTableau(lireTableau(valeur));
  const choisis = new Set(lireTableau(valeur));
  const cache = el('input', { type: 'hidden', name: c.nom, value: initial, 'data-initial': initial });
  const caseTous = el('input', { type: 'checkbox', checked: !choisis.size, disabled: !c.modifiable });
  const liste = el('div', { class: 'cases' }, el('p', { class: 'aide' }, 'Chargement…'));
  const casesFiches = () => [...liste.querySelectorAll('input')];
  const mettreAJour = () => { cache.value = ecrireTableau([...choisis]); };

  caseTous.addEventListener('change', () => {
    if (!caseTous.checked) return;
    choisis.clear();
    casesFiches().forEach((x) => { x.checked = false; });
    mettreAJour();
  });

  const caseFiche = (id, libelle) => {
    const coche = el('input', { type: 'checkbox', value: id, checked: choisis.has(id), disabled: !c.modifiable });
    coche.addEventListener('change', () => {
      if (coche.checked) {
        choisis.add(id);
        caseTous.checked = false;
      } else {
        choisis.delete(id);
      }
      mettreAJour();
    });
    return el('label', { class: 'choix' }, coche, el('span', {}, libelle));
  };
  api('GET', `/fiches/${entite}/options/${c.nom}`).then(({ options }) => {
    const connus = new Set(options.map((o) => o.id));
    liste.replaceChildren(
      ...options.map((o) => caseFiche(o.id, o.libelle ?? o.id)),
      // Fiche supprimée depuis : montrée, pour pouvoir la décocher.
      ...[...choisis].filter((id) => !connus.has(id)).map((id) => caseFiche(id, '(fiche supprimée)')));
  }, (erreur) => liste.replaceChildren(el('p', { class: 'message erreur' }, erreur.message)));

  const bloc = el('fieldset', { class: 'choix-multiple' },
    el('legend', {}, titre),
    el('label', { class: 'choix' }, caseTous, el('span', {}, tous)),
    liste, cache);
  bloc.verifier = () => (caseTous.checked || choisis.size
    ? null
    : { champ: caseTous, texte: `${titre} : cochez « ${tous} » ou au moins une case.` });
  return bloc;
}
