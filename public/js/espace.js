// Espace élève : ce que l'API renvoie pour le compte connecté (GET /api/espace), et rien d'autre.
// Cours suivis, prochaines séances, absences, prêts de matériel et emprunts à la médiathèque.

import { api, el, tableau } from './commun.js';

const JOURS = ['', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const ETATS_SEANCE = { prevue: 'Prévue', realisee: 'Réalisée', annulee: 'Annulée', reportee: 'Reportée' };

/** Date du jour au format AAAA-MM-JJ, dans le fuseau de l'établissement. */
const aujourdhui = (fuseau) => new Intl.DateTimeFormat('en-CA', { timeZone: fuseau }).format(new Date());
const dateCourte = (iso) =>
  iso ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`)) : '—';

export async function afficherEspace(zone) {
  const e = await api('GET', '/espace');
  const fuseau = e.eleve.fuseau || 'Europe/Paris';
  const jourSeance = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: fuseau });
  const heure = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: fuseau });
  const jourTri = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: fuseau }).format(new Date(d));
  const auj = aujourdhui(fuseau);

  /** « mercredi 14:00–15:00 », et pour un cours individuel l'heure de passage de l'élève. */
  const horaire = (c) => {
    const creneau = c.debut ? `${c.debut}–${c.fin}` : '';
    const passage = c.passage ? `passage à ${c.passage}${c.duree ? ` (${c.duree} min)` : ''}` : '';
    return [JOURS[c.jour] ?? '', passage || creneau].filter(Boolean).join(' · ') || '—';
  };
  const etatRetour = (x) => {
    if (x.retour) return el('span', { class: 'badge neutre' }, `Rendu le ${dateCourte(x.retour)}`);
    if (x.fin_prevue < auj) return el('span', { class: 'badge inactif' }, 'En retard');
    if (x.debut > auj) return el('span', { class: 'badge neutre' }, 'À venir');
    return el('span', { class: 'badge' }, 'En cours');
  };

  const nom = [e.eleve.prenom, e.eleve.nom].filter(Boolean).join(' ');
  zone.append(
    el('section', { class: 'panneau', 'aria-labelledby': 'titre-profil' },
      el('h2', { id: 'titre-profil' }, nom),
      el('dl', { class: 'fiche' },
        el('dt', {}, 'Établissement'), el('dd', {}, e.eleve.etablissement, e.eleve.site ? ` — ${e.eleve.site}` : ''),
        el('dt', {}, 'Année scolaire'), el('dd', {}, e.annee
          ? `${e.annee.libelle} (du ${dateCourte(e.annee.debut)} au ${dateCourte(e.annee.fin)})`
          : 'Aucune inscription pour le moment'),
      ),
      el('p', { class: 'aide' }, 'Une information est fausse ? Signalez-la au secrétariat de l’établissement.')),

    el('section', { class: 'panneau', 'aria-labelledby': 'titre-cours' },
      el('h2', { id: 'titre-cours' }, 'Mes cours'),
      tableau(e.cours, [
        { cle: 'cours', titre: 'Cours', tri: 'cours' },
        { titre: 'Jour et horaire', rendu: horaire, tri: 'horaire', valeurTri: (c) => `${c.jour ?? 9}${c.passage ?? c.debut ?? ''}` },
        { cle: 'enseignant', titre: 'Enseignant', tri: 'enseignant' },
        { titre: 'Salle', rendu: (c) => [c.salle, c.site].filter(Boolean).join(' — ') || '—', tri: 'salle', valeurTri: (c) => c.salle ?? '' },
      ], 'Aucun cours pour le moment.', 'Mes cours')),

    el('section', { class: 'panneau', 'aria-labelledby': 'titre-seances' },
      el('h2', { id: 'titre-seances' }, 'Mes prochaines séances (4 semaines)'),
      tableau(e.seances, [
        { titre: 'Date', rendu: (s) => jourSeance.format(new Date(s.debut)), tri: 'date', valeurTri: (s) => s.debut },
        { titre: 'Horaire', rendu: (s) => (s.passage ? `passage à ${s.passage}` : `${heure.format(new Date(s.debut))}–${heure.format(new Date(s.fin))}`) },
        { cle: 'cours', titre: 'Cours', tri: 'cours' },
        { cle: 'salle', titre: 'Salle', tri: 'salle' },
        { cle: 'enseignant', titre: 'Enseignant', tri: 'enseignant' },
        {
          titre: 'État',
          rendu: (s) => el('span', { class: s.statut === 'annulee' ? 'badge inactif' : 'badge' },
            ETATS_SEANCE[s.statut] ?? s.statut, s.statut === 'annulee' && s.motif ? ` : ${s.motif}` : ''),
          tri: 'statut', valeurTri: (s) => s.statut,
        },
      ], 'Aucune séance prévue dans les 4 prochaines semaines.', 'Mes prochaines séances', { memoire: 'espace|seances' })),

    el('section', { class: 'panneau', 'aria-labelledby': 'titre-absences' },
      el('h2', { id: 'titre-absences' }, 'Mes absences et retards'),
      tableau(e.absences, [
        { titre: 'Date', rendu: (a) => dateCourte(jourTri(a.debut)), tri: 'date', valeurTri: (a) => a.debut },
        { cle: 'cours', titre: 'Cours', tri: 'cours' },
        { titre: 'Type', rendu: (a) => (a.retard ? `Retard de ${a.retard} min` : 'Absence') },
        { titre: 'Justifiée', rendu: (a) => el('span', { class: a.justifiee ? 'badge' : 'badge inactif' }, a.justifiee ? 'Oui' : 'Non'), tri: 'justifiee', valeurTri: (a) => (a.justifiee ? 1 : 0) },
        { cle: 'motif', titre: 'Motif' },
      ], 'Aucune absence cette année.', 'Mes absences et retards', { memoire: 'espace|absences' })),

    el('section', { class: 'panneau', 'aria-labelledby': 'titre-prets' },
      el('h2', { id: 'titre-prets' }, 'Matériel prêté'),
      tableau(e.prets, [
        { cle: 'objet', titre: 'Matériel', tri: 'objet' },
        { titre: 'Depuis le', rendu: (p) => dateCourte(p.debut), tri: 'debut', valeurTri: (p) => p.debut },
        { titre: 'Retour prévu', rendu: (p) => dateCourte(p.fin_prevue), tri: 'fin_prevue', valeurTri: (p) => p.fin_prevue },
        { titre: 'Situation', rendu: etatRetour },
      ], 'Aucun matériel prêté.', 'Matériel prêté', { memoire: 'espace|prets' })),

    el('section', { class: 'panneau', 'aria-labelledby': 'titre-emprunts' },
      el('h2', { id: 'titre-emprunts' }, 'Emprunts à la médiathèque'),
      tableau(e.emprunts, [
        { cle: 'titre', titre: 'Document', tri: 'titre' },
        { titre: 'Emprunté le', rendu: (x) => dateCourte(x.debut), tri: 'debut', valeurTri: (x) => x.debut },
        { titre: 'Retour prévu', rendu: (x) => dateCourte(x.fin_prevue), tri: 'fin_prevue', valeurTri: (x) => x.fin_prevue },
        { titre: 'Situation', rendu: etatRetour },
      ], 'Aucun emprunt en cours.', 'Emprunts à la médiathèque', { memoire: 'espace|emprunts' })),
  );
}
