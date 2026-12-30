import { z } from 'zod';
import { EmailSchema, IdSchema } from '../commun/schemas.js';

/** Texte facultatif : vide ou absent devient NULL. */
const texte = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const obligatoire = (max: number) => z.string().trim().min(1).max(max);
const DateSchema = z.iso.date();

const Adresse = z.object({ ligne1: texte(200), ligne2: texte(200), codePostal: texte(12), ville: texte(200) }).strict();
const contact = { naissance: DateSchema.nullish().transform((v) => v ?? null), email: EmailSchema.nullish().transform((v) => v ?? null), telephone: texte(40) };

/** Une personne déjà enregistrée, ou une nouvelle ; `homonyme` : « même nom, mais quelqu'un d'autre ». */
const PersonneSchema = z.union([
  z.object({ id: IdSchema, ...contact }).strict(),
  z.object({
    nom: obligatoire(200), prenom: obligatoire(200), ...contact,
    civilite: z.enum(['M', 'Mme', 'Mx']).nullish().transform((v) => v ?? null),
    sexe: z.enum(['F', 'M', 'X']).nullish().transform((v) => v ?? null),
    homonyme: z.boolean().default(false),
  }).strict(),
]);
export type Personne = z.infer<typeof PersonneSchema>;

const FamilleSchema = z.union([
  z.object({ id: IdSchema, role: z.enum(['enfant', 'autre']).default('enfant') }).strict(),
  z.object({
    adresse: Adresse,
    communeId: IdSchema.nullish().transform((v) => v ?? null),
    responsables: z.array(z.object({ personne: PersonneSchema, lien: texte(50), adresse: Adresse.nullish() }).strict()).max(2),
    payeur: z.number().int().min(0).max(1).default(0),
  }).strict(),
]);

export const NouvelleInscriptionSchema = z.object({
  anneeId: IdSchema,
  dateInscription: DateSchema,
  siteId: IdSchema.nullish().transform((v) => v ?? null),
  cursusId: IdSchema.nullish().transform((v) => v ?? null),
  eleve: PersonneSchema,
  famille: FamilleSchema,
  cours: z.array(z.object({ id: IdSchema, depasser: z.boolean().default(false) }).strict()).max(30),
}).strict();
export type NouvelleInscription = z.infer<typeof NouvelleInscriptionSchema>;

export const HomonymesSchema = { nom: obligatoire(200), prenom: obligatoire(200), naissance: DateSchema.optional() };
