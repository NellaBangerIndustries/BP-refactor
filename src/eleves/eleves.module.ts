import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { CoursEleveController, PlacesCoursController } from './cours-eleve.controller.js';
import { CoursEleveService } from './cours-eleve.service.js';
import { ReinscriptionController } from './reinscription.controller.js';
import { ReinscriptionService } from './reinscription.service.js';

@Module({
  imports: [DbModule],
  controllers: [CoursEleveController, PlacesCoursController, ReinscriptionController],
  providers: [CoursEleveService, ReinscriptionService],
})
export class ElevesModule {}
