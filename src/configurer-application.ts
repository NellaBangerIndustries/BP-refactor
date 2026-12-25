import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { join } from 'node:path';
import { servirPages } from './pages.js';

const RACINE = join(import.meta.dirname, '..');

/** Réglages communs à main.ts et aux tests e2e, pour tester l'application telle qu'elle tourne. */
export function configurerApplication(app: NestExpressApplication): NestExpressApplication {
  app.setGlobalPrefix('api');
  // Adresse IP réelle derrière les proxys : sinon la limite de connexion serait commune à tous les visiteurs.
  app.set('trust proxy', app.get(ConfigService).get<number>('TRUST_PROXY') ?? 0);
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  // Refuse les écritures (POST, PUT, PATCH, DELETE) venant d'un autre site.
  app.enableCsrfProtection();
  // En-têtes de sécurité, dont une Content-Security-Policy stricte. En local, pas de redirection vers HTTPS.
  app.useSecurityHeaders(
    process.env.NODE_ENV === 'production'
      ? {}
      : { contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } }, strictTransportSecurity: false },
  );
  // Données personnelles : ni le navigateur ni un proxy ne gardent les réponses de l'API.
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(servirPages(join(RACINE, 'pages')));
  app.useStaticAssets(join(RACINE, 'public'));
  return app;
}
