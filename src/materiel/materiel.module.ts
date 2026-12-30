import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { CourrielsModule } from '../mail/courriels.module.js';
import { EnvoiRappelsService } from './envoi-rappels.service.js';
import { RappelsController } from './rappels.controller.js';

@Module({ imports: [DbModule, CourrielsModule], controllers: [RappelsController], providers: [EnvoiRappelsService] })
export class MaterielModule {}
