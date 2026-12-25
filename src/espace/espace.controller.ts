import { Controller, ForbiddenException, Get, NotFoundException } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Connecte, contexte } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { EspaceService } from './espace.service.js';

/**
 * Espace élève : le compte connecté, lié à une personne qui est élève, ne lit que ses
 * propres informations (cours, prochaines séances, absences, prêts, emprunts).
 */
@Controller('espace')
export class EspaceController {
  constructor(private readonly espace: EspaceService) {}

  @Connecte()
  @Get()
  async lire(@CurrentUser() compte: Compte) {
    if (compte.type !== 'utilisateur' || !compte.personneId) {
      throw new ForbiddenException('Ce compte n’est lié à aucune personne : il n’a pas d’espace élève.');
    }
    const espace = await this.espace.lire(contexte(compte), compte.personneId);
    if (!espace) throw new NotFoundException('Aucune fiche élève n’est liée à ce compte.');
    return espace;
  }
}
