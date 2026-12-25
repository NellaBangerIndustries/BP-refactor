// Gestion globale (super administrateur) : toutes les tables, ligne par ligne.

import { api, el, message, tableau } from '../commun.js';
import { avertir, confirmer } from '../dialogues.js';
import { pour } from '../formulaires.js';
import { icone } from '../icones.js';

const PAGE = 50;
/** État de l'onglet : table choisie, page, ligne en édition (null = aucune, {} = nouvelle, { cle } = existante). */
const gestion = { table: null, decalage: 0, edition: null, tri: null };

const nomComplet = (t) => `${t.schema}.${t.table}`;
const cleDe = (description, ligne) => Object.fromEntries(description.cle.map((c) => [c, ligne[c]]));
const libelleCellule = (valeur, colonne) =>
  valeur === null ? '—'
    : colonne.categorie === 'B' ? (valeur === 'true' ? 'oui' : 'non')
    : valeur.length > 120 ? `${valeur.slice(0, 120)}…` : valeur;

/** Champ adapté au type de la colonne ; la valeur affichée est le texte PostgreSQL. */
function saisie(colonne, valeur) {
  const nom = colonne.nom;
  if (colonne.categorie === 'B') {
    const actuelle = valeur === 'true' || valeur === 'false' ? valeur : '';
    return el('select', { name: nom },
      [['', '— (vide)'], ['true', 'oui'], ['false', 'non']].map(([v, t]) => el('option', { value: v, selected: v === actuelle }, t)));
  }
  const long = colonne.categorie === 'A' || colonne.type.startsWith('json') || (valeur?.length ?? 0) > 60;
  return long
    ? el('textarea', { name: nom, rows: 3 }, valeur ?? '')
    : el('input', { name: nom, value: valeur ?? undefined, autocomplete: 'off' });
}

function aideColonne(colonne) {
  const morceaux = [colonne.type];
  if (!colonne.nullable && !colonne.defaut) morceaux.push('obligatoire');
  if (colonne.defaut) morceaux.push(`défaut : ${colonne.defaut}`);
  if (colonne.reference) morceaux.push(`→ ${colonne.reference}`);
  return morceaux.join(' · ');
}

function formulaireLigne(description, ligne, rafraichir) {
  const nouvelle = !ligne;
  const colonnes = description.colonnes.filter((c) => c.modifiable && !(description.cloisonnee && c.nom === 'organisation_id'));
  const zoneMessage = el('div');
  const form = el('form', { class: 'formulaire large', novalidate: true },
    colonnes.map((c) => el('label', {}, el('span', {}, c.nom, el('small', { class: 'aide' }, `  ${aideColonne(c)}`)), saisie(c, ligne?.[c.nom] ?? null))),
    description.cloisonnee ? el('p', { class: 'aide' }, 'organisation_id : rempli automatiquement avec l’établissement actif.') : '',
    el('p', { class: 'aide' }, nouvelle
      ? 'Un champ laissé vide prend sa valeur par défaut (ou reste vide).'
      : 'Seuls les champs changés sont enregistrés ; un champ vidé devient vide (NULL).'),
    zoneMessage,
    el('div', { class: 'actions' },
      el('button', { type: 'submit' }, nouvelle ? 'Ajouter la ligne' : 'Enregistrer'),
      el('button', { type: 'button', class: 'secondaire', onclick: () => { gestion.edition = null; rafraichir(); } }, 'Annuler')),
  );
  form.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const valeurs = {};
    for (const c of colonnes) {
      const brute = form.elements.namedItem(c.nom).value;
      const vide = brute.trim() === '';
      if (nouvelle) {
        if (!vide) valeurs[c.nom] = brute;
        continue;
      }
      // Comparaison dans le format texte PostgreSQL (booléens : 'true' / 'false', comme le select).
      const apres = vide ? null : brute;
      if (apres !== ligne[c.nom]) valeurs[c.nom] = vide ? null : brute;
    }
    const chemin = `/gestion/tables/${description.schema}/${description.table}/lignes`;
    try {
      if (nouvelle) {
        await api('POST', chemin, { valeurs });
      } else {
        if (!Object.keys(valeurs).length) return message(zoneMessage, 'Aucun changement.', 'info');
        await api('PATCH', chemin, { cle: cleDe(description, ligne), valeurs });
      }
      gestion.edition = null;
      await rafraichir();
    } catch (erreur) {
      message(zoneMessage, erreur.message);
    }
  });
  return form;
}

export async function afficherGestion(zone, _chemin, rafraichir) {
  const tables = await api('GET', '/gestion/tables');
  if (!tables.some((t) => nomComplet(t) === gestion.table)) gestion.table = tables[0] ? nomComplet(tables[0]) : null;
  if (!gestion.table) return zone.append(el('p', { class: 'vide' }, 'Aucune table accessible.'));

  const changerDeTable = (e) => { gestion.table = e.target.value; gestion.decalage = 0; gestion.edition = null; gestion.tri = null; rafraichir(); };
  const schemas = [...new Set(tables.map((t) => t.schema))];
  const choix = el('select', { 'aria-label': 'Table', onchange: changerDeTable },
    schemas.map((schema) => {
      const duSchema = tables.filter((t) => t.schema === schema);
      return el('optgroup', { label: `${schema} (${duSchema.length})` },
        duSchema.map((t) => el('option', { value: nomComplet(t), selected: nomComplet(t) === gestion.table },
          `${t.table}${t.vue ? ' (vue)' : ''}${t.inserer || t.modifier || t.supprimer ? '' : ' — lecture seule'}`)));
    }));

  const [schema, table] = gestion.table.split('.');
  const ordre = gestion.tri ? `&tri=${encodeURIComponent(gestion.tri.cle)}&sens=${gestion.tri.sens}` : '';
  const { description: d, lignes, total } = await api('GET', `/gestion/tables/${schema}/${table}?limite=${PAGE}&decalage=${gestion.decalage}${ordre}`);
  const avecCle = d.cle.length > 0;
  const droits = [d.droits.inserer && 'ajout', d.droits.modifier && avecCle && 'modification', d.droits.supprimer && avecCle && 'suppression'].filter(Boolean);

  const supprimer = async (ligne) => {
    if (!(await confirmer(`Supprimer cette ligne de ${nomComplet(d)} ?`, 'Supprimer'))) return;
    try {
      await api('DELETE', `/gestion/tables/${schema}/${table}/lignes`, { cle: cleDe(d, ligne) });
      await rafraichir();
    } catch (erreur) {
      avertir(erreur.message);
    }
  };
  const editer = (ligne) => { gestion.edition = { cle: cleDe(d, ligne) }; rafraichir(); };
  const changerDePage = (decalage) => { gestion.decalage = decalage; gestion.edition = null; rafraichir(); };

  zone.append(
    el('p', { class: 'aide' }, `${tables.length} tables. Toutes les écritures passent par la RLS, les contraintes et le journal d’audit, dans l’établissement actif.`),
    el('div', { class: 'barre' }, choix,
      d.droits.inserer ? el('button', { type: 'button', class: 'accent', onclick: () => { gestion.edition = {}; rafraichir(); } }, icone('plus'), 'Nouvelle ligne') : ''),
    el('p', { class: 'aide' },
      droits.length ? `Autorisé : ${droits.join(', ')}.` : 'Lecture seule pour l’API (table de référence, journal ou vue).',
      !avecCle && !d.vue ? ' Pas de clé primaire : modification et suppression impossibles ici.' : '',
      d.cloisonnee ? '' : ' Table commune à tous les établissements.'),
  );

  if (gestion.edition) {
    const cible = gestion.edition.cle ? JSON.stringify(gestion.edition.cle) : null;
    const ligne = cible ? lignes.find((l) => JSON.stringify(cleDe(d, l)) === cible) ?? null : null;
    if (cible && !ligne) gestion.edition = null;
    else zone.append(el('h2', {}, ligne ? 'Modifier la ligne' : 'Nouvelle ligne'), formulaireLigne(d, ligne, rafraichir));
  }

  zone.append(
    tableau(lignes, [
      ...d.colonnes.map((c) => ({ titre: c.nom, rendu: (l) => libelleCellule(l[c.nom], c), tri: c.masquee ? undefined : c.nom })),
      ...(avecCle && (d.droits.modifier || d.droits.supprimer)
        ? [{
            titre: '',
            rendu: (l) => el('div', { class: 'actions' },
              d.droits.modifier ? el('button', { type: 'button', class: 'secondaire', onclick: () => editer(l) }, 'Modifier', pour(`ligne ${JSON.stringify(cleDe(d, l))}`)) : '',
              d.droits.supprimer ? el('button', { type: 'button', class: 'danger', onclick: () => supprimer(l) }, 'Supprimer', pour(`ligne ${JSON.stringify(cleDe(d, l))}`)) : ''),
          }]
        : []),
    ], 'Aucune ligne pour cet établissement.', nomComplet(d), {
      // Liste paginée : le serveur trie toutes les lignes, pas seulement la page affichée.
      tri: gestion.tri,
      trier: async (tri) => {
        gestion.tri = tri;
        gestion.decalage = 0;
        gestion.edition = null;
        await rafraichir();
      },
    }),
    el('nav', { class: 'barre pagination', 'aria-label': 'Pages de lignes' },
      el('button', { type: 'button', class: 'secondaire', disabled: gestion.decalage === 0, onclick: () => changerDePage(Math.max(0, gestion.decalage - PAGE)) }, el('span', { 'aria-hidden': 'true' }, '←'), 'Précédent'),
      el('span', {}, total ? `Lignes ${gestion.decalage + 1}–${gestion.decalage + lignes.length} sur ${total}` : '0 ligne'),
      el('button', { type: 'button', class: 'secondaire', disabled: gestion.decalage + PAGE >= total, onclick: () => changerDePage(gestion.decalage + PAGE) }, 'Suivant', el('span', { 'aria-hidden': 'true' }, '→'))),
  );
}

