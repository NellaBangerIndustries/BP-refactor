import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { contientLesMots } from '../commun/texte-sql.js';
import { OrganisationDb } from '../db/organisation-db.service.js';

const TexteSchema = z.string().trim().min(2).max(100);
const MAX = 8;

/** Recherche de l'accueil : personnes et familles, quel que soit l'ordre du nom et du prénom. */
@Controller('recherche')
export class RechercheController {
  constructor(private readonly orgDb: OrganisationDb) {}

  @Permission('personnes.lire')
  @Get()
  chercher(@CurrentUser() compte: Compte, @Query('q', { schema: TexteSchema }) q: string) {
    const contient = (texte: SQL) => contientLesMots(texte, q);
    return this.orgDb.withOrganisation(contexte(compte), async (tx) => {
      const { rows } = await tx.execute(sql`
        select type, id, nom, detail from (
          select case when e.id is not null then 'eleve' when en.id is not null then 'enseignant' when pe.id is not null then 'personnel' else 'personne' end as type,
                 coalesce(e.id, en.id, pe.id, p.id) as id, concat_ws(' ', p.nom, p.prenom) as nom,
                 case when e.id is not null then coalesce('né(e) le ' || to_char(p.date_naissance, 'DD/MM/YYYY'), 'n° ' || e.numero_eleve)
                      when pe.id is not null and en.id is null then pe.fonction else coalesce((select 'parent · ' || string_agg(distinct f.libelle, ', ') from personnes.membre_foyer m join personnes.foyer f on f.id = m.foyer_id and f.deleted_at is null
                                     where m.personne_id = p.id and m.role in ('responsable_1', 'responsable_2')), p.ville) end as detail
            from personnes.personne p
            left join personnes.eleve e on e.personne_id = p.id and e.deleted_at is null
            left join lateral (select x.id from personnes.enseignant x where x.personne_id = p.id and x.deleted_at is null limit 1) en on true
            left join lateral (select x.id, x.fonction from personnes.personnel x where x.personne_id = p.id order by x.date_sortie nulls first limit 1) pe on true
           where p.deleted_at is null and ${contient(sql`concat_ws(' ', p.nom, p.prenom, e.numero_eleve)`)}
          union all
          select 'foyer', f.id, f.libelle, f.ville from personnes.foyer f where f.deleted_at is null and ${contient(sql`f.libelle`)}
        ) r order by nom, type, id limit ${MAX}`);
      return rows;
    });
  }
}
