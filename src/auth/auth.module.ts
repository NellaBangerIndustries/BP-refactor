import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { CourrielsModule } from '../mail/courriels.module.js';
import { AuthController } from './auth.controller.js';
import { ComptesService } from './comptes.service.js';
import { IdentifiantsService } from './identifiants.service.js';
import { JetonsService } from './jetons.service.js';
import { LimiteurConnexion } from './limiteur-connexion.js';
import { SessionAuth } from './session-auth.provider.js';
import { PgSessionStore } from './session.store.js';

// PasswordHasher, SignInService… viennent d'AuthenticationModule (global, dans AppModule).
@Module({
  imports: [DbModule, CourrielsModule],
  controllers: [AuthController],
  providers: [PgSessionStore, SessionAuth, ComptesService, JetonsService, IdentifiantsService, LimiteurConnexion],
  exports: [ComptesService, IdentifiantsService],
})
export class AuthModule {}
