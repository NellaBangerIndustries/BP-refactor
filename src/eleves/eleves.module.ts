import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { CoursEleveController, PlacesCoursController } from './cours-eleve.controller.js';
import { CoursEleveService } from './cours-eleve.service.js';
import { FichesAbandonneesController } from './fiches-abandonnees.controller.js';
import { NouvelleInscriptionController } from './nouvelle-inscription.controller.js';
import { NouvelleInscriptionService } from './nouvelle-inscription.service.js';
import { ReinscriptionController } from './reinscription.controller.js';
import { ReinscriptionService } from './reinscription.service.js';

@Module({
  imports: [DbModule],
  controllers: [CoursEleveController, PlacesCoursController, ReinscriptionController, NouvelleInscriptionController, FichesAbandonneesController],
  providers: [CoursEleveService, ReinscriptionService, NouvelleInscriptionService],
})
export class ElevesModule {}
