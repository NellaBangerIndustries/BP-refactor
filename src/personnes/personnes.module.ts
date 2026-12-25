import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { PersonnesController } from './personnes.controller.js';

@Module({
  imports: [DbModule],
  controllers: [PersonnesController],
})
export class PersonnesModule {}
