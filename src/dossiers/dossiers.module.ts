import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { DossiersController } from './dossiers.controller.js';
import { DossiersService } from './dossiers.service.js';

@Module({
  imports: [DbModule],
  controllers: [DossiersController],
  providers: [DossiersService],
})
export class DossiersModule {}
