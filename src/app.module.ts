import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { DrizzleModule } from '@nestjs/drizzle';
import { createObserveModule } from '@nestjs/observe';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { drizzle } from 'drizzle-orm/node-postgres';
import { AccesPolicy } from './auth/acces.policy.js';
import { AuthModule } from './auth/auth.module.js';
import { AppelModule } from './appel/appel.module.js';
import { AuditModule } from './audit/audit.module.js';
import { validerConfiguration } from './configuration.js';
import { DbModule } from './db/db.module.js';
import { ErreursBaseFilter } from './erreurs-base.filter.js';
import { CalendrierModule } from './calendrier/calendrier.module.js';
import { CommunesModule } from './communes/communes.module.js';
import { DossiersModule } from './dossiers/dossiers.module.js';
import { ElevesModule } from './eleves/eleves.module.js';
import { EspaceModule } from './espace/espace.module.js';
import { FichesModule } from './fiches/fiches.module.js';
import { GestionModule } from './gestion/gestion.module.js';
import { MaterielModule } from './materiel/materiel.module.js';
import { OrganisationsModule } from './organisations/organisations.module.js';
import { PersonnesModule } from './personnes/personnes.module.js';
import { PlanningsModule } from './plannings/plannings.module.js';
import { ProfilModule } from './profil/profil.module.js';
import { RechercheModule } from './recherche/recherche.module.js';
import { SanteController } from './sante.controller.js';
import { TableauDeBordController } from './tableau-de-bord/tableau-de-bord.controller.js';
import { StatistiquesModule } from './statistiques/statistiques.module.js';
import { TarifsModule } from './tarifs/tarifs.module.js';
import { UtilisateursModule } from './utilisateurs/utilisateurs.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

const { OBSERVE_APP_KEY: appKey, OBSERVE_APP_SECRET: appSecret } = process.env;
/** Service externe de suivi : chargé seulement si l'établissement l'a relié (RGPD : pas d'envoi par défaut). */
export const observeActif = Boolean(appKey && appSecret);

@Module({
  imports: [
    ...(observeActif ? [ObserveModule.forRoot({ appKey: appKey!, appSecret: appSecret!, serviceId: 'api' })] : []),
    ConfigModule.forRoot({ isGlobal: true, validate: validerConfiguration }),
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        drizzle,
        // Rôle api (hérite de scolarite_app) : soumis à la RLS. Jamais le propriétaire ni postgres ici.
        connection: config.getOrThrow<string>('DATABASE_URL'),
      }),
    }),
    // Toute route exige une session, sauf @Public(). Sessions stockées en base (PgSessionStore).
    AuthenticationModule.forRoot({
      session: { absoluteTtl: '12h', idleTtl: '2h' },
    }),
    // À importer après AuthenticationModule. Toute route sans exigence (@Can, @Public) est refusée.
    AuthorizationModule.forRoot({ policies: [AccesPolicy] }),
    // Limite générale par adresse IP ; la connexion a sa propre limite, plus stricte. Une fiche fait
    // plusieurs demandes et toute une école partage souvent la même adresse : 300 bloquait le travail normal.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 1500 }]),
    // Tâches horaires (rappels du matériel par e-mail).
    ScheduleModule.forRoot(),
    DbModule,
    AuthModule,
    OrganisationsModule,
    PersonnesModule,
    UtilisateursModule,
    GestionModule,
    FichesModule,
    CommunesModule,
    CalendrierModule,
    DossiersModule,
    ElevesModule,
    EspaceModule,
    AppelModule,
    AuditModule,
    MaterielModule,
    PlanningsModule,
    ProfilModule,
    RechercheModule,
    StatistiquesModule,
    TarifsModule,
  ],
  controllers: [SanteController, TableauDeBordController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: ErreursBaseFilter },
  ],
})
export class AppModule {}
