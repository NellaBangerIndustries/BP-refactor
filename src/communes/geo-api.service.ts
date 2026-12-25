import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { ClientJson } from '../commun/client-json.js';

/** Une commune associée à UN code postal (une commune peut en avoir plusieurs). */
export interface CommuneOfficielle {
  nom: string;
  codeInsee: string;
  codePostal: string;
  departement: string | null;
}

const CommuneGeoSchema = z.object({
  nom: z.string(),
  code: z.string(),
  codesPostaux: z.array(z.string()).default([]),
  departement: z.object({ code: z.string(), nom: z.string() }).optional(),
});
type CommuneGeo = z.infer<typeof CommuneGeoSchema>;

/** Assez pour tous les codes postaux de Paris (21) et quelques homonymes. */
const RESULTATS_MAX = 40;

/**
 * Référentiel officiel des communes : API Découpage administratif (API Géo, DINUM),
 * https://geo.api.gouv.fr — gratuite, sans clé, limitée à 50 appels/s par adresse IP.
 * Les réponses sont gardées 24 h en mémoire (le découpage change une fois par an).
 */
@Injectable()
export class GeoApiService {
  private readonly client: ClientJson;

  constructor(config: ConfigService) {
    this.client = new ClientJson({
      base: config.get<string>('GEO_API_URL') || 'https://geo.api.gouv.fr',
      nom: 'Le service officiel des communes',
      delaiMs: 5_000,
      tailleCache: 1_000,
    });
  }

  /** Recherche par code postal (5 chiffres) ou par nom ; les plus peuplées d'abord. */
  async rechercher(texte: string): Promise<CommuneOfficielle[]> {
    // L'API ne connaît pas les abréviations : « St-Denis » → « Saint-Denis », « Ste » → « Sainte ».
    const q = texte.trim().replace(/\bst(e?)[\s.-]+/gi, 'Saint$1-');
    const champs = 'fields=nom,code,codesPostaux,departement';
    if (/^\d{5}$/.test(q)) {
      const communes = z.array(CommuneGeoSchema).parse(await this.client.lire(`/communes?codePostal=${q}&${champs}`));
      return communes.flatMap((c) => this.parCodePostal(c).filter((x) => x.codePostal === q)).slice(0, RESULTATS_MAX);
    }
    const communes = z
      .array(CommuneGeoSchema)
      .parse(await this.client.lire(`/communes?nom=${encodeURIComponent(q)}&${champs}&boost=population&limit=10`));
    return communes.flatMap((c) => this.parCodePostal(c)).slice(0, RESULTATS_MAX);
  }

  /** La commune de ce code INSEE, si ce code postal est bien le sien ; sinon null. */
  async verifier(codeInsee: string, codePostal: string): Promise<CommuneOfficielle | null> {
    const brut = await this.client.lire(`/communes/${encodeURIComponent(codeInsee)}?fields=nom,code,codesPostaux,departement`);
    if (brut === null) return null;
    return this.parCodePostal(CommuneGeoSchema.parse(brut)).find((c) => c.codePostal === codePostal) ?? null;
  }

  private parCodePostal(c: CommuneGeo): CommuneOfficielle[] {
    return c.codesPostaux.map((codePostal) => ({
      nom: c.nom,
      codeInsee: c.code,
      codePostal,
      departement: c.departement ? `${c.departement.nom} (${c.departement.code})` : null,
    }));
  }
}
