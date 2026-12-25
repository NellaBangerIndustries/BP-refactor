import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DbModule } from '../db/db.module.js';
import { EspaceModule } from '../espace/espace.module.js';
import { ProfilController } from './profil.controller.js';
import { ProfilService } from './profil.service.js';

@Module({ imports: [DbModule, AuthModule, EspaceModule], controllers: [ProfilController], providers: [ProfilService] })
export class ProfilModule {}
