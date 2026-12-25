import { PasswordHasher } from '@nestjs/authentication';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import type pg from 'pg';
import request, { type Response } from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configurerApplication } from '../src/configurer-application.js';

/**
 * L'application configurée comme en vrai (préfixe /api, validation, CSRF, pages).
 * `remplacer` permet de substituer un service, ex. un service externe par un faux.
 */
export async function creerApplication(
  remplacer: (builder: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
): Promise<NestExpressApplication> {
  const moduleRef = await remplacer(Test.createTestingModule({ imports: [AppModule] })).compile();
  const app = configurerApplication(moduleRef.createNestApplication<NestExpressApplication>());
  await app.init();
  return app;
}

/** Super administrateur créé hors API (comme pnpm admin:creer), avec un hachage rapide pour les tests. */
export async function creerSuperAdmin(owner: pg.Client, email: string, motDePasse: string): Promise<void> {
  await owner.query('insert into authentification.super_administrateur (email, nom, mot_de_passe_hash) values ($1, $2, $3)', [
    email,
    'SA test',
    await new PasswordHasher({ logN: 10 }).hash(motDePasse),
  ]);
}

/** Un navigateur : garde le cookie de session entre les requêtes. */
export class Navigateur {
  private cookie: string | null = null;
  constructor(private readonly app: NestExpressApplication) {}

  async envoyer(
    methode: 'get' | 'post' | 'patch' | 'delete',
    chemin: string,
    corps?: object,
    entetes: Record<string, string> = {},
  ): Promise<Response> {
    let req = request(this.app.getHttpServer())[methode](chemin);
    if (this.cookie) req = req.set('Cookie', this.cookie);
    for (const [nom, valeur] of Object.entries(entetes)) req = req.set(nom, valeur);
    const res = corps ? await req.send(corps) : await req;
    const nouveau = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.includes('sid='));
    if (nouveau) this.cookie = nouveau.split(';')[0];
    return res;
  }

  connexion(email: string, motDePasse: string, espace?: string): Promise<Response> {
    return this.envoyer('post', '/api/auth/connexion', { email, motDePasse, espace });
  }
}
