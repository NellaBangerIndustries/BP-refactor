import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { StatistiquesController } from './statistiques.controller.js';
import { StatistiquesService } from './statistiques.service.js';

@Module({
  imports: [DbModule],
  controllers: [StatistiquesController],
  providers: [StatistiquesService],
})
export class StatistiquesModule {}
