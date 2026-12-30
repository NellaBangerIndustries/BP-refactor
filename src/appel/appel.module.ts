import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { CourrielsModule } from '../mail/courriels.module.js';
import { AppelController } from './appel.controller.js';
import { AppelService } from './appel.service.js';
import { SeancesAnneeService } from './seances-annee.service.js';
import { ValidationAbsencesService } from './validation-absences.service.js';

@Module({
  imports: [DbModule, CourrielsModule],
  controllers: [AppelController],
  providers: [AppelService, SeancesAnneeService, ValidationAbsencesService],
})
export class AppelModule {}
