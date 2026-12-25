import { ConflictException, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { nomEleve } from '../fiches/catalogue.js';

export interface Annee { id: string; libelle: string }
export type Etat = 'a_reinscrire' | 'incomplete' | 'faite';
export interface Ligne {
  id: string; eleve_id: string; eleve: string; cursus: string | null; site: string | null;
  etat: Etat; suivante_id: string | null; suivante_statut: string | null;
}

/**
 * Réinscription : un élève inscrit cette année est reconduit pour l'année scolaire suivante.
 * Son inscription de l'année doit être complétée (dossier complet) ; foyer, cursus et site sont repris.
 * Les cours ne le sont pas : ils sont propres à chaque année.
 */
@Injectable()
export class ReinscriptionService {
  constructor(private readonly orgDb: OrganisationDb) {}

  lire(ctx: ContexteOrganisation) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { depuis, vers } = await this.annees(tx);
      return { depuis, vers, lignes: depuis && vers ? await this.lignes(tx, depuis.id, vers.id) : [] };
    });
  }

  /** Tout ou rien : si une inscription ne peut pas être reconduite, aucune ne l'est et le message dit laquelle. */
  reinscrire(ctx: ContexteOrganisation, inscriptionIds: string[]) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { depuis, vers } = await this.annees(tx);
      if (!depuis) throw new ConflictException('Aucune année scolaire n’est en cours.');
      if (!vers) throw new ConflictException('Créez d’abord l’année scolaire suivante dans Mon établissement.');
      const lignes = new Map((await this.lignes(tx, depuis.id, vers.id)).map((l) => [l.id, l]));
      const ids = [...new Set(inscriptionIds)];
      for (const id of ids) {
        const l = lignes.get(id);
        if (!l) throw new ConflictException('Une des inscriptions choisies ne peut pas être reconduite : elle est terminée ou n’est pas de l’année en cours.');
        if (l.etat === 'incomplete') throw new ConflictException(`${l.eleve} : complétez d’abord son inscription ${depuis.libelle} (« Dossier complet » à Oui).`);
        if (l.etat === 'faite') throw new ConflictException(`${l.eleve} a déjà une inscription pour ${vers.libelle}.`);
      }
      // « on conflict » : deux personnes qui réinscrivent le même élève en même temps ne provoquent pas d'erreur.
      const { rowCount } = await tx.execute(sql`
        insert into pedagogie.inscription (organisation_id, eleve_id, annee_scolaire_id, foyer_id, cursus_id, site_id, statut)
        select i.organisation_id, i.eleve_id, ${vers.id}, i.foyer_id, i.cursus_id, i.site_id, 'reinscrit'
          from pedagogie.inscription i
         where i.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
        on conflict (eleve_id, annee_scolaire_id) do nothing`);
      return { reinscrits: rowCount ?? 0, annee: vers.libelle };
    });
  }

  /** L'année en cours, et la première qui la suit et n'est pas clôturée. */
  private async annees(tx: Tx): Promise<{ depuis: Annee | null; vers: Annee | null }> {
    const { rows } = await tx.execute<{ id: string; libelle: string }>(sql`
      select id, libelle from socle.annee_scolaire
       where date_debut >= (select max(date_debut) from socle.annee_scolaire where etat = 'en_cours')
         and etat <> 'cloturee'
       order by date_debut limit 2`);
    const annee = (a?: Annee) => (a ? { id: a.id, libelle: a.libelle } : null);
    return { depuis: annee(rows[0]), vers: annee(rows[1]) };
  }

  private async lignes(tx: Tx, depuis: string, vers: string) {
    const { rows } = await tx.execute<Ligne & Record<string, unknown>>(sql`
      select i.id, e.id as eleve_id, ${sql.raw(nomEleve('e.personne_id'))} as eleve, cu.libelle as cursus, s.nom as site,
             case when n.id is not null then 'faite' when i.dossier_complet then 'a_reinscrire' else 'incomplete' end as etat,
             n.id as suivante_id, n.statut as suivante_statut
        from pedagogie.inscription i
        join personnes.eleve e on e.id = i.eleve_id and e.deleted_at is null and e.statut <> 'archive'
        left join pedagogie.cursus cu on cu.id = i.cursus_id
        left join socle.site s on s.id = i.site_id
        left join pedagogie.inscription n on n.eleve_id = i.eleve_id and n.annee_scolaire_id = ${vers}
       where i.annee_scolaire_id = ${depuis} and i.statut in ('inscrit', 'reinscrit')
         and (i.date_sortie is null or i.date_sortie > current_date)
       order by eleve`);
    return rows;
  }
}
