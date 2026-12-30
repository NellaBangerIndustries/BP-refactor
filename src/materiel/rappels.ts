import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/organisation-db.service.js';

/** Combien de temps avant l'échéance prévenir ; « jamais » = pas de rappel. Valeurs écrites ici, jamais reçues telles quelles en SQL. */
const DELAIS = { '1_semaine': '7 days', '2_semaines': '14 days', '1_mois': '1 month', '2_mois': '2 months', '3_mois': '3 months', jamais: null } as const;
const DelaiSchema = z.enum(Object.keys(DELAIS) as [keyof typeof DELAIS, ...(keyof typeof DELAIS)[]]);
const OuiNonSchema = z.enum(['oui', 'non']);
export const ReglagesSchema = z.object({
  entretien: DelaiSchema, intervention: DelaiSchema, pret: DelaiSchema, location: DelaiSchema,
  email_secretariat: OuiNonSchema, email_emprunteur: OuiNonSchema,
}).strict();
export type Reglages = z.infer<typeof ReglagesSchema>;
type TypeRappel = 'entretien' | 'intervention' | 'pret' | 'location';
const PAR_DEFAUT: Reglages = { entretien: '1_mois', intervention: '1_mois', pret: '1_mois', location: '1_mois', email_secretariat: 'oui', email_emprunteur: 'oui' };

export interface Rappel extends Record<string, unknown> {
  type: TypeRappel;
  id: string;
  /** Le matériel ou la salle. */
  objet: string;
  detail: string | null;
  echeance: string;
  /** Jours restants ; négatif = en retard. */
  jours: number;
}

/** Réglage de l'établissement (`socle.organisation.parametres`) ; un mois tant que rien n'est réglé. */
export async function lireReglages(tx: Tx): Promise<Reglages> {
  const { rows } = await tx.execute<{ reglages: object | null }>(sql`
    select parametres -> 'rappels_materiel' as reglages from socle.organisation where id = socle.organisation_courante()`);
  return ReglagesSchema.catch(PAR_DEFAUT).parse({ ...PAR_DEFAUT, ...rows[0]?.reglages });
}

/**
 * Ce qui arrive à échéance dans le délai choisi, ou l'a dépassée : entretiens non réalisés, prêts et
 * locations non rendus. Une intervention n'a pas d'état « faite » : seules celles à venir sont rappelées.
 */
export async function lireRappels(tx: Tx, reglages: Reglages): Promise<Rappel[]> {
  // Sans délai (NULL), la comparaison n'est jamais vraie : aucun rappel de ce type.
  const limite = (type: TypeRappel) => sql`(current_date + ${DELAIS[reglages[type]]}::interval)::date`;
  const { rows } = await tx.execute<Rappel>(sql`
    select r.type, r.id, coalesce(m.libelle || coalesce(' (n° ' || m.numero_inventaire || ')', ''), 'Salle ' || s.nom) as objet,
           r.detail, r.echeance::text as echeance, r.echeance - current_date as jours
      from (
        select 'entretien' as type, id, materiel_id, salle_id, libelle as detail, date_prevue as echeance
          from ressources.maintenance where not realisee and date_prevue <= ${limite('entretien')}
        union all
        select 'intervention', id, materiel_id, salle_id, description, date_intervention
          from ressources.prestation where date_intervention between current_date and ${limite('intervention')}
        union all
        select p.type, p.id, p.materiel_id, p.salle_id, trim(concat_ws(' ', e.prenom, e.nom)), p.date_fin_prevue
          from ressources.pret p join personnes.personne e on e.id = p.emprunteur_id
         where p.date_retour is null
           and p.date_fin_prevue <= case p.type when 'location' then ${limite('location')} else ${limite('pret')} end
      ) r
      left join ressources.materiel m on m.id = r.materiel_id
      left join ressources.salle s on s.id = r.salle_id
     where r.type in ('pret', 'location') or (m.deleted_at is null and s.deleted_at is null)
     order by r.echeance, objet, r.id`);
  return rows;
}
