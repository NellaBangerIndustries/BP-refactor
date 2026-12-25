import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { GestionController } from './gestion.controller.js';
import { GestionService } from './gestion.service.js';

@Module({
  imports: [DbModule],
  controllers: [GestionController],
  providers: [GestionService],
  exports: [GestionService],
})
export class GestionModule {}
