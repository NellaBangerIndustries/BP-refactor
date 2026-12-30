// Dossier en tête des fiches de personnes : coordonnées, famille, niveau, assiduité, argent, planning.
// Lecture seule ; les modifications se font dans les fiches vers lesquelles il renvoie.

import { api, el, tableau } from '../commun.js';
import { avertir } from '../dialogues.js';
import { detailTarif } from '../ecrans/tarifs.js';
import { etat } from '../etat.js';
import { JOURS, libelleValeur } from '../fiches/valeurs.js';
import { icone } from '../icones.js';
import { conflits, dureeHebdo } from '../planning/calculs.js';
import { departementsDe, planche } from '../planning/planche.js';

const CHEMINS = { 'personnes.eleve': 'eleves', 'personnes.enseignant': 'enseignants', 'personnes.personnel': 'personnel', 'personnes.foyer': 'foyers' };
export const aUnDossier = (entite) => entite in CHEMINS;

const AUTORISATIONS = { droit_image: 'Droit à l’image', sortie_seul: 'Sortie seul', transport: 'Transport', soins_urgence: 'Soins d’urgence', autre: 'Autre' };
const ROLES = { responsable_1: 'Responsable 1', responsable_2: 'Responsable 2', enfant: 'Enfant', autre: 'Autre' };
const DECISIONS = { admis: 'admis', admis_mention: 'admis avec mention', maintenu: 'maintenu', reoriente: 'réorienté', non_evalue: 'non évalué' };

const euros = (centimes) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(centimes / 100);
const dateFr = (d) => (d ? d.split('-').reverse().join('/') : '');
const s = (n) => (n > 1 ? 's' : '');
const badge = (texte, genre = '') => el('span', { class: `badge ${genre}` }, texte);

function age(naissance) {
  const [a, m, j] = naissance.split('-').map(Number);
  const d = new Date();
  return d.getFullYear() - a - (d.getMonth() + 1 < m || (d.getMonth() + 1 === m && d.getDate() < j) ? 1 : 0);
}

/** Lignes « intitulé : valeur » ; une valeur vide n'est pas montrée. */
const lignes = (paires) => {
  const pleines = paires.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false);
  return pleines.length ? el('dl', { class: 'dossier-lignes' }, pleines.flatMap(([t, v]) => [el('dt', {}, t), el('dd', {}, v)])) : '';
};
const carte = (titre, ...contenu) => el('section', { class: 'panneau dossier-carte', 'aria-label': titre }, el('h3', {}, titre), ...contenu);
const adresse = (x) => {
  const parties = [x.adresse1, x.adresse2, [x.code_postal, x.ville].filter(Boolean).join(' ')].filter(Boolean);
  return parties.length ? el('address', {}, parties.flatMap((p, i) => (i ? [el('br'), p] : [p]))) : null;
};
const telephone = (n) => n && el('a', { href: `tel:${n.replace(/[^+\d]/g, '')}` }, n);
const courriel = (m) => m && el('a', { href: `mailto:${m}` }, m);
const joindre = (p) => [telephone(p.mobile), telephone(p.fixe), courriel(p.email)].filter(Boolean).map((x) => el('span', {}, x));

function coordonnees(p, foyers = []) {
  const sienne = adresse(p);
  const foyer = sienne ? null : foyers.find((f) => adresse(f));
  return carte('Coordonnées',
    lignes([
      ['Naissance', p.naissance && `${dateFr(p.naissance)} (${age(p.naissance)} ans)`],
      ['Adresse', sienne ?? (foyer ? el('span', {}, adresse(foyer), el('small', { class: 'aide' }, `Adresse du foyer ${foyer.libelle}`)) : badge('À renseigner', 'inactif'))],
      ['Mobile', telephone(p.mobile)], ['Fixe', telephone(p.fixe)], ['E-mail', courriel(p.email)],
    ]),
    el('p', {}, el('a', { href: `#personnes/personnes.personne/${p.personne_id}` }, 'Modifier les coordonnées')));
}

function famille(foyers) {
  if (!foyers.length) return carte('Famille', el('p', { class: 'vide' }, 'Aucun foyer : personne à contacter ni à facturer.'));
  return carte('Famille', foyers.map((f) => el('div', { class: 'dossier-foyer' },
    el('a', { href: `#personnes/personnes.foyer/${f.id}` }, f.libelle),
    foyers.length > 1 ? adresse(f) ?? '' : '',
    membres(f.membres))));
}

const membres = (liste) => el('ul', { class: 'dossier-membres' }, liste.map((m) => el('li', {},
  el('strong', {}, m.eleve_id ? el('a', { href: `#personnes/personnes.eleve/${m.eleve_id}` }, m.nom) : m.nom), ' ',
  el('span', { class: 'aide' }, [m.lien ?? ROLES[m.role], m.payeur && 'payeur', m.courrier && 'reçoit les courriers'].filter(Boolean).join(', ')),
  m.role === 'enfant' ? '' : el('div', { class: 'dossier-joindre' }, joindre(m)))));

function scolarite(d) {
  const { eleve: e, inscription: i } = d;
  const niveaux = new Map(d.cours.map((c) => [c.discipline, c.niveau]));
  const passees = [...Map.groupBy(d.parcours.filter((p) => p.annee_id !== d.annee && p.discipline), (p) => p.annee)];
  return carte('Scolarité',
    lignes([
      ['Inscription', i ? el('a', { href: `#inscriptions/pedagogie.inscription/${i.id}` }, `${libelleValeur('statut', i.statut)}, le ${dateFr(i.date)}`) : badge('Non inscrit cette année', 'inactif')],
      ['Cursus', i?.cursus],
      ...[...niveaux].map(([discipline, niveau]) => [discipline, niveau ?? el('span', { class: 'aide' }, 'niveau non renseigné')]),
      ['Département', e.departement], ['Dominante', e.dominante], ['Site', e.site],
      ['École', [e.etablissement_scolaire, e.niveau_scolaire].filter(Boolean).join(', ')],
      ['Horaires', e.horaires_amenages && 'aménagés (CHAM, CHAD…)'],
      ['Élève depuis', dateFr(e.premiere_inscription)], ['Numéro', e.numero],
    ]),
    passees.length ? el('details', {}, el('summary', {}, 'Années précédentes'), lignes(passees.map(([annee, l]) => [annee,
      l.map((p) => [p.discipline, p.niveau, DECISIONS[p.decision]].filter(Boolean).join(', ')).join(' ; ')]))) : '');
}

function dossierAdministratif(d) {
  const etatPiece = (p) => (p.expiree ? 'expirée' : p.statut === 'refusee' ? 'refusée' : 'manquante');
  return carte('Pièces et autorisations',
    d.pieces.length
      ? el('ul', { class: 'dossier-liste' }, d.pieces.map((p) => el('li', {}, badge(etatPiece(p), 'inactif'), ` ${p.libelle}`, p.cible === 'foyer' ? el('span', { class: 'aide' }, ' (foyer)') : '')))
      : el('p', {}, 'Aucune pièce obligatoire ne manque.'),
    d.autorisations.length
      ? lignes(d.autorisations.map((a) => [AUTORISATIONS[a.type] ?? a.type, a.accordee ? 'oui' : badge('non', 'inactif')]))
      : el('p', { class: 'aide' }, 'Aucune autorisation enregistrée cette année.'));
}

function assiduite(a) {
  if (!a) return carte('Assiduité', el('p', { class: 'vide' }, 'Pas d’inscription cette année.'));
  const VISIBLES = 5;
  const ligne = (x) => el('li', {}, `${dateFr(x.date)}, ${x.cours} : `, x.retard ? `retard de ${x.retard} min` : 'absence', ' ',
    x.justifiee ? el('span', { class: 'aide' }, x.motif ? `justifiée (${x.motif})` : x.retard ? 'justifié' : 'justifiée') : badge(x.retard ? 'non justifié' : 'non justifiée', 'inactif'));
  return carte('Assiduité',
    el('p', {}, el('strong', {}, `${a.absences} absence${s(a.absences)}`), ` sur ${a.seances} séance${s(a.seances)} tenue${s(a.seances)}`,
      a.injustifiees ? [', ', badge(`${a.injustifiees} non justifiée${s(a.injustifiees)}`, 'inactif')] : '', `, ${a.retards} retard${s(a.retards)}.`),
    a.liste.length ? el('ul', { class: 'dossier-liste' }, a.liste.slice(0, VISIBLES).map(ligne)) : '',
    a.liste.length > VISIBLES ? el('details', {}, el('summary', {}, `Voir la suite (${a.liste.length - VISIBLES})`), el('ul', { class: 'dossier-liste' }, a.liste.slice(VISIBLES).map(ligne))) : '');
}

function tarif(d) {
  const factures = d.tarifs.filter((t) => t.facture !== null);
  return carte('Tarif de l’élève',
    d.tarifs.length
      ? [lignes(d.tarifs.map((t) => [t.libelle, el('span', {}, t.facture === null ? el('span', { class: 'aide' }, 'pas encore facturé') : euros(t.facture), t.force ? el('small', { class: 'aide' }, ` montant forcé : ${t.motif}`) : '')])),
        factures.length ? el('p', { class: 'dossier-total' }, 'Total facturé ', el('strong', {}, euros(factures.reduce((n, t) => n + t.facture, 0)))) : '']
      : d.selonGrille ? [el('p', { class: 'aide' }, `D’après la grille, tarif ${d.selonGrille.tranche}. Pas encore facturé.`), detailTarif(d.selonGrille)]
        : el('p', { class: 'vide' }, 'Aucun tarif attribué cette année.'),
    d.inscription ? el('p', {}, el('a', { href: `#tarifs/eleve/${d.inscription.id}` }, 'Calcul du tarif')) : '');
}

function compte(c) {
  if (!c) return carte('Compte du foyer', el('p', { class: 'vide' }, 'Aucun foyer payeur.'));
  const etatFacture = (f) => {
    if (f.statut === 'brouillon') return badge('Brouillon', 'neutre');
    if (f.type === 'avoir') return badge('Avoir', 'neutre');
    if (f.retard) return badge(`En retard : ${euros(f.retard)}`, 'inactif');
    return f.reste ? `Reste ${euros(f.reste)}` : badge('Soldée');
  };
  return carte('Compte du foyer',
    el('p', { class: 'aide' }, `${c.libelle}, toutes années et tous membres confondus.`),
    el('p', { class: 'dossier-solde' }, el('strong', {}, euros(c.reste)), ' à payer ', c.retard ? badge(`dont ${euros(c.retard)} en retard`, 'inactif') : ''),
    lignes([
      ['Facturé', euros(c.facture)], ['Avoirs', c.avoirs > 0 && euros(c.avoirs)], ['Réglé', euros(c.regle)],
      ['Trop-perçu', c.tropPercu > 0 && badge(`${euros(c.tropPercu)} à rembourser ou à reporter`, 'neutre')],
      ['Avance', c.avance > 0 && `${euros(c.avance)} reçus, à affecter à une facture`],
      ['Prochaine échéance', c.prochaine && `${euros(c.prochaine.montant)} le ${dateFr(c.prochaine.date)}`],
      ['Quotient familial', c.quotient !== null && `${c.quotient.toLocaleString('fr-FR')}${c.tranche ? ` (${c.tranche})` : ''}`],
      ['Zone tarifaire', c.zone], ['Prélèvement', c.prelevement && 'mandat actif'],
    ]),
    c.factures.length ? el('details', {}, el('summary', {}, `${c.factures.length} pièce${s(c.factures.length)}`),
      tableau(c.factures, [
        { titre: 'Numéro', rendu: (f) => f.numero ?? '—' }, { titre: 'Date', rendu: (f) => dateFr(f.emission) || '—' },
        { titre: 'Montant', rendu: (f) => euros(f.total) }, { titre: 'État', rendu: etatFacture },
      ], '', 'Factures du foyer')) : '');
}

/** Emploi du temps d'une personne : la semaine type, avec impression de cette seule planche. */
function planningPersonne(nom, d, detail) {
  const occupations = d.cours.filter((c) => c.jour && c.debut).map((c) => ({ ...c, entite: 'pedagogie.cours', type: 'cours', salle_id: 'personne', detail: detail(c) }));
  const sans = d.cours.filter((c) => !c.jour || !c.debut);
  const jours = [1, 2, 3, 4, 5, 6, ...(occupations.some((o) => o.jour === 7) ? [7] : [])];
  const enConflit = conflits(occupations);
  const imprimer = () => {
    document.body.classList.add('impression-planning');
    addEventListener('afterprint', () => document.body.classList.remove('impression-planning'), { once: true });
    print();
  };
  const notes = [
    enConflit.size && el('strong', {}, `${enConflit.size} cours tombent en même temps : ils sont encadrés en rouge.`),
    sans.length && `Sans horaire fixé : ${sans.map((c) => c.libelle).join(', ')}.`,
  ].filter(Boolean).map((n) => el('p', { class: 'aide' }, n));
  if (!occupations.length) return el('section', { class: 'panneau' }, el('h3', {}, 'Planning des cours'), el('p', { class: 'vide' }, 'Aucun cours avec un horaire cette année.'), notes);
  return el('div', { class: 'dossier-planning' },
    planche({
      titre: `Planning de ${nom}`, sousTitre: `${etat.compte.organisation.nom} · Semaine type ${d.annees.find((a) => a.id === d.annee)?.libelle ?? ''}`,
      colonnes: jours.map((j) => ({ titre: JOURS[j - 1], occupations: occupations.filter((o) => o.jour === j) })),
      departements: departementsDe(occupations), enConflit,
      actions: el('button', { type: 'button', class: 'secondaire', 'data-info': 'Imprime seulement ce planning, en A4 paysage.', onclick: imprimer }, icone('imprimer'), 'Imprimer le planning'),
    }), notes);
}

/** Le site n'est écrit que si la personne en fréquente plusieurs. */
const lieu = (cours) => {
  const plusieurs = new Set(cours.map((c) => c.site)).size > 1;
  return (c) => [c.salle ?? 'salle à définir', plusieurs && c.site].filter(Boolean).join(', ');
};

const VUES = {
  'personnes.eleve': (d) => [
    el('div', { class: 'dossier-cartes' },
      coordonnees(d.eleve, d.foyers), famille(d.foyers), scolarite(d), assiduite(d.assiduite), dossierAdministratif(d),
      // Absents de la réponse quand le compte ne peut pas lire la facturation.
      d.tarifs ? [tarif(d), compte(d.foyerPayeur)] : ''),
    planningPersonne(d.eleve.nom, d, lieu(d.cours)),
  ],
  'personnes.enseignant': (d) => {
    const e = d.enseignant;
    const { total, inconnus } = dureeHebdo(d.cours);
    return [
      el('div', { class: 'dossier-cartes' }, coordonnees(e),
        carte('Service', lignes([
          ['Heures de cours', `${Math.floor(total / 60)} h${total % 60 ? ` ${String(total % 60).padStart(2, '0')}` : ''} par semaine${inconnus ? `, sans compter ${inconnus} cours sans horaire` : ''}`],
          ['Cours', d.cours.length], ['Élèves', d.eleves], ['Sites', [...new Set(d.cours.map((c) => c.site))].join(', ')],
          ['Disciplines', e.disciplines], ['Coordonne', e.coordonne],
        ])),
        carte('Situation', lignes([
          ['Type', libelleValeur('type', e.type)], ['Statut', e.statut && libelleValeur('statut', e.statut)],
          ['Depuis', dateFr(e.entree)], ['Départ', dateFr(e.sortie)],
          ['Assurance', e.assurance_expiree ? badge(`expirée le ${dateFr(e.assurance_echeance)}`, 'inactif') : [e.assurance_numero, e.assurance_echeance && `jusqu’au ${dateFr(e.assurance_echeance)}`].filter(Boolean).join(', ')],
        ]))),
      planningPersonne(e.nom, d, (c) => `${c.eleves} élève${s(c.eleves)}, ${lieu(d.cours)(c)}`),
    ];
  },
  'personnes.personnel': ({ personnel: p }) => [el('div', { class: 'dossier-cartes' }, coordonnees(p),
    carte('Poste', lignes([['Fonction', p.fonction], ['Site', p.site], ['Depuis', dateFr(p.entree)], ['Départ', dateFr(p.sortie)]])))],
  'personnes.foyer': (d) => [el('div', { class: 'dossier-cartes' },
    carte('Adresse et contacts', adresse(d.foyer) ?? el('p', {}, badge('Adresse à renseigner', 'inactif')), d.membres.length ? membres(d.membres) : el('p', { class: 'vide' }, 'Aucun membre.')),
    'compte' in d ? compte(d.compte) : '')],
};

/** Dossier d'une fiche ; l'année choisie vaut pour tout le dossier. */
export async function dossier(entite, id) {
  const zone = el('div', { class: 'dossier' });
  const afficher = async (annee) => {
    const d = await api('GET', `/dossiers/${CHEMINS[entite]}/${id}${annee ? `?annee=${annee}` : ''}`);
    const choix = d.annees?.length > 1
      ? el('label', { class: 'dossier-annee' }, 'Année du dossier', el('select', { onchange: (e) => {
          afficher(e.target.value).then(() => zone.querySelector('.dossier-annee select')?.focus(), (erreur) => avertir(erreur.message));
        } }, d.annees.map((a) => el('option', { value: a.id, selected: a.id === d.annee }, a.libelle)))) : '';
    zone.replaceChildren(choix, ...VUES[entite](d));
  };
  await afficher();
  return zone;
}
