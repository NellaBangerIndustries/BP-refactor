// Écrans de fiches : liste d'un onglet, fiche ouverte et ses sous-listes.

import { annoncer, api, el, message, tableau } from '../commun.js';
import { avertir, confirmer } from '../dialogues.js';
import { icone } from '../icones.js';
import { infoColonne, INFOS_ONGLETS } from '../infos.js';
import { panneauAccesEnseignant } from '../acces-enseignant.js';
import { panneauAccesEleve } from '../acces-eleve.js';
import { panneauCoursEleve } from '../cours-eleve.js';
import { aUnDossier, dossier } from '../dossiers/dossier.js';
import { ajoutMaterielSalle } from '../materiel-salle.js';
import { peut } from '../etat.js';
import { afficherFichesAbandonnees } from '../fiches-abandonnees.js';
import { afficherNouvelleInscription } from '../nouvelle-inscription.js';
import { afficherRappels, bandeauRappels } from '../rappels-materiel.js';
import { afficherReinscriptions, panneauReinscription } from '../reinscriptions.js';
import { prochainesDabord, repli } from '../repli.js';
import { panneauCalendrier } from '../calendrier.js';
import { ECRANS, SECTIONS_FICHES } from './ecrans.js';
import { ajouterAnnuler, cleDe, formulaireFiche, ouvrable, pour, rechercheCommune, saisissable } from './formulaire.js';
import { affichage, dateDepuisPg, estHorodatage, libelleColonne, libelleValeur } from './valeurs.js';

/** Colonnes d'une liste : celles de l'écran (sauf `exclues`), puis les colonnes calculées. */
function colonnesListe(entite, description, exclues = []) {
  const ecran = ECRANS[entite] ?? {};
  const noms = ecran.liste ?? description.colonnes.filter((c) => saisissable(c, {})).slice(0, 5).map((c) => c.nom);
  const colonnes = noms
      .filter((nom) => !exclues.includes(nom))
      .map((nom) => description.colonnes.find((c) => c.nom === nom))
      .filter(Boolean)
      .map((c) => ({ titre: libelleColonne(c.nom, entite), info: ecran.aides?.[c.nom] ?? infoColonne(entite, c.nom), rendu: (ligne) => affichage(c, ligne, entite), tri: c.nom, valeurTri: (ligne) => valeurTriable(c, ligne) }));
  if (ecran.apercu) colonnes.splice(1, 0, { titre: ecran.apercu, rendu: (ligne) => ligne.__apercu ?? '—' });
  return [...colonnes, ...(ecran.calculees ?? [])];
}

/** Valeur qui ordonne une colonne comme on la lit : libellé d'une fiche liée, nombre, date réelle… */
function valeurTriable(c, ligne) {
  const v = ligne[c.nom];
  if (v === null || v === undefined) return null;
  if (c.reference || c.referenceMultiple) return ligne[`${c.nom}__libelle`] ?? null;
  if (c.valeursPermises) return libelleValeur(c.nom, v);
  if (c.categorie === 'N' || c.nom === 'jour_semaine') return Number(v);
  if (c.categorie === 'B') return v === 'true' ? 1 : 0;
  if (estHorodatage(c)) return dateDepuisPg(v)?.getTime() ?? v;
  return v;
}

/** Actions en un clic d'une ligne (« Enregistrer le retour »…), si le rôle permet de modifier. */
function actionsRapides(entite, description, droits, ligne, ctx) {
  if (!droits.modifier) return [];
  return (ECRANS[entite]?.actions ?? [])
    .filter((a) => a.si(ligne))
    .map((a) => {
      const bouton = el('button', { type: 'button', class: 'secondaire', 'data-info': a.info }, a.libelle, pour(ligne));
      bouton.addEventListener('click', async () => {
        if (a.confirmation) {
          const { texte, action } = a.confirmation(ligne);
          if (!(await confirmer(texte, action, 'accent'))) return;
        }
        bouton.disabled = true;
        try {
          await api('PATCH', `/fiches/${entite}`, { cle: cleDe(description, ligne), valeurs: a.valeurs() });
          annonce = typeof a.annonce === 'function' ? a.annonce(ligne) : a.annonce;
          await ctx.rafraichir();
        } catch (erreur) {
          bouton.disabled = false;
          avertir(erreur.message);
        }
      });
      return bouton;
    });
}

async function supprimerFiche(entite, description, ligne) {
  const nom = ECRANS[entite]?.fiche ?? 'fiche';
  if (!(await confirmer(`Supprimer cette fiche (${nom}) : ${ligne.__libelle ?? ''} ?`, 'Supprimer'))) return false;
  try {
    await api('DELETE', `/fiches/${entite}`, { cle: cleDe(description, ligne) });
    return true;
  } catch (erreur) {
    avertir(erreur.message);
    return false;
  }
}

/** Enlève une fiche d'une sous-liste sans la supprimer : son lien vers la fiche ouverte est vidé. */
async function detacherFiche(enfant, description, ligne) {
  if (!(await confirmer(`Retirer d’ici : ${ligne.__libelle ?? ''} ? ${enfant.detacher}`, 'Retirer'))) return false;
  try {
    await api('PATCH', `/fiches/${enfant.entite}`, { cle: cleDe(description, ligne), valeurs: { [enfant.par]: null } });
    return true;
  } catch (erreur) {
    avertir(erreur.message);
    return false;
  }
}

/** Onglets qui ne sont pas une simple liste de fiches (`selon` dans ecrans.js = entité dont ils suivent les droits). */
const ONGLETS = { reinscriptions: afficherReinscriptions, 'nouvelle-inscription': afficherNouvelleInscription, 'fiches-abandonnees': afficherFichesAbandonnees, 'rappels-materiel': afficherRappels };

// --- Écrans ------------------------------------------------------------------------------

/** Recherche, page et formulaire de création ouverts, par liste (conservés entre deux affichages). */
const etatsListes = {};

/**
 * Affiche une section : onglets, puis la liste d'un onglet ou une fiche.
 * `chemin` = [entite?, id?] lu dans l'adresse (#section/entite/id).
 */
export async function afficherFiches(zone, section, chemin, rafraichir) {
  const catalogue = await api('GET', '/fiches');
  const droits = new Map(catalogue.map((d) => [d.entite, d]));
  const accessible = (e) => droits.has(ECRANS[e]?.selon ?? e) && (ECRANS[e]?.permissions ?? []).every(peut);
  const onglets = SECTIONS_FICHES[section].filter(accessible);
  if (!onglets.length) return zone.append(el('p', { class: 'vide' }, 'Votre rôle ne donne accès à aucune fiche de cette section.'));

  const [demandee, id] = chemin;
  const existe = demandee && ECRANS[demandee] && accessible(demandee) && (id || !ECRANS[demandee].sansListe);
  const entite = existe ? demandee : onglets[0];
  zone.append(el('nav', { class: 'onglets', 'aria-label': 'Rubriques de la section' },
    onglets.map((e) => el('a', { href: `#${section}/${e}`, 'data-info': INFOS_ONGLETS[e], 'aria-current': e === entite ? 'page' : undefined }, ECRANS[e].titre))));

  if (annonce) {
    zone.append(el('p', { class: 'message succes', role: 'status' }, annonce));
    annonce = null;
  }
  const ctx = { section, droits, rafraichir };
  if (ONGLETS[entite]) {
    return ONGLETS[entite](zone, { modifier: Boolean(droits.get(ECRANS[entite].selon).inserer) }, async (texte) => {
      annonce = texte;
      await rafraichir();
    }, id);
  }
  if (ECRANS[entite].unique) return afficherFicheUnique(zone, ctx, entite);
  if (id) return afficherFiche(zone, ctx, entite, id);
  return afficherListe(zone, ctx, entite);
}

async function afficherListe(zone, ctx, entite) {
  const ecran = ECRANS[entite];
  const etat = (etatsListes[entite] ??= { recherche: '', decalage: 0, creation: false, tri: null });
  const PAGE = 50;
  const requete = `/fiches/${entite}?limite=${PAGE}&decalage=${etat.decalage}${etat.recherche ? `&recherche=${encodeURIComponent(etat.recherche)}` : ''}`
    + (etat.tri ? `&tri=${encodeURIComponent(etat.tri.cle)}&sens=${etat.tri.sens}` : '');
  const { description, droits, lignes, total } = await api('GET', requete);

  const rechercher = el('form', { class: 'barre', role: 'search', 'aria-label': ecran.titre },
    el('input', { type: 'search', name: 'q', value: etat.recherche, placeholder: `Rechercher dans : ${ecran.titre.toLowerCase()}`, 'aria-label': `Rechercher dans : ${ecran.titre}` }),
    el('button', { type: 'submit', class: 'secondaire' }, icone('recherche'), 'Rechercher'),
    el('span', { class: 'espace-flexible' }),
    ecran.creation && ECRANS[ecran.creation].permissions.every(peut)
      ? el('a', { class: 'bouton accent', href: `#inscriptions/${ecran.creation}` }, icone('plus'), ECRANS[ecran.creation].titre)
      : droits.inserer && !etat.creation
      ? el('button', { type: 'button', class: 'accent', onclick: () => { etat.creation = true; ctx.rafraichir(); } }, icone('plus'), `Nouvelle fiche : ${ecran.fiche}`)
      : '');
  rechercher.addEventListener('submit', (e) => {
    e.preventDefault();
    etat.recherche = rechercher.elements.namedItem('q').value.trim();
    etat.decalage = 0;
    ctx.rafraichir();
  });
  // Simple aide : sans réponse, l'inventaire s'affiche quand même.
  if (entite === 'ressources.materiel' && ctx.droits.has('ressources.pret')) zone.append(await bandeauRappels().catch(() => ''));
  zone.append(rechercher);

  if (entite === 'finance.commune' && droits.inserer) {
    zone.append(el('div', { class: 'panneau' },
      el('h2', {}, 'Ajouter une commune du référentiel officiel'),
      el('p', { class: 'aide' }, 'Nom, code INSEE et code postal viennent de l’API Géo de l’État. Ouvrez ensuite la commune pour lui donner sa zone tarifaire.'),
      rechercheCommune(async (commune) => {
        annonce = commune.creee ? `${commune.libelle} ajoutée.` : `${commune.libelle} était déjà dans la liste.`;
        await ctx.rafraichir();
      })));
  }

  if (etat.creation) {
    const form = formulaireFiche(entite, description, droits, null, {}, async ({ cle, calendrier }) => {
      etat.creation = false;
      if (calendrier) annonce = messageCalendrier(calendrier);
      if (ouvrable(description) && cle?.id) location.hash = `#${ctx.section}/${entite}/${cle.id}`;
      else await ctx.rafraichir();
    });
    ajouterAnnuler(form, () => { etat.creation = false; ctx.rafraichir(); });
    if (entite === 'socle.annee_scolaire') preremplirAnnee(form);
    zone.append(el('section', { class: 'panneau', 'aria-label': `Nouvelle fiche : ${ecran.fiche}` }, el('h2', {}, `Nouvelle fiche : ${ecran.fiche}`), form));
  }

  zone.append(
    tableau(lignes, [
      // Le serveur ne trie que sur de vraies colonnes : une colonne calculée n'est pas triable ici.
      ...colonnesListe(entite, description).map((c) => (c.tri && !description.colonnes.some((x) => x.nom === c.tri) ? { ...c, tri: undefined } : c)),
      ...(ouvrable(description)
        ? [{ titre: '', rendu: (l) => el('div', { class: 'actions' },
            actionsRapides(entite, description, droits, l, ctx),
            el('a', { class: 'bouton secondaire', href: `#${ctx.section}/${entite}/${l.id}` }, 'Ouvrir', pour(l))) }]
        : []),
    ], etat.recherche ? `Aucun résultat pour « ${etat.recherche} ».` : 'Aucune fiche pour l’instant.', ecran.titre, {
      // Tri sur toute la liste (pas seulement la page affichée) : c'est le serveur qui ordonne.
      tri: etat.tri,
      trier: async (tri) => {
        etat.tri = tri;
        etat.decalage = 0;
        await ctx.rafraichir();
      },
    }),
    total > PAGE || etat.decalage
      ? el('nav', { class: 'barre pagination', 'aria-label': 'Pages de résultats' },
          el('button', { type: 'button', class: 'secondaire', disabled: etat.decalage === 0, onclick: () => { etat.decalage = Math.max(0, etat.decalage - PAGE); ctx.rafraichir(); } }, el('span', { 'aria-hidden': 'true' }, '←'), 'Précédent'),
          el('span', {}, `${etat.decalage + 1}–${etat.decalage + lignes.length} sur ${total}`),
          el('button', { type: 'button', class: 'secondaire', disabled: etat.decalage + PAGE >= total, onclick: () => { etat.decalage += PAGE; ctx.rafraichir(); } }, 'Suivant', el('span', { 'aria-hidden': 'true' }, '→')))
      : el('p', { class: 'aide pagination' }, total ? `${total} fiche${total > 1 ? 's' : ''}` : ''),
  );
}

/**
 * Nouvelle année scolaire : libellé et dates nationales (rentrée, veille des grandes vacances)
 * de la prochaine année que l'établissement n'a pas. Seuls les champs encore vides sont remplis ;
 * une date pas encore publiée par l'Éducation nationale est signalée, jamais inventée.
 */
async function preremplirAnnee(form) {
  const noter = (...texte) => {
    if (!form.isConnected) return;
    form.querySelector('.note-calendrier')?.remove();
    form.querySelector('.actions')?.before(el('p', { class: 'aide pleine note-calendrier' }, ...texte));
  };
  let annee;
  try {
    ({ annee } = await api('GET', '/calendrier/annee-suivante'));
  } catch (erreur) {
    // Sans le droit « administration », pas de suggestion : le formulaire reste simplement vide.
    if (erreur.statut !== 403) noter(`Dates nationales indisponibles (${erreur.message}) : saisissez-les.`);
    return;
  }
  if (!annee || !form.isConnected) return;
  const remplir = (nom, valeur) => {
    const champ = form.elements.namedItem(nom);
    if (!valeur || !champ || champ.value) return false;
    champ.value = valeur;
    return true;
  };
  const libelle = remplir('libelle', annee.libelle);
  const debut = remplir('date_debut', annee.debut);
  const fin = remplir('date_fin', annee.fin);
  if (!libelle && !debut && !fin) return;

  const manquantes = [!annee.debut && 'la rentrée', !annee.fin && 'le début des grandes vacances'].filter(Boolean);
  if (!manquantes.length) {
    noter(`Pré-rempli avec le calendrier scolaire national ${annee.libelle} (métropole, zones A, B et C) : `,
      'début = jour de la rentrée, fin = veille des grandes vacances. Vous pouvez modifier ces dates.');
  } else {
    noter(`Calendrier scolaire national ${annee.libelle} : ${manquantes.join(' et ')} `,
      `${manquantes.length > 1 ? 'ne sont' : 'n’est'} pas encore publié${manquantes.length > 1 ? 's' : ''} par l’Éducation nationale. `,
      annee.debut || annee.fin ? 'La date connue est pré-remplie ; saisissez l’autre.' : 'Saisissez les dates.');
  }
  annoncer(`Année ${annee.libelle} pré-remplie${manquantes.length ? ' en partie' : ''} avec le calendrier scolaire national.`);
}

/** Ce que la création d'une année a fait de son calendrier (réponse de l'API). */
function messageCalendrier(c) {
  const fin = ' Ses jours fériés sont ajoutés aux jours fermés.';
  const n = (x, un, plusieurs) => `${x} ${x > 1 ? plusieurs : un}`;
  switch (c.statut) {
    case 'ok':
      return `Année créée : ${n(c.periodes, 'période d’activité', 'périodes d’activité')}, vacances de l’académie de ${c.academie} retirées`
        + `${c.ponts ? `, ${n(c.ponts, 'pont fermé', 'ponts fermés')}` : ''}.${fin}`;
    case 'sans_academie':
      return `Année créée.${fin} Pour que ses périodes d’activité soient créées sans les vacances scolaires, `
        + 'choisissez l’académie dans Mon établissement › Informations, puis utilisez le panneau « Calendrier officiel » ci-dessous.';
    case 'non_publie':
      return `Année créée.${fin} Les vacances de l’académie de ${c.academie} ne sont pas encore publiées : `
        + 'créez les périodes d’activité plus tard avec le panneau « Calendrier officiel ».';
    default:
      return `Année créée.${fin} Le calendrier officiel ne répond pas : créez les périodes d’activité plus tard avec le panneau « Calendrier officiel ».`;
  }
}

/** Après un enregistrement, l'écran est redessiné : ce message s'affiche alors en tête. */
let annonce = null;
const enregistrer = (ctx) => async () => {
  annonce = 'Modifications enregistrées.';
  await ctx.rafraichir();
};

async function afficherFicheUnique(zone, ctx, entite) {
  const { description, droits, lignes } = await api('GET', `/fiches/${entite}?limite=1`);
  if (!lignes[0]) return zone.append(el('p', { class: 'vide' }, 'Fiche introuvable.'));
  zone.append(el('section', { class: 'panneau', 'aria-labelledby': 'titre-fiche-unique' },
    el('h2', { id: 'titre-fiche-unique' }, ECRANS[entite].titre),
    entite === 'socle.organisation' && ctx.droits.has('socle.site') ? await resumeSites(ctx, lignes[0]) : '',
    formulaireFiche(entite, description, droits, lignes[0], {}, enregistrer(ctx))));
}

/**
 * Nombre de sites de l'établissement (fiches non supprimées, dont actifs), toujours affiché.
 * Signale aussi un réglage « Plusieurs sites » qui ne correspond pas au nombre de sites.
 */
async function resumeSites(ctx, organisation) {
  let total;
  let actifs;
  try {
    [{ total }, { total: actifs }] = await Promise.all([
      api('GET', '/fiches/socle.site?limite=1'),
      api('GET', '/fiches/socle.site?filtre=actif&valeur=true&limite=1'),
    ]);
  } catch {
    return '';
  }
  const multisite = [true, 'true'].includes(organisation.multisite);
  const n = (x, un, plusieurs) => `${x} ${x > 1 ? plusieurs : un}`;
  const nombre = total ? n(total, 'site', 'sites') : 'aucun site';
  const ecart = !multisite && total > 1
    ? ' « Plusieurs sites » est pourtant à Non : pensez à le corriger.'
    : multisite && total < 2 ? ' « Plusieurs sites » est à Oui : ajoutez les autres sites.' : '';
  return el('p', { class: 'resume-sites' },
    icone('etablissement'),
    el('span', {},
      multisite ? 'Établissement multisite : ' : 'Sites : ',
      el('strong', {}, nombre),
      total && actifs < total ? ` (dont ${n(actifs, 'actif', 'actifs')})` : '',
      `.${ecart} `),
    el('a', { href: `#${ctx.section}/socle.site` }, total ? 'Voir les sites' : 'Ajouter un site'));
}

async function afficherFiche(zone, ctx, entite, id) {
  const ecran = ECRANS[entite];
  const retour = el('a', { href: ecran.sansListe ? `#${ctx.section}` : `#${ctx.section}/${entite}`, class: 'retour' }, icone('retour'), `Retour : ${ecran.titre}`);
  const { description, droits, lignes } = await api('GET', `/fiches/${entite}?filtre=id&valeur=${encodeURIComponent(id)}&limite=1`);
  const ligne = lignes[0];
  if (!ligne) return zone.append(retour, el('p', { class: 'message erreur' }, 'Fiche introuvable (supprimée, ou dans un autre établissement).'));

  zone.append(
    retour,
    el('div', { class: 'titre-fiche' },
      el('h2', {}, ligne.__libelle ?? ecran.fiche),
      el('div', { class: 'actions' },
        (ecran.calculees ?? []).map((c) => c.rendu(ligne)),
        actionsRapides(entite, description, droits, ligne, ctx),
        droits.supprimer
          ? el('button', { type: 'button', class: 'danger', onclick: async () => {
              if (await supprimerFiche(entite, description, ligne)) location.hash = `#${ctx.section}/${entite}`;
            } }, 'Supprimer', pour(ligne))
          : '')),
    // Le dossier ne bloque pas la fiche : si sa lecture échoue, on peut encore modifier.
    aUnDossier(entite) ? await dossier(entite, id).catch((erreur) => el('p', { class: 'message erreur' }, erreur.message)) : '',
    el('section', { class: 'panneau', 'aria-label': `Informations : ${ligne.__libelle ?? ecran.fiche}` }, aUnDossier(entite) ? el('h3', {}, `Modifier la fiche ${ecran.fiche}`) : '', formulaireFiche(entite, description, droits, ligne, {}, enregistrer(ctx))),
  );

  // Inscription de l'année en cours : la reconduire pour l'année suivante.
  if (entite === 'pedagogie.inscription') {
    const panneau = await panneauReinscription(id, { modifier: droits.inserer }, async (texte) => {
      annonce = texte;
      await ctx.rafraichir();
    }).catch((erreur) => el('p', { class: 'message erreur' }, erreur.message));
    if (panneau) zone.append(panneau);
  }

  // Fiche élève : ses cours, ajoutés et retirés sur place.
  if (entite === 'personnes.eleve') {
    zone.append(await panneauCoursEleve(id, { modifier: Boolean(ctx.droits.get('pedagogie.inscription_cours')?.inserer) }, async (texte) => {
      annonce = texte;
      await ctx.rafraichir();
    }).catch((erreur) => el('p', { class: 'message erreur' }, erreur.message)));
  }

  // Accès de l'élève à son espace, de l'enseignant à l'appel (affichés seulement pour qui gère les comptes).
  const panneauAcces = { 'personnes.eleve': panneauAccesEleve, 'personnes.enseignant': panneauAccesEnseignant }[entite];
  if (panneauAcces && ligne.personne_id) {
    const acces = await panneauAcces(ligne.personne_id, async (texte) => {
      annonce = texte;
      await ctx.rafraichir();
    }).catch(() => null);
    if (acces) zone.append(acces);
  }

  // Vacances et jours fériés officiels : pour qui peut créer périodes et jours fermés.
  if (entite === 'socle.annee_scolaire' && ctx.droits.get('socle.periode_activite')?.inserer && ctx.droits.get('socle.jour_ferme')?.inserer) {
    zone.append(panneauCalendrier(ligne, async (texte) => {
      annonce = texte;
      await ctx.rafraichir();
    }));
  }

  const enfants = (ecran.enfants ?? []).filter((e) => ctx.droits.has(e.entite));
  const panneaux = enfants.map((enfant) => {
    const chargement = el('p', { class: 'chargement' }, 'Chargement…');
    const panneau = ecran.replie
      ? repli(`${id}|${enfant.entite}`, enfant.titre, '…', { class: 'panneau repli' }, chargement)
      : el('section', { class: 'panneau', 'aria-label': enfant.titre }, el('h3', {}, enfant.titre), chargement);
    zone.append(panneau);
    return { enfant, panneau };
  });
  await Promise.all(panneaux.map(({ enfant, panneau }) => remplirSousListe(panneau, ctx, enfant, id)));
}

/** Formulaires d'ajout particuliers d'une sous-liste (`ajout` dans ecrans.js). */
const AJOUTS = { 'materiel-salle': ajoutMaterielSalle };

/** Lignes montrées au départ dans un menu déroulant. */
const LIGNES_REPLI = 10;

/** Toutes les fiches liées : l'API en renvoie 200 au plus à la fois. */
async function fichesLiees(enfant, idParent) {
  const page = (decalage) => api('GET', `/fiches/${enfant.entite}?filtre=${enfant.par}&valeur=${encodeURIComponent(idParent)}&limite=200&decalage=${decalage}`);
  const reponse = await page(0);
  while (reponse.lignes.length < reponse.total) {
    const { lignes } = await page(reponse.lignes.length);
    if (!lignes.length) break;
    reponse.lignes.push(...lignes);
  }
  return reponse;
}

/** Sous-liste d'une fiche : fiches liées, ouverture, suppression et ajout avec le lien déjà rempli. */
async function remplirSousListe(panneau, ctx, enfant, idParent) {
  const titre = panneau.firstChild;
  const replie = panneau.matches('details');
  let reponse;
  try {
    reponse = await fichesLiees(enfant, idParent);
  } catch (erreur) {
    if (replie) titre.lastChild.textContent = 'non chargé';
    return panneau.replaceChildren(titre, el('p', { class: 'message erreur' }, erreur.message));
  }
  const { description, droits } = reponse;
  const lignes = enfant.prochaines ? prochainesDabord(reponse.lignes, (l) => dateDepuisPg(l[enfant.prochaines])) : reponse.lignes;
  if (replie) titre.lastChild.textContent = lignes.length || 'aucun';
  const ecran = ECRANS[enfant.entite];
  const formulaire = el('div');
  const ajout = droits.inserer && !(enfant.unique && lignes.length)
    ? el('button', { type: 'button', class: 'secondaire', onclick: () => {
        ajout.hidden = true;
        const form = enfant.ajout
          ? AJOUTS[enfant.ajout](idParent, async (texte) => {
              annonce = texte;
              await ctx.rafraichir();
            })
          : formulaireFiche(enfant.entite, description, droits, null, { [enfant.par]: idParent }, () => ctx.rafraichir(), enfant.cacher ?? []);
        ajouterAnnuler(form, () => { formulaire.replaceChildren(); ajout.hidden = false; ajout.focus(); });
        formulaire.replaceChildren(form);
        form.querySelector('input:not([type=hidden]), select, textarea')?.focus();
      } }, icone('plus'), enfant.unique ? `Créer la fiche ${ecran.fiche}` : `Ajouter : ${ecran.fiche}`)
    : '';

  panneau.replaceChildren(
    titre,
    tableau(lignes, [
      ...colonnesListe(enfant.entite, description, [enfant.par, ...(enfant.cacher ?? []), ...(enfant.discrets ?? []), ...(ecran.discrets ?? [])]),
      {
        titre: '',
        rendu: (l) => el('div', { class: 'actions' },
          actionsRapides(enfant.entite, description, droits, l, ctx),
          ouvrable(description) ? el('a', { class: 'bouton secondaire', href: `#${ctx.section}/${enfant.entite}/${l.id}` }, 'Ouvrir', pour(l)) : '',
          (enfant.detacher ? droits.modifier : droits.supprimer)
            ? el('button', { type: 'button', class: 'danger', 'data-info': enfant.detacher ?? `Supprime cette fiche (${ecran.fiche}), après confirmation.`, onclick: async () => {
                if (await (enfant.detacher ? detacherFiche(enfant, description, l) : supprimerFiche(enfant.entite, description, l))) ctx.rafraichir();
              } }, 'Retirer', pour(l))
            : ''),
      },
    ], 'Aucune pour l’instant.', enfant.titre, { memoire: `${enfant.entite}|${enfant.par}`, visibles: replie ? LIGNES_REPLI : undefined }),
    ajout,
    formulaire,
  );
}
