// Fiche d'une salle : y ranger un matériel de l'inventaire, ou en créer un après confirmation.

import { api, el, message } from './commun.js';
import { confirmer } from './dialogues.js';
import { champ } from './formulaires.js';

const chercher = (texte, limite) => api('GET', `/fiches/ressources.materiel?recherche=${encodeURIComponent(texte)}&limite=${limite}`);
const memeTexte = (a, b) => a.trim().localeCompare(b.trim(), 'fr', { sensitivity: 'base' }) === 0;

/** `apres(texte)` : annonce le résultat et redessine la fiche. */
export function ajoutMaterielSalle(salleId, apres) {
  const zoneMessage = el('div', { class: 'pleine' });
  const statut = el('span', { class: 'visuellement-cache', role: 'status' });
  const resultats = el('ul', { class: 'resultats pleine' });
  const bouton = el('button', { type: 'submit' }, 'Ajouter');
  const form = el('form', { class: 'formulaire grille', novalidate: true },
    champ('Matériel', { name: 'libelle', autocomplete: 'off', required: true }, 'Tapez son nom ou son numéro d’inventaire : s’il existe déjà, choisissez-le dans la liste.'),
    champ('Quantité', { name: 'quantite', type: 'number', min: 1, step: 1, value: 1 }, 'Utilisée seulement pour créer un nouveau matériel.'),
    resultats, statut, zoneMessage,
    el('div', { class: 'actions pleine' }, bouton));
  const libelle = form.elements.namedItem('libelle');
  const quantite = form.elements.namedItem('quantite');

  /** Bloque les boutons pendant `action`, et montre son erreur éventuelle. */
  const executer = async (action) => {
    const boutons = [...form.querySelectorAll('button')].filter((b) => !b.disabled);
    boutons.forEach((b) => { b.disabled = true; });
    message(zoneMessage, '');
    try {
      await action();
    } catch (erreur) {
      message(zoneMessage, erreur.message);
    } finally {
      boutons.forEach((b) => { b.disabled = false; });
    }
  };

  const placer = (m) => executer(async () => {
    if (m.salle_id && !(await confirmer(`« ${m.__libelle} » est actuellement dans : ${m.salle_id__libelle ?? 'une autre salle'}. Le déplacer ici ?`, 'Déplacer'))) return;
    await api('PATCH', '/fiches/ressources.materiel', { cle: { id: m.id }, valeurs: { salle_id: salleId } });
    await apres(`« ${m.__libelle} » est maintenant rangé dans cette salle.`);
  });

  let minuterie;
  let derniere = 0;
  libelle.addEventListener('input', () => {
    clearTimeout(minuterie);
    libelle.removeAttribute('aria-invalid');
    const numero = ++derniere;
    const q = libelle.value.trim();
    if (q.length < 2) {
      statut.textContent = '';
      return resultats.replaceChildren();
    }
    minuterie = setTimeout(async () => {
      try {
        const { lignes } = await chercher(q, 8);
        if (numero !== derniere) return; // une frappe plus récente a sa propre réponse
        statut.textContent = lignes.length ? `${lignes.length} matériel${lignes.length > 1 ? 's' : ''} trouvé${lignes.length > 1 ? 's' : ''} dans la section Matériel.` : 'Aucun matériel trouvé.';
        resultats.replaceChildren(...lignes.map((m) => {
          const ici = m.salle_id === salleId;
          return el('li', {}, el('button', { type: 'button', class: 'secondaire', disabled: ici, onclick: () => placer(m) },
            el('strong', {}, m.__libelle), el('small', { class: 'aide' }, ici ? 'déjà dans cette salle' : m.salle_id ? `actuellement : ${m.salle_id__libelle ?? 'autre salle'}` : 'sans salle')));
        }));
      } catch (erreur) {
        if (numero === derniere) message(zoneMessage, erreur.message);
      }
    }, 300);
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const nom = libelle.value.trim();
    const refuser = (c, texte) => {
      c.setAttribute('aria-invalid', 'true');
      c.focus();
      message(zoneMessage, texte);
    };
    quantite.removeAttribute('aria-invalid');
    if (!nom) return refuser(libelle, 'Indiquez le nom du matériel.');
    if (!/^[1-9]\d*$/.test(quantite.value)) return refuser(quantite, 'La quantité doit être un nombre entier, d’au moins 1.');
    return executer(async () => {
      const { lignes } = await chercher(nom, 200);
      const existe = lignes.some((m) => memeTexte(m.libelle, nom));
      const question = existe
        ? `« ${nom} » existe déjà dans la section Matériel. Pour le ranger ici, annulez et choisissez-le dans la liste. Créer quand même un autre « ${nom} » ?`
        : `« ${nom} » n’existe pas dans la section Matériel. Le créer et le ranger dans cette salle ?`;
      if (!(await confirmer(question, 'Créer'))) return;
      await api('POST', '/fiches/ressources.materiel', { valeurs: { libelle: nom, quantite: quantite.value, salle_id: salleId } });
      await apres(`« ${nom} » créé dans la section Matériel et rangé dans cette salle. Ouvrez-le pour compléter sa catégorie ou son état.`);
    });
  });
  return form;
}
