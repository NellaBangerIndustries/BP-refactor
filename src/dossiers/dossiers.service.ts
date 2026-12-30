import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { TarifsService } from '../tarifs/tarifs.service.js';
import { compteFoyer, type FactureLue } from './compte-foyer.js';

/** Ce que le compte connecté peut voir en plus de la fiche. */
export interface Droits {
  /** facturation.lire : tarif, quotient familial, compte du foyer. */
  facturation: boolean;
  /** evaluations.saisir : motif des absences (il peut révéler un état de santé). */
  motifs: boolean;
}

const NOM = sql`trim(concat_ws(' ', p.prenom, p.nom))`;
const COORDONNEES = sql`
  p.id as personne_id, ${NOM} as nom, p.civilite, p.date_naissance::text as naissance, p.email, p.telephone_mobile as mobile, p.telephone_fixe as fixe,
  p.adresse_ligne1 as adresse1, p.adresse_ligne2 as adresse2, p.code_postal, p.ville`;
/** Cours suivi aujourd'hui, ou jusqu'au bout d'une année terminée (alias ic, a). */
const SUIVI = sql`(ic.date_sortie is null or ic.date_sortie > current_date or (a.date_fin < current_date and ic.date_sortie >= a.date_fin))`;
/** Cours qui n'est pas terminé, ou qui a duré jusqu'au bout d'une année terminée (alias c, a). */
const OUVERT = sql`(c.date_fin is null or c.date_fin >= least(current_date, a.date_fin))`;

/** Dossiers administratifs : tout ce que l'équipe doit savoir d'une personne ou d'un foyer, en une lecture. */
@Injectable()
export class DossiersService {
  constructor(private readonly orgDb: OrganisationDb, private readonly grille: TarifsService) {}

  eleve(ctx: ContexteOrganisation, id: string, droits: Droits, anneeDemandee?: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: [eleve] } = await tx.execute<{ personne_id: string } & Record<string, unknown>>(sql`
        select ${COORDONNEES}, e.numero_eleve as numero, e.statut, e.niveau_scolaire, e.horaires_amenages,
               e.date_premiere_inscription::text as premiere_inscription, si.nom as site, d.libelle as departement,
               cl.libelle as dominante, ext.nom as etablissement_scolaire
          from personnes.eleve e join personnes.personne p on p.id = e.personne_id
          left join socle.site si on si.id = e.site_id
          left join pedagogie.departement d on d.id = e.departement_id
          left join pedagogie.classe cl on cl.id = e.dominante_classe_id
          left join personnes.organisation_externe ext on ext.id = e.etablissement_scolaire_id
         where e.id = ${id} and e.deleted_at is null and p.deleted_at is null`);
      if (!eleve) throw new NotFoundException('Élève introuvable.');

      const { annees, annee } = await this.annees(tx, anneeDemandee, sql`exists (select 1 from pedagogie.inscription i where i.annee_scolaire_id = a.id and i.eleve_id = ${id})`);
      const foyers = await this.foyers(tx, eleve.personne_id);
      const { rows: [inscription] } = await tx.execute<{ id: string; foyer_id: string | null } & Record<string, unknown>>(sql`
        select i.id, i.foyer_id, i.statut, i.dossier_complet, i.date_inscription::text as date, cu.libelle as cursus
          from pedagogie.inscription i left join pedagogie.cursus cu on cu.id = i.cursus_id
         where i.eleve_id = ${id} and i.annee_scolaire_id = ${annee}::uuid`);
      const payeur = inscription?.foyer_id ?? foyers.find((f) => f.payeur)?.id ?? null;

      return {
        eleve, annees, annee, foyers, inscription: inscription ?? null,
        parcours: await this.parcours(tx, id),
        cours: inscription ? await this.coursEleve(tx, inscription.id) : [],
        assiduite: inscription ? await this.assiduite(tx, inscription.id, droits.motifs) : null,
        pieces: await this.piecesManquantes(tx, eleve.personne_id, payeur, annee),
        autorisations: (await tx.execute(sql`
          select type, accordee from personnes.autorisation_annuelle
           where personne_id = ${eleve.personne_id} and annee_scolaire_id = ${annee}::uuid order by type`)).rows,
        // Absent (et non vide) quand le compte n'a pas le droit : l'écran ne doit pas dire « rien à payer ».
        ...(droits.facturation ? {
          tarifs: inscription ? await this.tarifs(tx, inscription.id) : [],
          selonGrille: inscription ? ((await this.grille.pourInscription(tx, inscription.id))?.tarif ?? null) : null,
          foyerPayeur: payeur ? await this.compte(tx, payeur, annee) : null,
        } : {}),
      };
    });
  }

  enseignant(ctx: ContexteOrganisation, id: string, anneeDemandee?: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: [enseignant] } = await tx.execute(sql`
        select ${COORDONNEES}, e.type, e.statut, e.date_entree::text as entree, e.date_sortie::text as sortie,
               e.assurance_numero, e.assurance_echeance::text as assurance_echeance, e.assurance_echeance < current_date as assurance_expiree,
               (select string_agg(cl.libelle, ', ' order by cl.libelle) from pedagogie.enseignant_discipline ed
                  join pedagogie.classe cl on cl.id = ed.classe_id where ed.enseignant_id = e.id) as disciplines,
               (select string_agg(d.libelle, ', ' order by d.libelle) from pedagogie.departement d where d.responsable_id = e.id) as coordonne
          from personnes.enseignant e join personnes.personne p on p.id = e.personne_id
         where e.id = ${id} and e.deleted_at is null and p.deleted_at is null`);
      if (!enseignant) throw new NotFoundException('Enseignant introuvable.');
      const { annees, annee } = await this.annees(tx, anneeDemandee, sql`exists (select 1 from pedagogie.cours c where c.annee_scolaire_id = a.id and c.enseignant_id = ${id} and c.deleted_at is null)`);
      const { rows: cours } = await tx.execute(sql`
        select c.id, coalesce(c.libelle, cl.libelle) as libelle, cl.libelle as discipline, d.id as departement_id, d.libelle as departement,
               c.jour_semaine as jour, to_char(c.heure_debut, 'HH24:MI') as debut, to_char(c.heure_fin, 'HH24:MI') as fin,
               sa.nom as salle, si.nom as site, c.date_debut::text as du, c.date_fin::text as au,
               (select count(*)::int from pedagogie.inscription_cours ic where ic.cours_id = c.id and ${SUIVI}) as eleves
          from pedagogie.cours c join socle.annee_scolaire a on a.id = c.annee_scolaire_id
          join pedagogie.classe cl on cl.id = c.classe_id join pedagogie.departement d on d.id = cl.departement_id
          join socle.site si on si.id = c.site_id left join ressources.salle sa on sa.id = c.salle_id
         where c.enseignant_id = ${id} and c.annee_scolaire_id = ${annee}::uuid and c.deleted_at is null and ${OUVERT}
         order by c.jour_semaine nulls last, c.heure_debut, libelle`);
      // Un élève suivi dans deux cours ne compte qu'une fois.
      const { rows: [{ eleves }] } = await tx.execute<{ eleves: number }>(sql`
        select count(distinct i.eleve_id)::int as eleves
          from pedagogie.cours c join socle.annee_scolaire a on a.id = c.annee_scolaire_id
          join pedagogie.inscription_cours ic on ic.cours_id = c.id join pedagogie.inscription i on i.id = ic.inscription_id
         where c.enseignant_id = ${id} and c.annee_scolaire_id = ${annee}::uuid and c.deleted_at is null and ${OUVERT} and ${SUIVI}`);
      return { enseignant, annees, annee, cours, eleves };
    });
  }

  personnel(ctx: ContexteOrganisation, id: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: [personnel] } = await tx.execute(sql`
        select ${COORDONNEES}, e.fonction, si.nom as site, e.date_entree::text as entree, e.date_sortie::text as sortie
          from personnes.personnel e join personnes.personne p on p.id = e.personne_id left join socle.site si on si.id = e.site_id
         where e.id = ${id} and p.deleted_at is null`);
      if (!personnel) throw new NotFoundException('Membre du personnel introuvable.');
      return { personnel };
    });
  }

  foyer(ctx: ContexteOrganisation, id: string, droits: Droits) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: [foyer] } = await tx.execute(sql`
        select id, libelle, adresse_ligne1 as adresse1, adresse_ligne2 as adresse2, code_postal, ville
          from personnes.foyer where id = ${id} and deleted_at is null`);
      if (!foyer) throw new NotFoundException('Foyer introuvable.');
      const { annee } = await this.annees(tx);
      return { foyer, membres: await this.membres(tx, id), ...(droits.facturation ? { compte: await this.compte(tx, id, annee) } : {}) };
    });
  }

  /** Années non clôturées, et celles où la personne était là (`presente`). La première est celle en cours. */
  private async annees(tx: Tx, demandee?: string, presente = sql`false`) {
    const { rows: annees } = await tx.execute<{ id: string; libelle: string }>(sql`
      select a.id, a.libelle from socle.annee_scolaire a where a.etat <> 'cloturee' or ${presente}
       order by (a.etat = 'en_cours') desc, (a.date_debut <= current_date) desc, a.date_debut desc`);
    if (demandee && !annees.some((a) => a.id === demandee)) throw new NotFoundException('Année scolaire introuvable.');
    return { annees, annee: demandee ?? annees[0]?.id ?? null };
  }

  private async foyers(tx: Tx, personneId: string) {
    const { rows } = await tx.execute<{ id: string; payeur: boolean } & Record<string, unknown>>(sql`
      select f.id, f.libelle, f.adresse_ligne1 as adresse1, f.adresse_ligne2 as adresse2, f.code_postal, f.ville,
             exists (select 1 from personnes.membre_foyer m2 where m2.foyer_id = f.id and m2.payeur) as payeur
        from personnes.membre_foyer m join personnes.foyer f on f.id = m.foyer_id
       where m.personne_id = ${personneId} and f.deleted_at is null order by payeur desc, f.libelle`);
    const foyers = [];
    for (const f of rows) foyers.push({ ...f, membres: (await this.membres(tx, f.id)).filter((m) => m.personne_id !== personneId) });
    return foyers;
  }

  private async membres(tx: Tx, foyerId: string) {
    const { rows } = await tx.execute<{ personne_id: string } & Record<string, unknown>>(sql`
      select p.id as personne_id, ${NOM} as nom, m.role, m.lien_parente as lien, m.payeur, m.destinataire_courrier as courrier,
             p.email, p.telephone_mobile as mobile, p.telephone_fixe as fixe,
             (select e.id from personnes.eleve e where e.personne_id = p.id and e.deleted_at is null) as eleve_id
        from personnes.membre_foyer m join personnes.personne p on p.id = m.personne_id
       where m.foyer_id = ${foyerId} and p.deleted_at is null
       order by array_position(array['responsable_1', 'responsable_2', 'autre', 'enfant'], m.role), m.rang_enfant, nom`);
    return rows;
  }

  private async coursEleve(tx: Tx, inscriptionId: string) {
    // Cours individuel : l'élève ne vient qu'à son heure de passage.
    const { rows } = await tx.execute(sql`
      select c.id, coalesce(c.libelle, cl.libelle) as libelle, cl.libelle as discipline, d.id as departement_id, d.libelle as departement,
             cy.libelle as niveau, c.jour_semaine as jour, to_char(coalesce(ic.heure_passage, c.heure_debut), 'HH24:MI') as debut,
             to_char(case when ic.heure_passage is null then c.heure_fin
                          else coalesce(ic.heure_passage + make_interval(mins => coalesce(ic.duree_minutes, cy.duree_cours_minutes)), c.heure_fin) end, 'HH24:MI') as fin,
             sa.nom as salle, si.nom as site, nullif(${NOM}, '') as enseignant, c.date_debut::text as du, c.date_fin::text as au
        from pedagogie.inscription_cours ic
        join pedagogie.cours c on c.id = ic.cours_id join socle.annee_scolaire a on a.id = c.annee_scolaire_id
        join pedagogie.classe cl on cl.id = c.classe_id join pedagogie.departement d on d.id = cl.departement_id
        join socle.site si on si.id = c.site_id left join ressources.salle sa on sa.id = c.salle_id
        left join pedagogie.cycle cy on cy.id = ic.cycle_id
        left join personnes.enseignant en on en.id = c.enseignant_id left join personnes.personne p on p.id = en.personne_id
       where ic.inscription_id = ${inscriptionId} and c.deleted_at is null and ${SUIVI} and ${OUVERT}
       order by c.jour_semaine nulls last, debut, libelle`);
    return rows;
  }

  /** Niveau atteint dans chaque discipline, année par année. */
  private async parcours(tx: Tx, eleveId: string) {
    const { rows } = await tx.execute(sql`
      select a.id as annee_id, a.libelle as annee, cu.libelle as cursus, cl.libelle as discipline, cy.libelle as niveau, r.decision, r.mention
        from pedagogie.inscription i join socle.annee_scolaire a on a.id = i.annee_scolaire_id
        left join pedagogie.cursus cu on cu.id = i.cursus_id
        left join pedagogie.inscription_cours ic on ic.inscription_id = i.id
        left join pedagogie.cours c on c.id = ic.cours_id left join pedagogie.classe cl on cl.id = c.classe_id
        left join pedagogie.cycle cy on cy.id = ic.cycle_id left join suivi.resultat_annuel r on r.inscription_cours_id = ic.id
       where i.eleve_id = ${eleveId} order by a.date_debut desc, cl.libelle`);
    return rows;
  }

  private async assiduite(tx: Tx, inscriptionId: string, motifs: boolean) {
    const { rows: [seances] } = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from pedagogie.inscription_cours ic join pedagogie.seance s on s.cours_id = ic.cours_id
       where ic.inscription_id = ${inscriptionId} and s.statut = 'realisee'
         and s.debut::date >= ic.date_entree and (ic.date_sortie is null or s.debut::date <= ic.date_sortie)`);
    const { rows } = await tx.execute<{ retard: number | null; justifiee: boolean } & Record<string, unknown>>(sql`
      select s.debut::date::text as date, coalesce(c.libelle, cl.libelle) as cours, ab.justifiee, ab.retard_minutes as retard
             ${motifs ? sql`, lv.libelle as motif` : sql``}
        from suivi.absence ab join pedagogie.inscription_cours ic on ic.id = ab.inscription_cours_id
        join pedagogie.seance s on s.id = ab.seance_id join pedagogie.cours c on c.id = ic.cours_id
        join pedagogie.classe cl on cl.id = c.classe_id left join socle.liste_valeur lv on lv.id = ab.motif_id
       where ic.inscription_id = ${inscriptionId} order by s.debut desc`);
    const absences = rows.filter((r) => r.retard === null);
    return {
      seances: seances.n, absences: absences.length, injustifiees: absences.filter((r) => !r.justifiee).length,
      retards: rows.length - absences.length, liste: rows,
    };
  }

  /** Pièces obligatoires de l'année (ou de toutes) que ni l'élève ni son foyer n'ont fournies, ou refusées, ou expirées. */
  private async piecesManquantes(tx: Tx, personneId: string, foyerId: string | null, annee: string | null) {
    const { rows } = await tx.execute(sql`
      select r.libelle, r.cible, f.statut, f.date_expiration < current_date as expiree
        from personnes.piece_requise r
        left join lateral (
          select pf.statut, pf.date_expiration from personnes.piece_fournie pf
           where pf.piece_requise_id = r.id and case r.cible when 'foyer' then pf.foyer_id = ${foyerId}::uuid else pf.personne_id = ${personneId} end
           order by (pf.statut <> 'refusee' and (pf.date_expiration is null or pf.date_expiration >= current_date)) desc, pf.created_at desc limit 1) f on true
       where r.actif and r.obligatoire and (r.annee_scolaire_id is null or r.annee_scolaire_id = ${annee}::uuid)
         and (f.statut is null or f.statut = 'refusee' or f.date_expiration < current_date)
       order by r.libelle`);
    return rows;
  }

  /** Tarifs et réductions de l'élève. `facture` : montant réellement porté sur les factures émises, null si rien n'est émis. */
  private async tarifs(tx: Tx, inscriptionId: string) {
    const { rows } = await tx.execute(sql`
      select coalesce(t.libelle, r.libelle) as libelle, t.nature, ta.reduction_id is not null as reduction,
             ta.montant_force is not null as force, ta.motif_forcage as motif, l.montant as facture
        from finance.tarif_attribue ta left join finance.tarif t on t.id = ta.tarif_id left join finance.reduction r on r.id = ta.reduction_id
        left join lateral (
          select (sum(lf.montant) * 100)::int as montant from finance.ligne_facture lf join finance.facture f on f.id = lf.facture_id
           where lf.tarif_attribue_id = ta.id and f.statut = 'emise' and f.type = 'facture') l on true
       where ta.inscription_id = ${inscriptionId} order by reduction, ta.created_at, libelle`);
    return rows;
  }

  private async compte(tx: Tx, foyerId: string, annee: string | null) {
    const { rows: [foyer] } = await tx.execute<Record<string, unknown>>(sql`
      select f.id, f.libelle, fa.quotient_familial::float8 as quotient, tq.libelle as tranche, z.libelle as zone, fa.nb_echeances as echeances,
             exists (select 1 from finance.mandat_sepa m where m.foyer_id = f.id and m.statut = 'actif') as prelevement
        from personnes.foyer f
        left join personnes.foyer_annee fa on fa.foyer_id = f.id and fa.annee_scolaire_id = ${annee}::uuid
        left join finance.tranche_qf tq on tq.id = fa.tranche_qf_id left join finance.commune co on co.id = f.commune_id
        left join finance.zone_tarif z on z.id = coalesce(fa.zone_tarif_id, co.zone_tarif_id)
       where f.id = ${foyerId}`);
    const { rows: factures } = await tx.execute<FactureLue & Record<string, unknown>>(sql`
      select f.id, f.numero, f.type, f.statut, a.libelle as annee, f.date_emission::text as emission, f.date_limite_paiement::text as limite,
             (f.montant_total * 100)::int as total,
             coalesce((select sum(av.montant_total) * 100 from finance.facture av where av.facture_origine_id = f.id and av.statut = 'emise'), 0)::int as avoirs,
             coalesce((select sum(af.montant) * 100 from finance.affectation_reglement af join finance.reglement r on r.id = af.reglement_id
                        where af.facture_id = f.id and not r.annule), 0)::int as regle,
             coalesce((select json_agg(json_build_object('date', e.date_echeance, 'montant', (e.montant * 100)::int) order by e.rang)
                         from finance.echeance e where e.facture_id = f.id), '[]'::json) as echeances
        from finance.facture f left join socle.annee_scolaire a on a.id = f.annee_scolaire_id
       where f.foyer_id = ${foyerId} order by f.date_emission desc nulls first, f.numero desc`);
    const { rows: [solde] } = await tx.execute<{ avance: number; jour: string }>(sql`
      select current_date::text as jour, (coalesce(sum(r.montant - coalesce((select sum(af.montant) from finance.affectation_reglement af where af.reglement_id = r.id), 0)), 0) * 100)::int as avance
        from finance.reglement r where r.foyer_id = ${foyerId} and not r.annule`);
    return { ...foyer, ...compteFoyer(factures, solde.avance, solde.jour) };
  }
}
