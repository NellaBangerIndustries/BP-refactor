import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { CommunesController } from './communes.controller.js';
import { GeoApiService } from './geo-api.service.js';

@Module({
  imports: [DbModule],
  controllers: [CommunesController],
  providers: [GeoApiService],
})
export class CommunesModule {}
