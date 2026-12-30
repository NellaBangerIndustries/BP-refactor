import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';

/** Nom affiché d'un cours : son libellé, sinon sa discipline. */
const NOM_COURS = sql`coalesce(c.libelle, cl.libelle)`;
/** Inscription à un cours toujours en vigueur (alias ic). */
const EN_COURS = sql`(ic.date_sortie is null or ic.date_sortie > current_date)`;
/** Une inscription dans cet état ne donne pas droit à des cours. */
const INSCRIPTIONS_CLOSES = ['non_reinscrit', 'demission', 'annule'];

/** Cours d'un élève, gérés depuis sa fiche. L'inscription à l'année est créée au premier cours. */
@Injectable()
export class CoursEleveService {
  constructor(private readonly orgDb: OrganisationDb) {}

  lire(ctx: ContexteOrganisation, eleveId: string, anneeDemandee?: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const eleve = await this.eleve(tx, eleveId);
      const { rows: annees } = await tx.execute<{ id: string; libelle: string; ouverte: boolean }>(sql`
        select a.id, a.libelle, a.etat <> 'cloturee' as ouverte
          from socle.annee_scolaire a
         where a.etat <> 'cloturee'
            or exists (select 1 from pedagogie.inscription i where i.annee_scolaire_id = a.id and i.eleve_id = ${eleveId})
         order by (a.etat = 'en_cours') desc, a.date_debut desc`);
      const annee = anneeDemandee ? annees.find((a) => a.id === anneeDemandee) : annees[0];
      if (anneeDemandee && !annee) throw new NotFoundException('Année scolaire introuvable.');
      if (!annee) return { departement: eleve.departement_id, annees, annee: null, cours: [], disponibles: [] };

      const { rows: cours } = await tx.execute(sql`
        select ic.id, c.id as cours_id, ${NOM_COURS} as nom, d.libelle as departement, c.jour_semaine as jour,
               to_char(c.heure_debut, 'HH24:MI') as debut, to_char(c.heure_fin, 'HH24:MI') as fin,
               to_char(ic.heure_passage, 'HH24:MI') as passage, trim(p.prenom || ' ' || p.nom) as enseignant,
               ic.date_entree::text as entree, ic.date_sortie::text as sortie, ${EN_COURS} as actif
          from pedagogie.inscription_cours ic
          join pedagogie.inscription i on i.id = ic.inscription_id
          join pedagogie.cours c on c.id = ic.cours_id
          join pedagogie.classe cl on cl.id = c.classe_id
          join pedagogie.departement d on d.id = cl.departement_id
          left join personnes.enseignant en on en.id = c.enseignant_id
          left join personnes.personne p on p.id = en.personne_id
         where i.eleve_id = ${eleveId} and i.annee_scolaire_id = ${annee.id} and c.deleted_at is null
         order by ${EN_COURS} desc, c.jour_semaine nulls last, c.heure_debut, nom`);
      const disponibles = annee.ouverte ? await this.proposes(tx, annee.id, eleveId) : [];
      return { departement: eleve.departement_id, annees, annee: annee.id, cours, disponibles };
    });
  }

  /** Cours de l'année auxquels on peut encore inscrire : pas terminés, et pas déjà suivis par l'élève (s'il existe). */
  async proposes(tx: Tx, anneeId: string, eleveId: string | null) {
    const { rows } = await tx.execute(sql`
      select c.id, ${NOM_COURS} as nom, cl.libelle as discipline, d.id as departement_id, d.libelle as departement,
             c.jour_semaine as jour, to_char(c.heure_debut, 'HH24:MI') as debut, to_char(c.heure_fin, 'HH24:MI') as fin,
             c.capacite, n.inscrits, c.capacite is not null and n.inscrits >= c.capacite + c.marge as complet
        from pedagogie.cours c
        join pedagogie.classe cl on cl.id = c.classe_id
        join pedagogie.departement d on d.id = cl.departement_id
        cross join lateral (select count(*)::int as inscrits from pedagogie.inscription_cours ic where ic.cours_id = c.id and ${EN_COURS}) n
       where c.annee_scolaire_id = ${anneeId} and c.deleted_at is null
         and (c.date_fin is null or c.date_fin >= current_date)
         and not exists (select 1 from pedagogie.inscription_cours ic join pedagogie.inscription i on i.id = ic.inscription_id
                          where ic.cours_id = c.id and i.eleve_id = ${eleveId}::uuid and ${EN_COURS})
       order by d.libelle, nom, c.jour_semaine, c.heure_debut`);
    return rows;
  }

  /** Avertissement à confirmer avant d'inscrire un élève de plus, ou null s'il reste de la place. */
  places(ctx: ContexteOrganisation, coursId: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => ({ avertissement: await this.coursComplet(tx, coursId) }));
  }

  /**
   * Ajoute un cours ; renvoie les cours de l'élève aux mêmes heures (signalés, pas refusés).
   * Cours complet : 409 avec le code « cours_complet », sauf si l'utilisateur a confirmé (depasser).
   */
  ajouter(ctx: ContexteOrganisation, eleveId: string, coursId: string, depasser: boolean) {
    return this.orgDb.withOrganisation(ctx, (tx) => this.ajouterDans(tx, ctx, eleveId, coursId, depasser));
  }

  /** Le même ajout, dans une transaction déjà ouverte (inscription complète d'un nouvel élève). */
  async ajouterDans(tx: Tx, ctx: ContexteOrganisation, eleveId: string, coursId: string, depasser: boolean) {
    const eleve = await this.eleve(tx, eleveId);
    // Le cours est verrouillé : deux ajouts simultanés ne prennent pas la même dernière place sans avertissement.
    const { rows: trouves } = await tx.execute<{
      annee_scolaire_id: string; etat: string; entree: string; termine: boolean;
    }>(sql`
      select c.annee_scolaire_id, a.etat,
             greatest(current_date, a.date_debut, c.date_debut)::text as entree,
             coalesce(c.date_fin < current_date, false) as termine
        from pedagogie.cours c join socle.annee_scolaire a on a.id = c.annee_scolaire_id
       where c.id = ${coursId} and c.deleted_at is null
         for no key update of c`);
    const cours = trouves[0];
    if (!cours) throw new NotFoundException('Cours introuvable.');
    if (cours.etat === 'cloturee') throw new ConflictException('Cette année scolaire est clôturée.');
    if (cours.termine) throw new ConflictException('Ce cours est terminé.');

    const inscriptionId = await this.inscription(tx, ctx.organisationId, eleveId, eleve.site_id, cours.annee_scolaire_id);
    const { rows: deja } = await tx.execute<{ id: string; actif: boolean }>(sql`
      select ic.id, ${EN_COURS} as actif from pedagogie.inscription_cours ic
       where ic.inscription_id = ${inscriptionId} and ic.cours_id = ${coursId}`);
    if (deja[0]?.actif) throw new ConflictException('L’élève suit déjà ce cours.');

    const complet = depasser ? null : await this.coursComplet(tx, coursId);
    if (complet) throw new ConflictException({ statusCode: 409, code: 'cours_complet', message: complet, coursId });
    if (deja[0]) {
      // Cours arrêté puis repris : même ligne, l'historique (absences, évaluations) reste attaché.
      await tx.execute(sql`update pedagogie.inscription_cours set date_sortie = null where id = ${deja[0].id}`);
    } else {
      await tx.execute(sql`
        insert into pedagogie.inscription_cours (organisation_id, inscription_id, cours_id, date_entree)
        values (${ctx.organisationId}, ${inscriptionId}, ${coursId}, ${cours.entree}::date)`);
    }
    const { rows: conflits } = await tx.execute<{ nom: string }>(sql`
      select ${NOM_COURS} as nom
        from pedagogie.inscription_cours ic
        join pedagogie.cours c on c.id = ic.cours_id and c.deleted_at is null
        join pedagogie.classe cl on cl.id = c.classe_id
        join pedagogie.cours n on n.id = ${coursId}
       where ic.inscription_id = ${inscriptionId} and c.id <> n.id and ${EN_COURS}
         and c.jour_semaine = n.jour_semaine
         -- Cours individuel : seul le passage de l'élève compte, pas toute la plage du professeur.
         and coalesce(ic.heure_passage, c.heure_debut) < n.heure_fin
         and coalesce(ic.heure_passage + make_interval(mins => coalesce(ic.duree_minutes, 30)), c.heure_fin) > n.heure_debut
       order by 1`);
    return { conflits: conflits.map((c) => c.nom) };
  }

  /**
   * Retire un cours. Ajouté aujourd'hui et sans suivi : la ligne est effacée (erreur de saisie).
   * Sinon le cours est arrêté à la date du jour, pour garder absences et évaluations.
   */
  retirer(ctx: ContexteOrganisation, eleveId: string, id: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows } = await tx.execute<{ efface: boolean }>(sql`
        select ic.created_at::date = current_date
               and not exists (select 1 from suivi.absence s where s.inscription_cours_id = ic.id)
               and not exists (select 1 from suivi.evaluation s where s.inscription_cours_id = ic.id)
               and not exists (select 1 from suivi.resultat_annuel s where s.inscription_cours_id = ic.id)
               and not exists (select 1 from suivi.repertoire s where s.inscription_cours_id = ic.id) as efface
          from pedagogie.inscription_cours ic join pedagogie.inscription i on i.id = ic.inscription_id
         where ic.id = ${id} and i.eleve_id = ${eleveId} and ${EN_COURS}`);
      if (!rows[0]) throw new NotFoundException('Ce cours n’est plus suivi par l’élève.');
      await tx.execute(
        rows[0].efface
          ? sql`delete from pedagogie.inscription_cours where id = ${id}`
          : sql`update pedagogie.inscription_cours set date_sortie = greatest(date_entree, current_date) where id = ${id}`,
      );
      return { efface: rows[0].efface };
    });
  }

  /** Complet = capacité et marge atteintes ; sans capacité, il n'y a pas de limite. */
  private async coursComplet(tx: Tx, coursId: string) {
    const { rows } = await tx.execute<{ places: number | null; inscrits: number }>(sql`
      select c.capacite + c.marge as places,
             (select count(*)::int from pedagogie.inscription_cours ic where ic.cours_id = c.id and ${EN_COURS}) as inscrits
        from pedagogie.cours c where c.id = ${coursId} and c.deleted_at is null`);
    if (!rows[0]) throw new NotFoundException('Cours introuvable.');
    const { places, inscrits } = rows[0];
    if (places === null || inscrits < places) return null;
    return `Ce cours est complet : ${inscrits} inscrit${inscrits > 1 ? 's' : ''} pour ${places} place${places > 1 ? 's' : ''}, marge comprise.`;
  }

  private async eleve(tx: Tx, id: string) {
    const { rows } = await tx.execute<{ site_id: string | null; departement_id: string | null }>(sql`
      select site_id, departement_id from personnes.eleve where id = ${id} and deleted_at is null`);
    if (!rows[0]) throw new NotFoundException('Élève introuvable.');
    return rows[0];
  }

  /** Inscription de l'élève pour l'année, créée si elle n'existe pas encore. */
  private async inscription(tx: Tx, organisationId: string, eleveId: string, siteId: string | null, anneeId: string) {
    await tx.execute(sql`
      insert into pedagogie.inscription (organisation_id, eleve_id, annee_scolaire_id, site_id)
      values (${organisationId}, ${eleveId}, ${anneeId}, ${siteId})
      on conflict (eleve_id, annee_scolaire_id) do nothing`);
    const { rows } = await tx.execute<{ id: string; statut: string }>(sql`
      select id, statut from pedagogie.inscription where eleve_id = ${eleveId} and annee_scolaire_id = ${anneeId}`);
    if (INSCRIPTIONS_CLOSES.includes(rows[0].statut)) {
      throw new ConflictException('L’inscription de l’élève pour cette année est annulée ou terminée : changez d’abord son statut dans « Inscriptions ».');
    }
    return rows[0].id;
  }
}
