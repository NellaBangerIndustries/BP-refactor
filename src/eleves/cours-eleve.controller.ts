import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { contexte, Permission } from '../auth/acces.policy.js';
import type { Compte } from '../auth/compte.js';
import { IdSchema } from '../commun/schemas.js';
import { CoursEleveService } from './cours-eleve.service.js';

const AjoutSchema = z.object({ coursId: z.uuid(), depasser: z.boolean().default(false) }).strict();

/** Cours d'un élève, depuis sa fiche : voir (personnes.lire), ajouter et retirer (inscriptions.gerer). */
@Controller('eleves/:id/cours')
export class CoursEleveController {
  constructor(private readonly cours: CoursEleveService) {}

  @Permission('personnes.lire')
  @Get()
  lire(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string, @Query('annee', { schema: IdSchema.optional() }) annee?: string) {
    return this.cours.lire(contexte(compte), id, annee);
  }

  @Permission('inscriptions.gerer')
  @Post()
  ajouter(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string, @Body({ schema: AjoutSchema }) body: z.infer<typeof AjoutSchema>) {
    return this.cours.ajouter(contexte(compte), id, body.coursId, body.depasser);
  }

  @Permission('inscriptions.gerer')
  @Delete(':inscriptionCoursId')
  retirer(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string, @Param('inscriptionCoursId', { schema: IdSchema }) ic: string) {
    return this.cours.retirer(contexte(compte), id, ic);
  }
}

/** Places d'un cours : consulté avant d'inscrire un élève depuis la fiche du cours ou de l'inscription. */
@Controller('cours/:id/places')
export class PlacesCoursController {
  constructor(private readonly cours: CoursEleveService) {}

  @Permission('inscriptions.gerer')
  @Get()
  lire(@CurrentUser() compte: Compte, @Param('id', { schema: IdSchema }) id: string) {
    return this.cours.places(contexte(compte), id);
  }
}
