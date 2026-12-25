import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { MESSAGES_CONTRAINTES } from './messages-contraintes.js';

interface ErreurPostgres {
  code: string;
  message?: string;
  detail?: string;
  constraint?: string;
  column?: string;
  table?: string;
}

/** Erreur PostgreSQL, directe (pg) ou enveloppée par Drizzle (`cause`). */
export function codePostgres(err: unknown): ErreurPostgres | null {
  for (let e: unknown = err, i = 0; e && typeof e === 'object' && i < 3; e = (e as { cause?: unknown }).cause, i++) {
    const { code, message, detail, constraint, column, table } = e as Record<string, unknown>;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
      const texte = (v: unknown) => (typeof v === 'string' ? v : undefined);
      return { code, message: texte(message), detail: texte(detail), constraint: texte(constraint), column: texte(column), table: texte(table) };
    }
  }
  return null;
}

/**
 * Colonnes en cause dans une erreur d'unicité. Le détail « Key (a, b)=(…) » est absent sur une table
 * sous RLS (PostgreSQL ne divulgue pas la valeur) : on lit alors le nom de la contrainte,
 * ex. annee_scolaire_organisation_id_libelle_key ou eleve_numero_uq.
 */
function colonnesEnDoublon(pg: ErreurPostgres): string {
  const duDetail = pg.detail?.match(/\(([a-z0-9_, ]+)\)=\(/)?.[1].split(', ');
  const colonnes = duDetail ?? [
    (pg.constraint ?? '')
      .replace(pg.table ? `${pg.table}_` : '', '')
      .replace(/_(key|uq|idx)$/, '')
      .replace(/^organisation_id_/, ''),
  ];
  const utiles = colonnes.filter((c) => c && c !== 'organisation_id');
  return utiles.length ? ` (${utiles.join(', ')})` : '';
}

/**
 * Traduit les refus de la base (contraintes, RLS, règles métier) en réponses HTTP claires plutôt
 * qu'en 500. Les messages citent la colonne ou la règle en cause : utiles pour corriger la saisie,
 * sans rien révéler d'autre que la structure, déjà connue de l'interface.
 */
export function versHttp(err: unknown): HttpException | null {
  const pg = codePostgres(err);
  if (!pg) return null;
  // Contrainte connue : message rédigé pour l'utilisateur (doublon et chevauchement : 409, sinon 400).
  const connu = pg.constraint ? MESSAGES_CONTRAINTES[pg.constraint] : undefined;
  if (connu && ['23505', '23P01'].includes(pg.code)) return new ConflictException(connu);
  if (connu && pg.code === '23514') return new BadRequestException(connu);
  switch (pg.code) {
    case '23505':
      return new ConflictException(`Cette valeur existe déjà${colonnesEnDoublon(pg)}.`);
    case '23P01':
      return new ConflictException('Chevauchement : la période ou le créneau recouvre un enregistrement existant.');
    case '23503':
      // Suppression d'une fiche encore utilisée, ou référence à une fiche inexistante.
      // (le détail manque sous RLS ; le message, lui, dit « update or delete on table … »)
      return /\bdelete\b/i.test(pg.message ?? '')
        ? new ConflictException(`Suppression impossible : cette fiche est encore utilisée${pg.table ? ` (${pg.table})` : ''}.`)
        : new BadRequestException('Référence à un enregistrement inexistant.');
    case '23502':
      return new BadRequestException(pg.column ? `Le champ « ${pg.column} » est obligatoire.` : 'Champ obligatoire manquant.');
    case '23514':
      return new BadRequestException(pg.constraint ? `Valeur refusée par la règle « ${pg.constraint} ».` : 'Valeur refusée par la base.');
    case '22P02':
    case '22007':
    case '22008':
    case '22003':
      // Format invalide (date, nombre, uuid…) : le message de PostgreSQL cite la valeur saisie.
      return new BadRequestException(pg.message ?? 'Format invalide.');
    case '42501':
      return new ForbiddenException('Accès refusé par la base.');
    case 'P0001':
      // Règles métier écrites en SQL (factures émises…) : leur message est fait pour l'utilisateur.
      return new BadRequestException(pg.message ?? 'Opération refusée.');
    default:
      return null;
  }
}

@Catch()
export class ErreursBaseFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost) {
    super.catch(exception instanceof HttpException ? exception : (versHttp(exception) ?? exception), host);
  }
}
