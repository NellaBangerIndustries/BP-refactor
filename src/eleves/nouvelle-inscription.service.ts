import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { simple } from '../commun/texte-sql.js';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';
import { estAdulte } from '../tarifs/calcul.js';
import { CoursEleveService } from './cours-eleve.service.js';
import type { NouvelleInscription, Personne } from './nouvelle-inscription.schema.js';

export interface PersonneConnue extends Record<string, unknown> {
  id: string; nom: string; prenom: string; naissance: string | null; profil: string | null;
  foyers: { id: string; libelle: string }[];
}

/**
 * Inscription d'un élève en un seul formulaire : personne, famille, adresse, inscription à l'année
 * et cours. Tout est enregistré ensemble, ou rien : une erreur ne laisse pas de fiche abandonnée.
 */
@Injectable()
export class NouvelleInscriptionService {
  constructor(private readonly orgDb: OrganisationDb, private readonly cours: CoursEleveService) {}

  /** Ce que le formulaire propose : années ouvertes, sites, cursus, et cours de l'année choisie. */
  preparer(ctx: ContexteOrganisation, anneeDemandee?: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: annees } = await tx.execute<{ id: string; libelle: string }>(sql`
        select id, libelle from socle.annee_scolaire where etat <> 'cloturee' order by (etat = 'en_cours') desc, date_debut`);
      const annee = anneeDemandee ? annees.find((a) => a.id === anneeDemandee) : annees[0];
      if (anneeDemandee && !annee) throw new NotFoundException('Année scolaire introuvable ou clôturée.');
      const { rows: sites } = await tx.execute(sql`select id, nom as libelle from socle.site where actif and deleted_at is null order by nom`);
      const { rows: cursus } = await tx.execute(sql`select id, libelle from pedagogie.cursus where actif order by libelle`);
      const { rows: [jour] } = await tx.execute<{ d: string }>(sql`select current_date::text as d`);
      return { aujourdhui: jour.d, annees, annee: annee?.id ?? null, sites, cursus, cours: annee ? await this.cours.proposes(tx, annee.id, null) : [] };
    });
  }

  /** Une personne déjà enregistrée, avec ses familles : pour reprendre une fiche abandonnée. */
  personne(ctx: ContexteOrganisation, id: string) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const [personne] = await this.personnes(tx, sql`p.id = ${id}`);
      if (!personne) throw new NotFoundException('Personne introuvable.');
      return personne;
    });
  }

  /** Personnes déjà enregistrées sous ce nom, sauf si les deux dates de naissance diffèrent. */
  homonymes(ctx: ContexteOrganisation, nom: string, prenom: string, naissance?: string) {
    return this.orgDb.withOrganisation(ctx, (tx) => this.memeNom(tx, nom, prenom, naissance));
  }

  inscrire(ctx: ContexteOrganisation, demande: NouvelleInscription) {
    return this.orgDb.withOrganisation(ctx, async (tx) => {
      const { rows: [annee] } = await tx.execute<{ libelle: string; debut: string; etat: string }>(sql`
        select libelle, date_debut::text as debut, etat from socle.annee_scolaire where id = ${demande.anneeId}`);
      if (!annee) throw new NotFoundException('Année scolaire introuvable.');
      if (annee.etat === 'cloturee') throw new ConflictException('Cette année scolaire est clôturée.');
      await this.verifierHomonymes(tx, demande);

      const eleve = await this.enregistrerPersonne(tx, ctx, demande.eleve);
      const naissance = eleve.naissance;
      if (!naissance) throw new BadRequestException('Indiquez la date de naissance de l’élève.');
      const { rows: [jour] } = await tx.execute<{ d: string }>(sql`select current_date::text as d`);
      const majeur = estAdulte(naissance, jour.d, jour.d);
      const foyerId = await this.famille(tx, ctx, demande, eleve, majeur);

      // Une fiche élève supprimée ou archivée reprend du service : son numéro et son historique restent.
      const premiere = demande.dateInscription > annee.debut ? demande.dateInscription : annee.debut;
      const { rows: [fiche] } = await tx.execute<{ id: string }>(sql`
        insert into personnes.eleve (organisation_id, personne_id, site_id, date_premiere_inscription)
        values (${ctx.organisationId}, ${eleve.id}, ${demande.siteId}, ${premiere}::date)
        on conflict (organisation_id, personne_id) do update
          set deleted_at = null, statut = 'actif', site_id = coalesce(eleve.site_id, excluded.site_id)
        returning id`);
      const { rows: [inscription] } = await tx.execute<{ id: string }>(sql`
        insert into pedagogie.inscription (organisation_id, eleve_id, annee_scolaire_id, foyer_id, cursus_id, site_id, date_inscription, statut)
        values (${ctx.organisationId}, ${fiche.id}, ${demande.anneeId}, ${foyerId}, ${demande.cursusId}, ${demande.siteId}, ${demande.dateInscription}::date,
                case when exists (select 1 from pedagogie.inscription i where i.eleve_id = ${fiche.id}) then 'reinscrit' else 'inscrit' end)
        on conflict (eleve_id, annee_scolaire_id) do nothing
        returning id`);
      if (!inscription) throw new ConflictException(`${eleve.nom} a déjà une inscription pour ${annee.libelle}. Ajoutez ses cours depuis sa fiche élève.`);

      // Toujours dans le même ordre : deux inscriptions simultanées aux mêmes cours ne se bloquent pas l'une l'autre.
      const conflits = new Set<string>();
      for (const c of [...demande.cours].sort((a, b) => a.id.localeCompare(b.id))) {
        const { rows: [bonne] } = await tx.execute(sql`select 1 from pedagogie.cours where id = ${c.id} and annee_scolaire_id = ${demande.anneeId}`);
        if (!bonne) throw new BadRequestException(`Un des cours choisis n’est pas de l’année ${annee.libelle}.`);
        const ajout = await this.cours.ajouterDans(tx, ctx, fiche.id, c.id, c.depasser);
        ajout.conflits.forEach((x) => conflits.add(x));
      }
      return { eleveId: fiche.id, inscriptionId: inscription.id, foyerId, nom: eleve.nom, annee: annee.libelle, cours: demande.cours.length, conflits: [...conflits] };
    });
  }

  /** Famille existante : l'élève y est ajouté. Sinon elle est créée avec ses responsables. */
  private async famille(tx: Tx, ctx: ContexteOrganisation, demande: NouvelleInscription, eleve: { id: string; nomSeul: string }, majeur: boolean) {
    const { famille } = demande;
    if ('id' in famille) {
      // Verrouillée : la famille ne peut pas être supprimée pendant l'inscription.
      const { rows } = await tx.execute(sql`select 1 from personnes.foyer where id = ${famille.id} and deleted_at is null for key share`);
      if (!rows.length) throw new NotFoundException('Famille introuvable.');
      await this.ajouterMembre(tx, ctx, famille.id, eleve.id, { role: famille.role });
      return famille.id;
    }
    if (!majeur && !famille.responsables.length) throw new BadRequestException('L’élève est mineur : indiquez au moins un responsable.');
    const responsables = [];
    for (const r of famille.responsables) responsables.push({ ...r, ...(await this.enregistrerPersonne(tx, ctx, r.personne, r.adresse)) });
    const ids = [eleve.id, ...responsables.map((r) => r.id)];
    if (new Set(ids).size !== ids.length) throw new BadRequestException('La même personne est indiquée deux fois.');

    const noms = [...new Set((responsables.length ? responsables : [eleve]).map((r) => r.nomSeul.toUpperCase()))];
    const { rows: [foyer] } = await tx.execute<{ id: string }>(sql`
      insert into personnes.foyer (organisation_id, libelle, adresse_ligne1, adresse_ligne2, code_postal, ville, commune_id)
      values (${ctx.organisationId}, ${`Famille ${noms.join(' – ')}`}, ${famille.adresse.ligne1}, ${famille.adresse.ligne2}, ${famille.adresse.codePostal}, ${famille.adresse.ville}, ${famille.communeId})
      returning id`);
    // Un adulte qui s'inscrit seul est son propre responsable : il paie et reçoit le courrier.
    if (!responsables.length) await this.ajouterMembre(tx, ctx, foyer.id, eleve.id, { role: 'responsable_1', payeur: true, courrier: true });
    else await this.ajouterMembre(tx, ctx, foyer.id, eleve.id, { role: 'enfant' });
    for (const [i, r] of responsables.entries()) {
      const payeur = i === (famille.payeur < responsables.length ? famille.payeur : 0);
      // Parents à deux adresses : chacun reçoit le courrier. Sinon, un seul exemplaire par famille.
      await this.ajouterMembre(tx, ctx, foyer.id, r.id, { role: `responsable_${i + 1}`, lien: r.lien, payeur, courrier: payeur || Boolean(r.adresse) });
    }
    return foyer.id;
  }

  private ajouterMembre(tx: Tx, ctx: ContexteOrganisation, foyerId: string, personneId: string, m: { role: string; lien?: string | null; payeur?: boolean; courrier?: boolean }) {
    return tx.execute(sql`
      insert into personnes.membre_foyer (organisation_id, foyer_id, personne_id, role, lien_parente, payeur, destinataire_courrier)
      values (${ctx.organisationId}, ${foyerId}, ${personneId}, ${m.role}, ${m.lien ?? null}, ${m.payeur ?? false}, ${m.courrier ?? false})
      on conflict (foyer_id, personne_id) do nothing`);
  }

  /** Crée la personne, ou reprend celle qui existe : rien n'y est écrasé, seuls les champs vides sont complétés. */
  private async enregistrerPersonne(tx: Tx, ctx: ContexteOrganisation, p: Personne, adresse?: { ligne1: string | null; ligne2: string | null; codePostal: string | null; ville: string | null } | null) {
    const retour = sql`id, concat_ws(' ', prenom, nom) as nom, nom as "nomSeul", date_naissance::text as naissance`;
    type Retour = { id: string; nom: string; nomSeul: string; naissance: string | null };
    if ('id' in p) {
      const { rows: [connue] } = await tx.execute<Retour>(sql`
        update personnes.personne
           set date_naissance = coalesce(date_naissance, ${p.naissance}::date), email = coalesce(email, ${p.email}), telephone_mobile = coalesce(telephone_mobile, ${p.telephone})
         where id = ${p.id} and deleted_at is null returning ${retour}`);
      if (!connue) throw new NotFoundException('Une des personnes choisies est introuvable.');
      return connue;
    }
    const { rows: [creee] } = await tx.execute<Retour>(sql`
      insert into personnes.personne (organisation_id, nom, prenom, civilite, sexe, date_naissance, email, telephone_mobile, adresse_ligne1, adresse_ligne2, code_postal, ville)
      values (${ctx.organisationId}, ${p.nom}, ${p.prenom}, ${p.civilite}, ${p.sexe}, ${p.naissance}::date, ${p.email}, ${p.telephone},
              ${adresse?.ligne1 ?? null}, ${adresse?.ligne2 ?? null}, ${adresse?.codePostal ?? null}, ${adresse?.ville ?? null})
      returning ${retour}`);
    return creee;
  }

  /** Refuse (409 « homonyme ») tant que l'utilisateur n'a pas dit si c'est la même personne ou non. */
  private async verifierHomonymes(tx: Tx, demande: NouvelleInscription) {
    const saisies: [string, Personne][] = [['eleve', demande.eleve]];
    if ('responsables' in demande.famille) demande.famille.responsables.forEach((r, i) => saisies.push([`responsable_${i + 1}`, r.personne]));
    const homonymes: { champ: string; personnes: PersonneConnue[] }[] = [];
    for (const [champ, p] of saisies) {
      if ('id' in p || p.homonyme) continue;
      const personnes = await this.memeNom(tx, p.nom, p.prenom, p.naissance ?? undefined);
      if (personnes.length) homonymes.push({ champ, personnes });
    }
    if (homonymes.length) {
      throw new ConflictException({ statusCode: 409, code: 'homonyme', message: 'Une personne du même nom existe déjà : dites s’il s’agit d’elle.', homonymes });
    }
  }

  private memeNom(tx: Tx, nom: string, prenom: string, naissance?: string) {
    const texte = (a: SQL, b: SQL) => simple(sql`concat_ws(' ', ${a}, ${b})`);
    return this.personnes(tx, sql`${texte(sql`p.nom`, sql`p.prenom`)} in (${texte(sql`${nom}::text`, sql`${prenom}::text`)}, ${texte(sql`${prenom}::text`, sql`${nom}::text`)})
      and (${naissance ?? null}::date is null or p.date_naissance is null or p.date_naissance = ${naissance ?? null}::date)`);
  }

  private async personnes(tx: Tx, condition: SQL) {
    const { rows } = await tx.execute<PersonneConnue>(sql`
      select p.id, p.nom, p.prenom, p.date_naissance::text as naissance,
             case when exists (select 1 from personnes.eleve e where e.personne_id = p.id and e.deleted_at is null) then 'élève'
                  when exists (select 1 from personnes.enseignant e where e.personne_id = p.id and e.deleted_at is null) then 'enseignant' end as profil,
             coalesce((select json_agg(json_build_object('id', f.id, 'libelle', f.libelle) order by f.libelle)
                         from personnes.membre_foyer m join personnes.foyer f on f.id = m.foyer_id and f.deleted_at is null
                        where m.personne_id = p.id), '[]'::json) as foyers
        from personnes.personne p
       where p.deleted_at is null and ${condition}
       order by p.nom, p.prenom, p.date_naissance limit 5`);
    return rows;
  }
}
