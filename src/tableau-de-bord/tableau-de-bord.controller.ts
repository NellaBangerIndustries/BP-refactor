import { Controller, ForbiddenException, Get } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { sql } from 'drizzle-orm';
import { Connecte, contexte } from '../auth/acces.policy.js';
import { aLaPermission, type Compte, estPersonnel } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';
import { lireRappels, lireReglages } from '../materiel/rappels.js';

/** Chiffres et séances du jour pour l'accueil : chaque bloc suit les droits du compte (null = pas d'accès). */
@Controller('tableau-de-bord')
export class TableauDeBordController {
  constructor(private readonly orgDb: OrganisationDb) {}

  @Connecte()
  @Get()
  lire(@CurrentUser() compte: Compte) {
    if (!estPersonnel(compte)) throw new ForbiddenException('Réservé au personnel de l’établissement.');
    const peut = (code: string) => aLaPermission(compte, code);
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const { rows } = await tx.execute<Record<'eleves' | 'enseignants' | 'cours' | 'prets' | 'emprunts', number | null>>(sql`
        select case when ${peut('personnes.lire')} then (select count(*)::int from personnes.eleve where deleted_at is null) end as eleves,
               case when ${peut('personnes.lire')} then (select count(*)::int from personnes.enseignant where deleted_at is null) end as enseignants,
               (select count(*)::int from pedagogie.cours c join socle.annee_scolaire a on a.id = c.annee_scolaire_id
                 where c.deleted_at is null and current_date between a.date_debut and a.date_fin) as cours,
               case when ${peut('materiel.gerer')} then
                 (select count(*)::int from ressources.pret where date_retour is null and date_fin_prevue < current_date) end as prets,
               case when ${peut('mediatheque.gerer')} then
                 (select count(*)::int from ressources.emprunt_media where date_retour is null and date_retour_prevue < current_date) end as emprunts`);
      const seances = await tx.execute(sql`
        select s.id, to_char(s.debut, 'HH24:MI') as debut, to_char(s.fin, 'HH24:MI') as fin, s.statut,
               coalesce(s.libelle, c.libelle, cl.libelle, s.type) as titre, sa.nom as salle,
               nullif(trim(concat_ws(' ', p.prenom, p.nom)), '') as enseignant,
               case when c.id is not null then
                 (select count(*)::int from pedagogie.inscription_cours ic
                   where ic.cours_id = c.id and (ic.date_sortie is null or ic.date_sortie > current_date)) end as inscrits
          from pedagogie.seance s
          left join pedagogie.cours c on c.id = s.cours_id
          left join pedagogie.classe cl on cl.id = c.classe_id
          left join personnes.enseignant en on en.id = coalesce(s.enseignant_id, c.enseignant_id)
          left join personnes.personne p on p.id = en.personne_id
          left join ressources.salle sa on sa.id = coalesce(s.salle_id, c.salle_id)
         where s.debut >= current_date and s.debut < current_date + 1
         order by s.debut, titre limit 12`);
      const rappels = peut('materiel.gerer') ? (await lireRappels(tx, await lireReglages(tx))).length : null;
      return { chiffres: { ...rows[0], rappels }, seances: seances.rows };
    });
  }
}
