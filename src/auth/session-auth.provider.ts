import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, SessionCookieProvider, type SessionRecord } from '@nestjs/authentication';
import { type Compte, decoderIdentifiant } from './compte.js';
import { ComptesService } from './comptes.service.js';

/** Authentifie chaque requête par le cookie de session, et recharge le compte (désactivé = déconnecté). */
@Injectable()
export class SessionAuth extends SessionCookieProvider<Compte> {
  constructor(
    private readonly comptes: ComptesService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  protected async validate(session: SessionRecord): Promise<Compte | null> {
    const identifiant = decoderIdentifiant(session.userId);
    if (!identifiant) return null;
    return this.comptes.charger(identifiant, session.extra?.organisationActiveId ?? null);
  }
}
