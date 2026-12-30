import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { AppelController } from './appel.controller.js';
import { AppelService } from './appel.service.js';
import { SeancesAnneeService } from './seances-annee.service.js';

@Module({
  imports: [DbModule],
  controllers: [AppelController],
  providers: [AppelService, SeancesAnneeService],
})
export class AppelModule {}
