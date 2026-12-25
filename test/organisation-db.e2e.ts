import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { DrizzleModule, getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbModule } from '../src/db/db.module.js';
import { OrganisationDb } from '../src/db/organisation-db.service.js';

describe('OrganisationDb (base de test)', () => {
  let moduleRef: TestingModule;
  let orgDb: OrganisationDb;
  let db: NodePgDatabase;
  const orgA = randomUUID();
  const orgB = randomUUID();

  async function creerOrganisation(id: string, nom: string) {
    await orgDb.withOrganisation({ organisationId: id }, async (tx) => {
      await tx.execute(sql`
        insert into socle.organisation (id, profil_id, nom, type_structure)
        select ${id}, id, ${nom}, 'association' from socle.profil where code = 'artistique'`);
      await tx.execute(sql`
        insert into personnes.personne (organisation_id, nom, prenom) values (${id}, ${nom}, 'Test')`);
    });
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        // Une seule connexion : on vérifie ainsi que le contexte ne reste pas sur la connexion réutilisée.
        DrizzleModule.forRoot({ drizzle, connection: { connectionString: process.env.DATABASE_URL, max: 1 } }),
        DbModule,
      ],
    }).compile();
    orgDb = moduleRef.get(OrganisationDb);
    db = moduleRef.get<NodePgDatabase>(getDrizzleToken());
    await creerOrganisation(orgA, 'Org A');
    await creerOrganisation(orgB, 'Org B');
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  it("ne montre que les données de l'établissement courant", async () => {
    const { rows } = await orgDb.withOrganisation({ organisationId: orgA }, (tx) =>
      tx.execute<{ nom: string }>(sql`select nom from personnes.personne`),
    );
    expect(rows.map((r) => r.nom)).toEqual(['Org A']);
  });

  it("refuse d'écrire chez un autre établissement", async () => {
    await expect(
      orgDb.withOrganisation({ organisationId: orgA }, (tx) =>
        tx.execute(sql`insert into personnes.personne (organisation_id, nom, prenom) values (${orgB}, 'Intrus', 'X')`),
      ),
    ).rejects.toThrow();
  });

  it("ne laisse pas le contexte sur la connexion après la transaction", async () => {
    await orgDb.withOrganisation({ organisationId: orgA }, async () => undefined);
    const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from personnes.personne`);
    expect(rows[0].n).toBe(0);
  });

  it("inscrit l'utilisateur dans le journal d'audit", async () => {
    const utilisateurId = randomUUID();
    const { rows } = await orgDb.withOrganisation({ organisationId: orgA, utilisateurId }, async (tx) => {
      await tx.execute(sql`update personnes.personne set prenom = 'Modifié' where nom = 'Org A'`);
      return tx.execute<{ utilisateur_id: string }>(sql`
        select utilisateur_id from audit.journal_audit
         where schema_table = 'personnes.personne' and operation = 'UPDATE'`);
    });
    expect(rows.map((r) => r.utilisateur_id)).toEqual([utilisateurId]);
  });

  it('rejette un identifiant qui n’est pas un UUID, sans toucher la base', async () => {
    const fn = vi.fn();
    await expect(orgDb.withOrganisation({ organisationId: "x' or 1=1" }, fn)).rejects.toThrow('UUID');
    expect(fn).not.toHaveBeenCalled();
  });
});
