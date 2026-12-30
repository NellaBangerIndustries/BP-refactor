import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { TarifsController } from './tarifs.controller.js';
import { TarifsService } from './tarifs.service.js';

@Module({
  imports: [DbModule],
  controllers: [TarifsController],
  providers: [TarifsService],
  exports: [TarifsService],
})
export class TarifsModule {}
