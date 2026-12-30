import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { RechercheController } from './recherche.controller.js';

@Module({ imports: [DbModule], controllers: [RechercheController] })
export class RechercheModule {}
