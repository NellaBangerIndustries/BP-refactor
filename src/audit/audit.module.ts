import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { AuditController } from './audit.controller.js';

@Module({
  imports: [DbModule],
  controllers: [AuditController],
})
export class AuditModule {}
