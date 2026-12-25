import { Module } from '@nestjs/common';
import { CalendrierModule } from '../calendrier/calendrier.module.js';
import { DbModule } from '../db/db.module.js';
import { GestionModule } from '../gestion/gestion.module.js';
import { FichesController } from './fiches.controller.js';
import { FichesService } from './fiches.service.js';

@Module({
  imports: [DbModule, GestionModule, CalendrierModule],
  controllers: [FichesController],
  providers: [FichesService],
})
export class FichesModule {}
