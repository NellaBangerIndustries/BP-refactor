import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { PlanningSallesService } from './planning-salles.service.js';
import { PlanningsController } from './plannings.controller.js';

@Module({
  imports: [DbModule],
  controllers: [PlanningsController],
  providers: [PlanningSallesService],
})
export class PlanningsModule {}
