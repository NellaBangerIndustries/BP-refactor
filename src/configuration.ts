import { z } from 'zod';

const vide = (v: unknown) => (v === '' ? undefined : v);

/** Variables d'environnement, vérifiées au démarrage : une erreur de réglage se voit tout de suite. */
export const ConfigurationSchema = z
  .object({
    NODE_ENV: z.string().default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string().min(1),
    /** Adresse publique : les liens des e-mails en partent, jamais de l'en-tête Host (falsifiable). */
    APP_URL: z.preprocess(vide, z.url().optional()),
    /** Nombre de proxys de confiance devant l'API : sans lui, tous les visiteurs partagent une même adresse IP. */
    TRUST_PROXY: z.preprocess(vide, z.coerce.number().int().min(0).max(10).default(0)),
    SMTP_URL: z.preprocess(vide, z.string().regex(/^smtps?:\/\//).optional()),
    MAIL_FROM: z.preprocess(vide, z.string().default('Scolarité <ne-pas-repondre@localhost.test>')),
  })
  .loose()
  .superRefine((c, ctx) => {
    if (c.NODE_ENV !== 'production') return;
    for (const nom of ['APP_URL', 'SMTP_URL'] as const) {
      if (!c[nom]) ctx.addIssue({ code: 'custom', path: [nom], message: 'obligatoire en production (e-mails de mot de passe)' });
    }
    if (c.APP_URL && !c.APP_URL.startsWith('https://')) ctx.addIssue({ code: 'custom', path: ['APP_URL'], message: 'doit commencer par https:// en production' });
  });

export function validerConfiguration(brute: Record<string, unknown>) {
  const r = ConfigurationSchema.safeParse(brute);
  if (r.success) return r.data;
  // Le nom des variables et la règle, jamais leur valeur (secrets).
  throw new Error(`Configuration invalide : ${r.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`).join(' ; ')}`);
}
