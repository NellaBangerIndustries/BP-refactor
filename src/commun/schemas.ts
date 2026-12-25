import { z } from 'zod';

/** Schémas de validation partagés par les contrôleurs. */
export const IdSchema = z.uuid();
export const NomSqlSchema = z.string().regex(/^[a-z_][a-z0-9_]*$/);
export const SensSchema = z.enum(['asc', 'desc']).default('asc');
export const LimiteSchema = z.coerce.number().int().min(1).max(200).default(50);
export const DecalageSchema = z.coerce.number().int().min(0).max(10_000_000).default(0);
export const EmailSchema = z.string().trim().pipe(z.email().max(320));

const ValeursSchema = z.record(NomSqlSchema, z.string().max(100_000).nullable());
export const InsertionSchema = z.object({ valeurs: ValeursSchema }).strict();
export const ModificationSchema = z.object({ cle: ValeursSchema, valeurs: ValeursSchema }).strict();
export const SuppressionSchema = z.object({ cle: ValeursSchema }).strict();
export type Insertion = z.infer<typeof InsertionSchema>;
export type Modification = z.infer<typeof ModificationSchema>;
export type Suppression = z.infer<typeof SuppressionSchema>;
