import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, observeActif, ObserveInstrument } from './app.module.js';
import { configurerApplication } from './configurer-application.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, observeActif ? { instrument: ObserveInstrument } : {});
  configurerApplication(app);

  // Documentation OpenAPI : UI sur /docs, JSON sur /docs-json (désactivée en production).
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('API scolarité')
      .setDescription('API multi-établissement (PostgreSQL + RLS), authentification par session')
      .setVersion('0.1.0')
      .build();
    SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config));
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`API prête : http://localhost:${port}`);
}
await bootstrap();
