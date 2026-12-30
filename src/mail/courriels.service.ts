import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { html, Mailer } from '@nestjs/mail';

type Page = 'reinitialiser' | 'confirmer-email' | 'connexion' | 'mot-de-passe-oublie';

export interface AbsenceSignalee { date: string; heure: string; cours: string }

const jourLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Tous les e-mails de l'application. Aucun ne contient de mot de passe ; seul celui d'absence parle d'un élève (prénom, cours, heure). */
@Injectable()
export class CourrielsService {
  private readonly base: string;
  /** Faux sans SMTP_URL : les messages sont des fichiers, personne ne les reçoit. */
  readonly reel: boolean;

  constructor(
    private readonly mailer: Mailer,
    config: ConfigService,
  ) {
    this.reel = Boolean(config.get<string>('SMTP_URL'));
    this.base = (config.get<string>('APP_URL') || `http://localhost:${config.get('PORT') ?? 3000}`).replace(/\/+$/, '');
  }

  reinitialisation(a: string, espace: string, jeton: string) {
    return this.envoyer(a, 'Choisir un nouveau mot de passe', [
      `Une demande de nouveau mot de passe a été faite pour votre compte « ${espace} ».`,
      'Ce lien fonctionne une seule fois, pendant une heure. Si vous n’avez rien demandé, ignorez ce message : votre mot de passe ne change pas.',
    ], { texte: 'Choisir un nouveau mot de passe', url: this.lien('reinitialiser', jeton) });
  }

  invitation(a: string, espace: string, jeton: string) {
    return this.envoyer(a, `Votre accès à ${espace}`, [
      `Un compte a été créé pour vous dans « ${espace} ».`,
      'Choisissez votre mot de passe avec ce lien. Il fonctionne une seule fois, pendant trois jours.',
    ], { texte: 'Choisir mon mot de passe', url: this.lien('reinitialiser', jeton) });
  }

  confirmationAdresse(a: string, espace: string, jeton: string) {
    return this.envoyer(a, 'Confirmer votre nouvelle adresse e-mail', [
      `Cette adresse doit servir à se connecter au compte « ${espace} ».`,
      'Confirmez-la dans les 24 heures. Si vous n’avez rien demandé, ignorez ce message.',
    ], { texte: 'Confirmer cette adresse', url: this.lien('confirmer-email', jeton) });
  }

  /** Le mot de passe de la plateforme ouvre tous les établissements : il ne se change pas par e-mail. */
  plateforme(a: string) {
    return this.envoyer(a, 'Mot de passe de la plateforme', [
      'Une demande de nouveau mot de passe a été faite pour votre compte super administrateur.',
      'Par sécurité, ce compte ne se réinitialise pas par e-mail, mais sur le serveur, avec la commande « pnpm admin:creer --email … --reinitialiser ».',
    ]);
  }

  alerte(a: string, evenement: 'mot_de_passe' | 'email') {
    return this.envoyer(a, evenement === 'email' ? 'Votre adresse de connexion a changé' : 'Votre mot de passe a changé', [
      evenement === 'email' ? 'L’adresse e-mail de votre compte vient d’être remplacée.' : 'Le mot de passe de votre compte vient d’être modifié.',
      'Si ce n’est pas vous, prévenez tout de suite l’administration de votre établissement.',
    ]);
  }

  /** Absences validées par le secrétariat. Jamais de motif : il peut être médical. */
  absences(a: string, m: { prenom: string; absences: AbsenceSignalee[]; etablissement: string; telephone: string | null; email: string | null }) {
    const contact = [m.telephone && `au ${m.telephone}`, m.email && `à ${m.email}`].filter(Boolean).join(' ou ');
    const pluriel = m.absences.length > 1;
    return this.envoyer(a, `${pluriel ? 'Absences' : 'Absence'} de ${m.prenom}`, [
      `Bonjour, ${m.prenom} a été noté(e) absent(e) à ${m.etablissement} :`,
      ...m.absences.map((x) => `• ${jourLong.format(new Date(`${x.date}T00:00:00Z`))} à ${x.heure.replace(':', 'h')}, ${x.cours}`),
      `Pour justifier ${pluriel ? 'ces absences' : 'cette absence'} ou signaler une erreur, contactez le secrétariat${contact ? ` ${contact}` : ''}.`,
    ], undefined, m.email ?? undefined);
  }

  /** Le jeton est après le # : ni les journaux du serveur ni l'en-tête Referer ne le voient. */
  private lien(page: Page, jeton: string) {
    return `${this.base}/${page}#jeton=${jeton}`;
  }

  private envoyer(to: string, subject: string, paragraphes: string[], action?: { texte: string; url: string }, replyTo?: string) {
    return this.mailer.send({
      to,
      ...(replyTo ? { replyTo } : {}),
      subject,
      html: html`<!DOCTYPE html>
<html lang="fr"><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,sans-serif;color:#1b2333;line-height:1.5">
<div style="max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border-radius:12px">
<h1 style="font-size:20px;margin:0 0 16px">${subject}</h1>
${paragraphes.map((p) => html`<p style="margin:0 0 16px">${p}</p>`)}
${action ? html`<p style="margin:24px 0"><a href="${action.url}" style="display:inline-block;padding:12px 20px;background:#0f5c5c;color:#ffffff;border-radius:8px;text-decoration:none">${action.texte}</a></p><p style="font-size:13px;color:#525c6f;word-break:break-all">Lien complet : ${action.url}</p>` : ''}
</div></body></html>`,
    });
  }
}
