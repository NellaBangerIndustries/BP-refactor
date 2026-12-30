import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { ContexteOrganisation, Tx } from '../db/organisation-db.service.js';
import { OrganisationDb } from '../db/organisation-db.service.js';

/** Fenêtre des prochaines séances affichées. */
const JOURS_A_VENIR = 28;
/** Prêts et emprunts rendus encore affichés pendant ce nombre de jours. */
const JOURS_HISTORIQUE = 90;

/** Nom d'une personne tel qu'un élève le lit : « Mme Durand », « M. Martin », sinon « Prénom Nom ». */
const nomAffiche = (alias: string) =>
  sql.raw(`case ${alias}.civilite when 'Mme' then 'Mme ' || ${alias}.nom when 'M' then 'M. ' || ${alias}.nom
           when 'Mx' then 'Mx ' || ${alias}.nom else trim(coalesce(${alias}.prenom, '') || ' ' || ${alias}.nom) end`);

/**
 * Espace élève : uniquement les informations de la personne liée au compte connecté.
 * Chaque requête part de cette personne (socle.utilisateur.personne_id) : un élève ne
 * peut jamais lire les cours, séances, absences ou prêts d'un autre. La RLS limite en
 * plus à son établissement.
 */
@Injectable()
export class EspaceService {
  constructor(private readonly orgDb: OrganisationDb) {}

  /** null si la personne n'est pas (ou plus) élève de l'établissement. */
  async lire(ctx: ContexteOrganisation, personneId: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const eleve = await this.eleve(tx, personneId);
      if (!eleve) return null;
      const inscription = await this.inscription(tx, eleve.id);
      const ins = inscription?.id ?? null;
      // Une seule connexion (la transaction) : requêtes l'une après l'autre.
      const cours = ins ? await this.cours(tx, ins) : [];
      const seances = ins ? await this.seances(tx, ins) : [];
      const absences = ins ? await this.absences(tx, ins) : [];
      const prets = await this.prets(tx, personneId);
      const emprunts = await this.emprunts(tx, personneId);
      const { id: _id, ...profil } = eleve;
      return { eleve: profil, annee: inscription?.annee ?? null, cours, seances, absences, prets, emprunts };
    });
  }

  /** `numero` n'est pas affiché dans l'espace élève, mais doit figurer dans la copie de ses données (RGPD). */
  private async eleve(tx: Tx, personneId: string) {
    const { rows } = await tx.execute<{
      id: string; numero: string; statut: string; nom: string; prenom: string | null;
      date_naissance: string | null; email: string | null; site: string | null; etablissement: string; fuseau: string;
    }>(sql`
      select e.id, e.numero_eleve as numero, e.statut, p.nom, p.prenom, p.date_naissance::text as date_naissance,
             p.email, s.nom as site, o.nom as etablissement, o.fuseau_horaire as fuseau
        from personnes.eleve e
        join personnes.personne p on p.id = e.personne_id
        join socle.organisation o on o.id = e.organisation_id
        left join socle.site s on s.id = e.site_id
       where e.personne_id = ${personneId} and e.deleted_at is null and p.deleted_at is null`);
    return rows[0] ?? null;
  }

  /** Inscription de l'année en cours, sinon la plus récente. */
  private async inscription(tx: Tx, eleveId: string) {
    const { rows } = await tx.execute<{ id: string; libelle: string; debut: string; fin: string; statut: string }>(sql`
      select i.id, a.libelle, a.date_debut::text as debut, a.date_fin::text as fin, i.statut
        from pedagogie.inscription i
        join socle.annee_scolaire a on a.id = i.annee_scolaire_id
       where i.eleve_id = ${eleveId}
       order by (a.etat = 'en_cours') desc, a.date_debut desc
       limit 1`);
    const r = rows[0];
    return r ? { id: r.id, annee: { libelle: r.libelle, debut: r.debut, fin: r.fin, statut: r.statut } } : null;
  }

  private async cours(tx: Tx, inscriptionId: string) {
    const { rows } = await tx.execute(sql`
      select coalesce(c.libelle, cl.libelle) as cours, cl.libelle as discipline, ${nomAffiche('pe')} as enseignant,
             c.jour_semaine as jour, to_char(c.heure_debut, 'HH24:MI') as debut, to_char(c.heure_fin, 'HH24:MI') as fin,
             to_char(ic.heure_passage, 'HH24:MI') as passage, ic.duree_minutes as duree,
             sa.nom as salle, si.nom as site, ic.date_entree::text as entree, ic.date_sortie::text as sortie
        from pedagogie.inscription_cours ic
        join pedagogie.cours c on c.id = ic.cours_id and c.deleted_at is null
        join pedagogie.classe cl on cl.id = c.classe_id
        left join personnes.enseignant en on en.id = c.enseignant_id
        left join personnes.personne pe on pe.id = en.personne_id
        left join ressources.salle sa on sa.id = c.salle_id
        left join socle.site si on si.id = c.site_id
       where ic.inscription_id = ${inscriptionId}
         and (ic.date_sortie is null or ic.date_sortie >= current_date)
       order by c.jour_semaine nulls last, coalesce(ic.heure_passage, c.heure_debut), 1`);
    return rows;
  }

  /** Séances des cours suivis, pendant la période où l'élève y est inscrit, des prochaines semaines. */
  private async seances(tx: Tx, inscriptionId: string) {
    const { rows } = await tx.execute(sql`
      select s.debut, s.fin, s.statut, s.motif_annulation as motif, s.type,
             coalesce(s.libelle, c.libelle, cl.libelle) as cours, to_char(ic.heure_passage, 'HH24:MI') as passage,
             ic.duree_minutes as duree, sa.nom as salle, ${nomAffiche('pe')} as enseignant
        from pedagogie.inscription_cours ic
        join pedagogie.cours c on c.id = ic.cours_id and c.deleted_at is null
        join pedagogie.classe cl on cl.id = c.classe_id
        join pedagogie.seance s on s.cours_id = c.id
        left join ressources.salle sa on sa.id = coalesce(s.salle_id, c.salle_id)
        left join personnes.enseignant en on en.id = coalesce(s.enseignant_id, c.enseignant_id)
        left join personnes.personne pe on pe.id = en.personne_id
       where ic.inscription_id = ${inscriptionId}
         and s.fin >= now() and s.debut < now() + make_interval(days => ${JOURS_A_VENIR}::int)
         and s.debut::date >= ic.date_entree
         and (ic.date_sortie is null or s.debut::date <= ic.date_sortie)
       order by s.debut
       limit 100`);
    return rows;
  }

  private async absences(tx: Tx, inscriptionId: string) {
    const { rows } = await tx.execute(sql`
      select s.debut, coalesce(c.libelle, cl.libelle) as cours, a.justifiee, a.retard_minutes as retard, m.libelle as motif
        from suivi.absence a
        join pedagogie.inscription_cours ic on ic.id = a.inscription_cours_id
        join pedagogie.seance s on s.id = a.seance_id
        join pedagogie.cours c on c.id = ic.cours_id
        join pedagogie.classe cl on cl.id = c.classe_id
        left join socle.liste_valeur m on m.id = a.motif_id
       where ic.inscription_id = ${inscriptionId}
         -- Le lendemain de l'appel, pour laisser corriger une erreur, ou dès que le secrétariat a validé.
         and (a.validee_le is not null or a.justifiee or a.created_at::date < current_date)
       order by s.debut desc
       limit 200`);
    return rows;
  }

  /** Matériel ou salle prêtés à l'élève : en cours, ou rendus récemment. */
  private async prets(tx: Tx, personneId: string) {
    const { rows } = await tx.execute(sql`
      select coalesce(m.libelle, sa.nom) as objet, p.type, p.date_debut::text as debut,
             p.date_fin_prevue::text as fin_prevue, p.date_retour::text as retour
        from ressources.pret p
        left join ressources.materiel m on m.id = p.materiel_id
        left join ressources.salle sa on sa.id = p.salle_id
       where p.emprunteur_id = ${personneId}
         and (p.date_retour is null or p.date_retour >= current_date - ${JOURS_HISTORIQUE}::int)
       order by (p.date_retour is null) desc, p.date_fin_prevue`);
    return rows;
  }

  /** Documents de la médiathèque : en cours, ou rendus récemment. */
  private async emprunts(tx: Tx, personneId: string) {
    const { rows } = await tx.execute(sql`
      select n.titre, n.type, em.date_emprunt::text as debut, em.date_retour_prevue::text as fin_prevue,
             em.date_retour::text as retour
        from ressources.emprunt_media em
        join ressources.exemplaire ex on ex.id = em.exemplaire_id
        join ressources.notice_media n on n.id = ex.notice_media_id
       where em.emprunteur_id = ${personneId}
         and (em.date_retour is null or em.date_retour >= current_date - ${JOURS_HISTORIQUE}::int)
       order by (em.date_retour is null) desc, em.date_retour_prevue`);
    return rows;
  }
}
