import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { CalendrierController } from './calendrier.controller.js';
import { CalendrierScolaireService } from './calendrier-scolaire.service.js';
import { CalendrierService } from './calendrier.service.js';

@Module({
  imports: [DbModule],
  controllers: [CalendrierController],
  providers: [CalendrierScolaireService, CalendrierService],
  exports: [CalendrierService],
})
export class CalendrierModule {}
