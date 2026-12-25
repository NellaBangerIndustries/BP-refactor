import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { OrganisationsController } from './organisations.controller.js';

@Module({
  imports: [DbModule],
  controllers: [OrganisationsController],
})
export class OrganisationsModule {}
