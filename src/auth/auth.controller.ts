import {
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { CurrentSession, CurrentUser, Public, type SessionRecord, SignInService } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Connecte, SuperAdmin } from './acces.policy.js';
import type { Compte } from './compte.js';
import { ComptesService } from './comptes.service.js';
import { IdentifiantsService } from './identifiants.service.js';
import { LimiteurConnexion } from './limiteur-connexion.js';
import { NouveauMotDePasseSchema } from './mot-de-passe.js';
import { decrireNavigateur } from './navigateur.js';
import { EmailSchema } from '../commun/schemas.js';
import { PgSessionStore } from './session.store.js';

const QUINZE_MINUTES = 15 * 60 * 1000;

const ConnexionSchema = z.object({
  email: z.string().trim().min(3).max(320),
  motDePasse: z.string().min(1).max(1000),
  /** Obligatoire seulement si le même e-mail ouvre plusieurs espaces. */
  espace: z.string().max(64).optional(),
});

const OrganisationActiveSchema = z.object({
  organisationId: z.uuid().nullable(),
});

const JetonSchema = z.string().regex(/^[\w-]{43}$/, 'Lien incomplet.');
const OubliSchema = z.object({ email: EmailSchema }).strict();
const ReinitialisationSchema = z.object({ jeton: JetonSchema, motDePasse: NouveauMotDePasseSchema }).strict();
const ConfirmationSchema = z.object({ jeton: JetonSchema }).strict();

@Controller('auth')
export class AuthController {
  constructor(
    private readonly comptes: ComptesService,
    private readonly signIn: SignInService,
    private readonly sessions: PgSessionStore,
    private readonly identifiants: IdentifiantsService,
    private readonly limiteur: LimiteurConnexion,
  ) {}

  @Public()
  // Contre les essais de mots de passe en série : 10 tentatives par adresse IP et par quart d'heure.
  @Throttle({ default: { limit: 10, ttl: QUINZE_MINUTES } })
  @Post('connexion')
  @HttpCode(200)
  async connexion(
    @Body({ schema: ConnexionSchema }) body: z.infer<typeof ConnexionSchema>,
    @Headers('user-agent') agent: string | undefined,
  ) {
    this.limiteur.verifier(body.email);
    const resultat = await this.comptes.verifierConnexion(body.email, body.motDePasse, body.espace);
    if (resultat.statut === 'invalide') {
      this.limiteur.echec(body.email);
      throw new UnauthorizedException('E-mail ou mot de passe incorrect.');
    }
    this.limiteur.reussite(body.email);
    if (resultat.statut === 'choix') {
      throw new ConflictException({ message: 'Choisissez l’espace dans lequel vous connecter.', espaces: resultat.espaces });
    }
    // Pose le cookie de session, supprime la session précédente de ce navigateur, refuse un autre site.
    await this.signIn.signIn(resultat.identifiant, { method: 'password', metadata: { navigateur: decrireNavigateur(agent) } });
    return { connecte: true };
  }

  @Public()
  @Post('deconnexion')
  @HttpCode(204)
  async deconnexion(): Promise<void> {
    await this.signIn.signOut();
  }

  /** Même réponse que l'adresse soit connue ou non. */
  @Public()
  @Throttle({ default: { limit: 5, ttl: QUINZE_MINUTES } })
  @Post('mot-de-passe-oublie')
  @HttpCode(202)
  motDePasseOublie(@Body({ schema: OubliSchema }) body: z.infer<typeof OubliSchema>) {
    this.identifiants.demanderReinitialisation(body.email);
    return { message: 'Si un compte existe pour cette adresse, un e-mail vient de lui être envoyé.' };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: QUINZE_MINUTES } })
  @Post('reinitialiser')
  @HttpCode(204)
  async reinitialiser(@Body({ schema: ReinitialisationSchema }) body: z.infer<typeof ReinitialisationSchema>): Promise<void> {
    await this.identifiants.reinitialiser(body.jeton, body.motDePasse);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: QUINZE_MINUTES } })
  @Post('confirmer-email')
  @HttpCode(204)
  async confirmerEmail(@Body({ schema: ConfirmationSchema }) body: z.infer<typeof ConfirmationSchema>): Promise<void> {
    await this.identifiants.confirmerEmail(body.jeton);
  }

  @Connecte()
  @Get('moi')
  moi(@CurrentUser() compte: Compte) {
    return compte;
  }

  /** Le super administrateur choisit l'établissement dans lequel il travaille (ou aucun). */
  @SuperAdmin()
  @Post('organisation-active')
  @HttpCode(200)
  async organisationActive(
    @CurrentUser() compte: Compte,
    @CurrentSession() session: SessionRecord,
    @Body({ schema: OrganisationActiveSchema }) body: z.infer<typeof OrganisationActiveSchema>,
  ) {
    let organisation: { id: string; nom: string } | null = null;
    if (body.organisationId) {
      organisation = await this.comptes.organisation(body.organisationId, compte.id);
      if (!organisation) throw new NotFoundException('Établissement introuvable.');
    }
    if (!(await this.sessions.changerOrganisationActive(session.id, organisation?.id ?? null))) {
      throw new UnauthorizedException('Session expirée.');
    }
    return { organisation };
  }
}
