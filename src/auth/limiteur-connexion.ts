import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

const FENETRE_MS = 15 * 60_000;
export const ECHECS_MAX = 10;
const TAILLE_MAX = 10_000;

/**
 * Freine les essais sur un même e-mail, même venus de nombreuses adresses IP (la limite par IP
 * est dans le contrôleur). S'applique aussi aux e-mails inconnus : la réponse ne révèle rien.
 * En mémoire : avec plusieurs instances de l'API, il faudra un stockage partagé.
 */
@Injectable()
export class LimiteurConnexion {
  private readonly echecs = new Map<string, { nombre: number; fin: number }>();

  verifier(email: string): void {
    const e = this.echecs.get(this.cle(email));
    if (e && e.fin > Date.now() && e.nombre >= ECHECS_MAX) {
      throw new HttpException('Trop de tentatives pour cet e-mail. Réessayez dans quelques minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  echec(email: string): void {
    const maintenant = Date.now();
    const cle = this.cle(email);
    const e = this.echecs.get(cle);
    if (e && e.fin > maintenant) {
      e.nombre++;
      return;
    }
    if (this.echecs.size >= TAILLE_MAX) for (const [k, v] of this.echecs) if (v.fin <= maintenant) this.echecs.delete(k);
    if (this.echecs.size >= TAILLE_MAX) this.echecs.delete(this.echecs.keys().next().value!);
    this.echecs.set(cle, { nombre: 1, fin: maintenant + FENETRE_MS });
  }

  reussite(email: string): void {
    this.echecs.delete(this.cle(email));
  }

  private cle(email: string): string {
    return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
  }
}
