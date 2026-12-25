import { Body, Controller, Delete, Get, Header, HttpCode, Patch, Post } from '@nestjs/common';
import { CurrentSession, CurrentUser, type SessionRecord } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Connecte } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { IdentifiantsService } from '../auth/identifiants.service.js';
import { NouveauMotDePasseSchema } from '../auth/mot-de-passe.js';
import { EmailSchema } from '../commun/schemas.js';
import { ProfilService } from './profil.service.js';

const texte = (max: number) => z.string().trim().max(max).nullable();
const telephone = z.string().trim().regex(/^(\+?[0-9 ().-]{6,20})?$/, 'Numéro de téléphone invalide.').nullable();
const CoordonneesSchema = z
  .object({
    email: z.union([EmailSchema, z.literal('')]).nullable(), telephone_mobile: telephone, telephone_fixe: telephone,
    adresse_ligne1: texte(200), adresse_ligne2: texte(200), code_postal: texte(12), ville: texte(200),
  })
  .partial().strict()
  .refine((v) => Object.keys(v).length > 0, 'Aucun champ à modifier.');
const NomSchema = z.object({ nom: z.string().trim().min(1).max(200) }).strict();
const MotDePasseSchema = z.object({ actuel: z.string().min(1).max(1000), nouveau: NouveauMotDePasseSchema }).strict();
const AdresseSchema = z.object({ actuel: z.string().min(1).max(1000), email: EmailSchema }).strict();
// Une session volée ne doit pas permettre de deviner le mot de passe actuel.
const ESSAIS = { default: { limit: 10, ttl: 15 * 60_000 } };

/** Son propre compte, et rien d'autre : aucune route ne reçoit d'identifiant. */
@Controller('profil')
export class ProfilController {
  constructor(
    private readonly profil: ProfilService,
    private readonly identifiants: IdentifiantsService,
  ) {}

  @Connecte()
  @Get()
  lire(@CurrentUser() compte: Compte) {
    return this.profil.lire(compte);
  }

  @Connecte()
  @Patch('nom')
  @HttpCode(204)
  modifierNom(@CurrentUser() compte: Compte, @Body({ schema: NomSchema }) body: z.infer<typeof NomSchema>): Promise<void> {
    return this.profil.modifierNom(compte, body.nom);
  }

  @Connecte()
  @Patch('coordonnees')
  @HttpCode(204)
  modifierCoordonnees(@CurrentUser() compte: Compte, @Body({ schema: CoordonneesSchema }) body: z.infer<typeof CoordonneesSchema>): Promise<void> {
    return this.profil.modifierCoordonnees(compte, body);
  }

  @Connecte()
  @Throttle(ESSAIS)
  @Post('mot-de-passe')
  @HttpCode(204)
  changerMotDePasse(
    @CurrentUser() compte: Compte,
    @CurrentSession() session: SessionRecord,
    @Body({ schema: MotDePasseSchema }) body: z.infer<typeof MotDePasseSchema>,
  ): Promise<void> {
    return this.identifiants.changerMotDePasse(compte, session.id, body.actuel, body.nouveau);
  }

  @Connecte()
  @Throttle(ESSAIS)
  @Post('email')
  @HttpCode(202)
  async changerEmail(@CurrentUser() compte: Compte, @Body({ schema: AdresseSchema }) body: z.infer<typeof AdresseSchema>) {
    await this.identifiants.demanderChangementEmail(compte, body.actuel, body.email);
    return { message: 'Un lien de confirmation a été envoyé à la nouvelle adresse.' };
  }

  @Connecte()
  @Get('appareils')
  appareils(@CurrentSession() session: SessionRecord) {
    return this.profil.appareils(session);
  }

  @Connecte()
  @Delete('appareils')
  @HttpCode(204)
  deconnecterAutres(@CurrentSession() session: SessionRecord): Promise<void> {
    return this.profil.deconnecterAutres(session);
  }

  @Connecte()
  @Get('export')
  @Header('Content-Disposition', 'attachment; filename="mes-donnees.json"')
  exporter(@CurrentUser() compte: Compte, @CurrentSession() session: SessionRecord) {
    return this.profil.exporter(compte, session);
  }
}
