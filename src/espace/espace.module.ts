import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { EspaceController } from './espace.controller.js';
import { EspaceService } from './espace.service.js';

@Module({
  imports: [DbModule],
  controllers: [EspaceController],
  providers: [EspaceService],
  exports: [EspaceService],
})
export class EspaceModule {}
