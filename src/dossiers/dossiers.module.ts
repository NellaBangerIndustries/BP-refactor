import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { TarifsModule } from '../tarifs/tarifs.module.js';
import { DossiersController } from './dossiers.controller.js';
import { DossiersService } from './dossiers.service.js';

@Module({
  imports: [DbModule, TarifsModule],
  controllers: [DossiersController],
  providers: [DossiersService],
})
export class DossiersModule {}
