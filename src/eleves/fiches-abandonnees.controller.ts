import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { sql } from 'drizzle-orm';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { OrganisationDb } from '../db/organisation-db.service.js';

/**
 * Fiches commencées puis laissées : personnes rattachées à rien (elles n'apparaissent dans aucun
 * onglet), familles sans membre, élèves jamais inscrits à une année. Une fiche qui sert ailleurs
 * (compte, prêt, contact d'un partenaire, facture…) n'est pas abandonnée.
 */
@Controller('fiches-abandonnees')
export class FichesAbandonneesController {
  constructor(private readonly orgDb: OrganisationDb) {}

  @Permission('personnes.lire')
  @Get()
  lister(@CurrentUser() compte: Compte) {
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const { rows } = await tx.execute(sql`
        select type, id, personne_id, nom, naissance::text, creation::date::text as creation from (
          select 'personne' as type, p.id, p.id as personne_id, concat_ws(' ', p.nom, p.prenom) as nom, p.date_naissance as naissance, p.created_at as creation
            from personnes.personne p
           where p.deleted_at is null
             and not exists (select 1 from personnes.membre_foyer m join personnes.foyer f on f.id = m.foyer_id where m.personne_id = p.id and f.deleted_at is null)
             and not exists (select 1 from personnes.eleve x where x.personne_id = p.id and x.deleted_at is null)
             and not exists (select 1 from personnes.enseignant x where x.personne_id = p.id and x.deleted_at is null)
             and not exists (select 1 from personnes.personnel x where x.personne_id = p.id)
             and not exists (select 1 from personnes.contact x where x.personne_id = p.id)
             and not exists (select 1 from socle.utilisateur x where x.personne_id = p.id)
             and not exists (select 1 from pedagogie.preinscription x where x.personne_id = p.id)
             and not exists (select 1 from suivi.jury x where x.personne_id = p.id)
             and not exists (select 1 from ressources.pret x where x.emprunteur_id = p.id)
             and not exists (select 1 from ressources.emprunt_media x where x.emprunteur_id = p.id)
          union all
          select 'foyer', f.id, null, f.libelle, null, f.created_at
            from personnes.foyer f
           where f.deleted_at is null
             and not exists (select 1 from personnes.membre_foyer m join personnes.personne p on p.id = m.personne_id where m.foyer_id = f.id and p.deleted_at is null)
             and not exists (select 1 from pedagogie.inscription x where x.foyer_id = f.id)
             and not exists (select 1 from pedagogie.preinscription x where x.foyer_id = f.id)
             and not exists (select 1 from finance.facture x where x.foyer_id = f.id)
             and not exists (select 1 from finance.reglement x where x.foyer_id = f.id)
          union all
          select 'eleve', e.id, p.id, concat_ws(' ', p.nom, p.prenom), p.date_naissance, e.created_at
            from personnes.eleve e join personnes.personne p on p.id = e.personne_id and p.deleted_at is null
           where e.deleted_at is null and e.statut = 'actif'
             and not exists (select 1 from pedagogie.inscription x where x.eleve_id = e.id)
        ) r order by creation desc, nom, id limit 500`);
      return rows;
    });
  }
}
