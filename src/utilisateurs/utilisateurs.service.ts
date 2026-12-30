import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PasswordHasher, SessionService } from '@nestjs/authentication';
import { sql } from 'drizzle-orm';
import { encoderIdentifiant } from '../auth/compte.js';
import { IdentifiantsService } from '../auth/identifiants.service.js';
import { type ContexteOrganisation, OrganisationDb, type Tx } from '../db/organisation-db.service.js';

interface NouveauCompte {
  email: string;
  /** Absent : la personne reçoit une invitation et choisit elle-même son mot de passe. */
  motDePasse?: string;
}

const ROLE_ENSEIGNANT = 'enseignant';

@Injectable()
export class UtilisateursService {
  constructor(
    private readonly orgDb: OrganisationDb,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly identifiants: IdentifiantsService,
  ) {}

  async lister(ctx: ContexteOrganisation) {
    const { rows } = await this.orgDb.withOrganisation(ctx, (tx) => tx.execute(sql`
      select u.id, u.email, u.actif, u.derniere_connexion, u.mot_de_passe_hash is null as en_attente,
             coalesce(array_agg(r.code order by r.code) filter (where r.code is not null), '{}') as roles,
             trim(coalesce(p.prenom, '') || ' ' || p.nom) as personne,
             exists (select 1 from personnes.eleve e where e.personne_id = u.personne_id and e.deleted_at is null) as eleve
        from socle.utilisateur u
        left join socle.attribution_role ar on ar.utilisateur_id = u.id
        left join socle.role r on r.id = ar.role_id
        left join personnes.personne p on p.id = u.personne_id
       where u.deleted_at is null
       group by u.id, p.id
       order by u.email`));
    return rows;
  }

  async roles(ctx: ContexteOrganisation) {
    const { rows } = await this.orgDb.withOrganisation(ctx, (tx) => tx.execute(sql`
      select r.code, r.libelle,
             coalesce(array_agg(rp.permission_code order by rp.permission_code)
                      filter (where rp.permission_code is not null), '{}') as permissions
        from socle.role r
        left join socle.role_permission rp on rp.role_id = r.id
       group by r.id
       order by r.libelle`));
    return rows;
  }

  creerPersonnel(ctx: ContexteOrganisation, compte: NouveauCompte, codeRole: string) {
    return this.creer(ctx, compte, null, (tx, id) => this.attribuer(tx, ctx, id, codeRole));
  }

  /** Compte lié à la personne : c'est ce lien qui désigne les séances dont elle fait l'appel (src/appel). */
  async creerAccesEnseignant(ctx: ContexteOrganisation, compte: NouveauCompte, personneId: string) {
    const existant = await this.orgDb.withOrganisation(ctx, async (tx) => {
      const enseignant = await tx.execute(sql`select 1 from personnes.enseignant where personne_id = ${personneId} and deleted_at is null`);
      if (!enseignant.rows[0]) throw new BadRequestException('Cette personne n’a pas de fiche enseignant.');
      const { rows: [u] } = await tx.execute<{ id: string; email: string }>(sql`
        select id, email from socle.utilisateur where personne_id = ${personneId} and deleted_at is null`);
      return u ? { ...u, roles: await this.attribuer(tx, ctx, u.id, ROLE_ENSEIGNANT) } : null;
    });
    if (existant) return { ...existant, invitation: null };
    return this.creer(ctx, compte, personneId, (tx, id) => this.attribuer(tx, ctx, id, ROLE_ENSEIGNANT));
  }

  private async attribuer(tx: Tx, ctx: ContexteOrganisation, utilisateurId: string, codeRole: string): Promise<string[]> {
    const role = await tx.execute<{ id: string }>(sql`select id from socle.role where code = ${codeRole}`);
    if (!role.rows[0]) throw new BadRequestException(`Rôle inconnu : ${codeRole}`);
    await tx.execute(sql`
      insert into socle.attribution_role (organisation_id, utilisateur_id, role_id)
      values (${ctx.organisationId}, ${utilisateurId}, ${role.rows[0].id}) on conflict do nothing`);
    return [codeRole];
  }

  /** Compte sans aucun rôle, lié à la personne : il ne voit que ses propres informations (src/espace). */
  creerAccesEleve(ctx: ContexteOrganisation, compte: NouveauCompte, personneId: string) {
    return this.creer(ctx, compte, personneId, async (tx) => {
      const eleve = await tx.execute(sql`select 1 from personnes.eleve where personne_id = ${personneId} and deleted_at is null`);
      if (!eleve.rows[0]) throw new BadRequestException('Cette personne n’a pas de fiche élève.');
      return [];
    });
  }

  async compteDePersonne(ctx: ContexteOrganisation, personneId: string) {
    const { rows } = await this.orgDb.withOrganisation(ctx, (tx) => tx.execute(sql`
      select u.id, u.email, u.actif, u.derniere_connexion, u.mot_de_passe_hash is null as en_attente,
             exists (select 1 from socle.attribution_role ar where ar.utilisateur_id = u.id) as personnel,
             exists (select 1 from socle.attribution_role ar join socle.role r on r.id = ar.role_id
                      where ar.utilisateur_id = u.id and r.code = ${ROLE_ENSEIGNANT}) as enseignant
        from socle.utilisateur u
       where u.personne_id = ${personneId} and u.deleted_at is null`));
    return { compte: rows[0] ?? null };
  }

  async changerActif(ctx: ContexteOrganisation, id: string, actif: boolean): Promise<void> {
    if (!actif && id === ctx.utilisateurId) throw new BadRequestException('Vous ne pouvez pas désactiver votre propre compte.');
    const r = await this.orgDb.withOrganisation(ctx, (tx) =>
      tx.execute(sql`update socle.utilisateur set actif = ${actif} where id = ${id} and deleted_at is null`));
    if (!r.rowCount) throw new NotFoundException('Utilisateur introuvable.');
    // Sinon une session ouverte avant la désactivation redeviendrait valable à la réactivation.
    if (!actif) await this.sessions.revokeAll(encoderIdentifiant({ type: 'utilisateur', organisationId: ctx.organisationId, id }));
  }

  /** `completer` vérifie et rattache le compte dans la même transaction ; il renvoie ses rôles. */
  private async creer(ctx: ContexteOrganisation, compte: NouveauCompte, personneId: string | null, completer: (tx: Tx, id: string) => Promise<string[]>) {
    const hash = compte.motDePasse === undefined ? null : await this.hasher.hash(compte.motDePasse);
    const cree = await this.orgDb.withOrganisation(ctx, async (tx) => {
      // Index uniques : un e-mail par établissement, un compte par personne (messages-contraintes.ts).
      const { rows } = await tx.execute<{ id: string; email: string }>(sql`
        insert into socle.utilisateur (organisation_id, personne_id, email, mot_de_passe_hash)
        values (${ctx.organisationId}, ${personneId}, ${compte.email}, ${hash}) returning id, email`);
      return { ...rows[0], roles: await completer(tx, rows[0].id) };
    });
    if (hash) return { ...cree, invitation: null };
    // Le compte existe même si l'e-mail échoue : l'administration peut renvoyer le lien.
    const envoyee = await this.identifiants.inviter(ctx, cree.id).then(() => true, () => false);
    return { ...cree, invitation: envoyee ? 'envoyee' : 'echec' };
  }
}
