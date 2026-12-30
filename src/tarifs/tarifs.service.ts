import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { calculer, type Formule, type Grille, lettre, POURCENTAGES, PRIX_FIXES, PRIX_PAR_TRANCHE } from './calcul.js';
import { MODELE } from './modele.js';

export interface Choix {
  formule: Formule;
  supplements?: (string | null)[];
  location?: boolean;
  trajet?: boolean;
  premiereInscription?: boolean | null;
  mdphVueLe?: string | null;
  /** Quotient du foyer pour l'année, en centimes : vaut pour toute la fratrie. */
  quotient?: number | null;
}

/** Clé de la grille → code en base, nature comptable et libellé. */
const TARIFS: Record<(typeof PRIX_PAR_TRANCHE)[number] | (typeof PRIX_FIXES)[number], [string, 'cotisation' | 'location' | 'frais', string]> = {
  initiation: ['GRILLE_INITIATION', 'cotisation', 'Initiation artistique danse et musique'],
  parcoursEnfant: ['GRILLE_PARCOURS_ENFANT', 'cotisation', 'Parcours enfant'],
  parcoursAdulte: ['GRILLE_PARCOURS_ADULTE', 'cotisation', 'Parcours adulte'],
  atelierEnfant: ['GRILLE_ATELIER_ENFANT', 'cotisation', 'Atelier enfant'],
  atelierAdulte: ['GRILLE_ATELIER_ADULTE', 'cotisation', 'Atelier adulte'],
  supplementEnfant: ['GRILLE_SUPPLEMENT_ENFANT', 'cotisation', 'Discipline supplémentaire enfant'],
  supplementAdulte: ['GRILLE_SUPPLEMENT_ADULTE', 'cotisation', 'Discipline supplémentaire adulte'],
  location: ['GRILLE_LOCATION', 'location', 'Location d’instrument'],
  inclusif: ['GRILLE_INCLUSIF', 'cotisation', 'Parcours inclusif'],
  fraisPremiere: ['GRILLE_FRAIS_PREMIERE', 'frais', 'Frais administratifs, 1re inscription'],
  fraisChamd: ['GRILLE_FRAIS_CHAMD', 'frais', 'Frais administratifs CHAMD'],
};
const REDUCTIONS: Record<(typeof POURCENTAGES)[number], [string, 'reduction' | 'majoration', string]> = {
  reductionTrajet: ['GRILLE_TRAJET', 'reduction', 'Taux d’effort, plus de 10 km'],
  majorationHors: ['GRILLE_HORS_TERRITOIRE', 'majoration', 'Hors communauté de communes'],
};

/** Inscriptions qui se paient ; un départ en cours d'année reste dû en entier. */
const PAYANTES = sql`i.statut in ('inscrit', 'reinscrit', 'demission')`;
const euros = (centimes: number) => (centimes / 100).toFixed(2);

type LigneEleve = {
  id: string; eleve_id: string; eleve: string; statut: string; annee: string; annee_libelle: string; cloturee: boolean;
  naissance: string | null; inscription: string; rentree: string; foyer_id: string | null; foyer: string | null; plusieurs_foyers: boolean;
  quotient: number | null; zone: string | null; hors_territoire: boolean | null; formule: Formule | null; supplements: (string | null)[]; fin: string;
  location: boolean; trajet: boolean; premiere_choisie: boolean | null; premiere_deduite: boolean; mdph_vue_le: string | null;
};

@Injectable()
export class TarifsService {
  constructor(private readonly orgDb: OrganisationDb) {}

  grille(ctx: ContexteOrganisation, demandee?: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { annees, annee } = await this.annees(tx, demandee);
      if (!annee) return { annees, annee: null, grille: null, proposition: null };
      const grille = await this.lireGrille(tx, annee.id);
      if (grille) return { annees, annee: annee.id, grille, proposition: null };
      const { rows: [derniere] } = await tx.execute<{ id: string; libelle: string }>(sql`
        select a.id, a.libelle from socle.annee_scolaire a join finance.tarif t on t.annee_scolaire_id = a.id and t.code = ${TARIFS.parcoursEnfant[0]}
         order by a.date_debut desc limit 1`);
      return {
        annees, annee: annee.id, grille: null,
        proposition: { grille: (derniere && (await this.lireGrille(tx, derniere.id))) ?? MODELE, origine: derniere?.libelle ?? null },
      };
    });
  }

  enregistrerGrille(ctx: ContexteOrganisation, annee: string, g: Grille) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      // Verrou : deux enregistrements en même temps ne créent pas deux barèmes.
      const { rows: [a] } = await tx.execute<{ libelle: string; etat: string }>(sql`select libelle, etat from socle.annee_scolaire where id = ${annee} for update`);
      if (!a) throw new NotFoundException('Année scolaire introuvable.');
      if (a.etat === 'cloturee') throw new ConflictException('Cette année est clôturée : sa grille ne change plus.');
      const tranches = await this.enregistrerTranches(tx, ctx, annee, a.libelle, g.seuils);

      for (const cle of [...PRIX_PAR_TRANCHE, ...PRIX_FIXES]) {
        const [code, nature, libelle] = TARIFS[cle];
        const valeur = g[cle];
        const fixe = typeof valeur === 'number';
        const { rows: [{ id }] } = await tx.execute<{ id: string }>(sql`
          insert into finance.tarif (organisation_id, annee_scolaire_id, code, libelle, cible, nature, mode_calcul, montant_base)
          values (${ctx.organisationId}, ${annee}, ${code}, ${libelle}, 'eleve', ${nature}, ${fixe ? 'fixe' : 'tranche_qf'}, ${fixe ? euros(valeur) : null})
          on conflict (annee_scolaire_id, code) do update set montant_base = excluded.montant_base returning id`);
        if (fixe) continue;
        await tx.execute(sql`
          insert into finance.montant_tarif (organisation_id, tarif_id, tranche_qf_id, montant)
          values ${sql.join(valeur.map((v, i) => sql`(${ctx.organisationId}, ${id}, ${tranches[i]}, ${euros(v)})`), sql`, `)}
          on conflict on constraint montant_tarif_uq do update set montant = excluded.montant`);
      }
      for (const cle of POURCENTAGES) {
        const [code, sens, libelle] = REDUCTIONS[cle];
        await tx.execute(sql`
          insert into finance.reduction (organisation_id, annee_scolaire_id, code, libelle, type, valeur, sens)
          values (${ctx.organisationId}, ${annee}, ${code}, ${libelle}, 'pourcentage', ${g[cle]}, ${sens})
          on conflict (annee_scolaire_id, code) do update set valeur = excluded.valeur`);
      }
      return { grille: await this.lireGrille(tx, annee) };
    });
  }

  eleves(ctx: ContexteOrganisation, demandee?: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { annees, annee } = await this.annees(tx, demandee);
      const grille = annee && (await this.lireGrille(tx, annee.id));
      if (!annee || !grille) return { annees, annee: annee?.id ?? null, sansGrille: true, eleves: [] };
      const lignes = await this.lire(tx, sql`i.annee_scolaire_id = ${annee.id} and ${PAYANTES}`);
      return { annees, annee: annee.id, sansGrille: false, eleves: lignes.map((l) => this.presenter(l, grille)) };
    });
  }

  eleve(ctx: ContexteOrganisation, inscriptionId: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const r = await this.pourInscription(tx, inscriptionId);
      if (!r) throw new NotFoundException('Inscription introuvable.');
      return r;
    });
  }

  choisir(ctx: ContexteOrganisation, inscriptionId: string, c: Choix) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const [l] = await this.lire(tx, sql`i.id = ${inscriptionId}`);
      if (!l) throw new NotFoundException('Inscription introuvable.');
      if (l.cloturee) throw new ConflictException('Cette année est clôturée : les tarifs ne changent plus.');
      const grille = await this.lireGrille(tx, l.annee);
      if (!grille) throw new ConflictException('Enregistrez d’abord la grille tarifaire de l’année.');
      // Changer de formule efface ce qui n'a plus de sens avec la nouvelle.
      const sup = c.formule === 'parcours' || c.formule === 'chamd' ? (c.supplements ?? l.supplements) : [];
      if (sup.some((d) => d !== null && d > l.fin)) throw new BadRequestException('Une discipline supplémentaire commence après la fin de l’année scolaire : corrigez sa date.');
      const mdph = c.formule === 'inclusif' ? (c.mdphVueLe === undefined ? l.mdph_vue_le : c.mdphVueLe) : null;
      const premiere = c.premiereInscription === undefined ? l.premiere_choisie : c.premiereInscription;
      await tx.execute(sql`
        insert into finance.situation_tarifaire (organisation_id, inscription_id, formule, supplements, location, trajet, premiere_inscription, mdph_vue_le)
        values (${ctx.organisationId}, ${inscriptionId}, ${c.formule}, ${`{${sup.map((d) => d ?? 'NULL').join(',')}}`}::date[], ${c.location ?? l.location}, ${c.trajet ?? l.trajet}, ${premiere}, ${mdph})
        on conflict (inscription_id) do update set formule = excluded.formule, supplements = excluded.supplements, location = excluded.location,
          trajet = excluded.trajet, premiere_inscription = excluded.premiere_inscription, mdph_vue_le = excluded.mdph_vue_le`);
      if (c.quotient !== undefined && c.quotient !== l.quotient) {
        if (!l.foyer_id) throw new ConflictException('Choisissez d’abord le foyer payeur dans l’inscription : le quotient familial est celui du foyer.');
        await tx.execute(sql`
          insert into personnes.foyer_annee (organisation_id, foyer_id, annee_scolaire_id, quotient_familial)
          values (${ctx.organisationId}, ${l.foyer_id}, ${l.annee}, ${c.quotient === null ? null : euros(c.quotient)})
          on conflict (foyer_id, annee_scolaire_id) do update set quotient_familial = excluded.quotient_familial`);
        await this.rangerFoyers(tx, l.annee, sql`and fa.foyer_id = ${l.foyer_id}`);
      }
      return (await this.pourInscription(tx, inscriptionId))!;
    });
  }

  /** Pour le dossier de l'élève aussi. null : inscription inconnue ; `tarif` null : pas de grille cette année-là. */
  async pourInscription(tx: Tx, inscriptionId: string) {
    const [l] = await this.lire(tx, sql`i.id = ${inscriptionId}`);
    return l ? this.presenter(l, await this.lireGrille(tx, l.annee)) : null;
  }

  private presenter(l: LigneEleve, grille: Grille | null) {
    const { premiere_choisie, premiere_deduite, hors_territoire, mdph_vue_le, fin: _fin, ...reste } = l;
    const situation = {
      formule: l.formule, supplements: l.supplements, location: l.location, trajet: l.trajet, mdphVueLe: mdph_vue_le,
      premiereInscription: premiere_choisie ?? premiere_deduite, naissance: l.naissance, inscription: l.inscription, rentree: l.rentree,
      quotient: l.quotient, horsTerritoire: hors_territoire,
    };
    return {
      ...reste, mdphVueLe: mdph_vue_le, premiereChoisie: premiere_choisie, premiereDeduite: premiere_deduite,
      horsTerritoire: hors_territoire, tarif: grille && calculer(grille, situation),
    };
  }

  private async lire(tx: Tx, condition: SQL) {
    const { rows } = await tx.execute<LigneEleve>(sql`
      select i.id, e.id as eleve_id, concat_ws(' ', p.nom, p.prenom) as eleve, i.statut, a.id as annee, a.libelle as annee_libelle, a.etat = 'cloturee' as cloturee,
             p.date_naissance::text as naissance, i.date_inscription::text as inscription, a.date_debut::text as rentree, a.date_fin::text as fin,
             f.id as foyer_id, f.libelle as foyer, coalesce(siens.n, 0) > 1 as plusieurs_foyers,
             (fa.quotient_familial * 100)::int as quotient, z.libelle as zone, z.hors_territoire,
             coalesce(st.formule, case when e.horaires_amenages then 'chamd' end) as formule, coalesce(st.supplements, '{}')::text[] as supplements,
             coalesce(st.location, false) as location, coalesce(st.trajet, false) as trajet, st.premiere_inscription as premiere_choisie,
             i.statut <> 'reinscrit' and coalesce(e.date_premiere_inscription >= i.date_inscription, true)
               and not exists (select 1 from pedagogie.inscription av join socle.annee_scolaire aa on aa.id = av.annee_scolaire_id
                                where av.eleve_id = i.eleve_id and aa.date_debut < a.date_debut and av.statut not in ('en_attente', 'annule')) as premiere_deduite,
             st.mdph_vue_le::text as mdph_vue_le
        from pedagogie.inscription i join socle.annee_scolaire a on a.id = i.annee_scolaire_id
        join personnes.eleve e on e.id = i.eleve_id join personnes.personne p on p.id = e.personne_id
        left join finance.situation_tarifaire st on st.inscription_id = i.id
        -- Le foyer payeur de l'inscription ; sinon le seul foyer de l'élève. Parents séparés : il faut choisir.
        left join lateral (select count(*)::int as n, (array_agg(fo.id))[1] as seul from personnes.membre_foyer m
                             join personnes.foyer fo on fo.id = m.foyer_id and fo.deleted_at is null where m.personne_id = p.id) siens on true
        left join personnes.foyer f on f.id = coalesce(i.foyer_id, case when siens.n = 1 then siens.seul end)
        left join personnes.foyer_annee fa on fa.foyer_id = f.id and fa.annee_scolaire_id = a.id
        left join finance.commune co on co.id = f.commune_id
        left join finance.zone_tarif z on z.id = coalesce(fa.zone_tarif_id, co.zone_tarif_id)
       where ${condition} and e.deleted_at is null and p.deleted_at is null order by eleve, i.id`);
    return rows;
  }

  private async lireGrille(tx: Tx, annee: string): Promise<Grille | null> {
    const { rows: tarifs } = await tx.execute<{ code: string; base: number | null; montants: number[] | null; maxima: (number | null)[] | null }>(sql`
      select t.code, (t.montant_base * 100)::int as base,
             array_agg((m.montant * 100)::int order by q.qf_min) filter (where m.id is not null) as montants,
             -- La borne haute est exclue en base (1000.01) et incluse dans la grille (1000).
             array_agg((q.qf_max * 100)::int - 1 order by q.qf_min) filter (where m.id is not null) as maxima
        from finance.tarif t left join finance.montant_tarif m on m.tarif_id = t.id left join finance.tranche_qf q on q.id = m.tranche_qf_id
       where t.annee_scolaire_id = ${annee} and t.code like 'GRILLE\\_%' group by t.id`);
    if (!tarifs.length) return null;
    const { rows: pourcentages } = await tx.execute<{ code: string; valeur: number }>(sql`
      select code, valeur::float8 as valeur from finance.reduction where annee_scolaire_id = ${annee} and code like 'GRILLE\\_%'`);
    const parCode = new Map(tarifs.map((t) => [t.code, t]));
    return {
      seuils: parCode.get(TARIFS.parcoursEnfant[0])!.maxima!.slice(0, -1) as number[],
      ...Object.fromEntries(PRIX_PAR_TRANCHE.map((c) => [c, parCode.get(TARIFS[c][0])!.montants!])),
      ...Object.fromEntries(PRIX_FIXES.map((c) => [c, parCode.get(TARIFS[c][0])!.base!])),
      ...Object.fromEntries(POURCENTAGES.map((c) => [c, pourcentages.find((r) => r.code === REDUCTIONS[c][0])!.valeur])),
    } as Grille;
  }

  /** Crée ou déplace les tranches de quotient de la grille, puis y range les foyers. */
  private async enregistrerTranches(tx: Tx, ctx: ContexteOrganisation, annee: string, libelle: string, seuils: number[]) {
    const bornes = [...seuils, null].map((haut, i) => ({
      min: i ? euros(seuils[i - 1] + 1) : '0', max: haut === null ? null : euros(haut + 1),
      libelle: haut === null ? `Tarif ${lettre(i)} : plus de ${seuils[i - 1] / 100} €` : `Tarif ${lettre(i)} : jusqu’à ${haut / 100} €`,
    }));
    let { rows: ids } = await tx.execute<{ id: string }>(sql`
      select q.id from finance.tranche_qf q join finance.montant_tarif m on m.tranche_qf_id = q.id join finance.tarif t on t.id = m.tarif_id
       where t.annee_scolaire_id = ${annee} and t.code = ${TARIFS.parcoursEnfant[0]} order by q.qf_min`);
    if (ids.length && ids.length !== bornes.length) throw new ConflictException(`Cette grille a ${ids.length} tranches : leur nombre ne change pas en cours d’année.`);
    if (ids.length) {
      // Deux tranches ne peuvent pas se chevaucher, même un instant : on les écarte (la dernière d'abord, elle n'a pas de fin).
      for (let i = ids.length - 1; i >= 0; i--) await tx.execute(sql`update finance.tranche_qf set qf_min = ${90_000_000 + i}, qf_max = ${90_000_001 + i} where id = ${ids[i].id}`);
      for (const [i, b] of bornes.entries()) await tx.execute(sql`update finance.tranche_qf set qf_min = ${b.min}, qf_max = ${b.max}, libelle = ${b.libelle} where id = ${ids[i].id}`);
    } else {
      const { rows: [bareme] } = await tx.execute<{ id: string }>(sql`
        insert into finance.bareme_qf (organisation_id, annee_scolaire_id, libelle) values (${ctx.organisationId}, ${annee}, ${`Grille tarifaire ${libelle}`}) returning id`);
      ids = [];
      for (const [i, b] of bornes.entries()) {
        const { rows: [t] } = await tx.execute<{ id: string }>(sql`
          insert into finance.tranche_qf (organisation_id, bareme_qf_id, code, libelle, qf_min, qf_max)
          values (${ctx.organisationId}, ${bareme.id}, ${lettre(i)}, ${b.libelle}, ${b.min}, ${b.max}) returning id`);
        ids.push(t);
      }
    }
    await this.rangerFoyers(tx, annee, sql``, { ids: ids.map((t) => t.id), seuils });
    return ids.map((t) => t.id);
  }

  /** Tranche affichée sur les fiches et dans les statistiques : toujours celle du quotient saisi. */
  private async rangerFoyers(tx: Tx, annee: string, condition: SQL, connues?: { ids: string[]; seuils: number[] }) {
    const ids = connues?.ids ?? (await tx.execute<{ id: string }>(sql`
      select q.id from finance.tranche_qf q join finance.montant_tarif m on m.tranche_qf_id = q.id join finance.tarif t on t.id = m.tarif_id
       where t.annee_scolaire_id = ${annee} and t.code = ${TARIFS.parcoursEnfant[0]} order by q.qf_min`)).rows.map((r) => r.id);
    await tx.execute(sql`
      update personnes.foyer_annee fa set tranche_qf_id = (
          select q.id from finance.tranche_qf q where q.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
             and fa.quotient_familial >= q.qf_min and (q.qf_max is null or fa.quotient_familial < q.qf_max))
       where fa.annee_scolaire_id = ${annee} ${condition}`);
  }

  private async annees(tx: Tx, demandee?: string) {
    const { rows: annees } = await tx.execute<{ id: string; libelle: string; cloturee: boolean }>(sql`
      select id, libelle, etat = 'cloturee' as cloturee from socle.annee_scolaire
       order by (etat = 'en_cours') desc, (date_debut <= current_date) desc, date_debut desc`);
    const annee = demandee ? annees.find((a) => a.id === demandee) : annees[0];
    if (demandee && !annee) throw new NotFoundException('Année scolaire introuvable.');
    return { annees, annee: annee ?? null };
  }
}
