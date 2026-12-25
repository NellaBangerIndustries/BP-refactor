import { Module } from '@nestjs/common';
import { OrganisationDb } from './organisation-db.service.js';

/** À importer dans chaque module métier qui accède aux données d'un établissement. */
@Module({
  providers: [OrganisationDb],
  exports: [OrganisationDb],
})
export class DbModule {}
