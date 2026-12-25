import { Logger, ServiceUnavailableException } from '@nestjs/common';

export interface OptionsClientJson {
  base: string;
  /** Nom du service dans les messages, ex. « Le calendrier scolaire officiel ». */
  nom: string;
  delaiMs: number;
  tailleCache: number;
}

const DUREE_CACHE_MS = 24 * 3600_000;

/** GET JSON vers un service public : délai maximal, cache de 24 h, et un 503 clair en cas de panne. */
export class ClientJson {
  private readonly logger = new Logger(ClientJson.name);
  private readonly cache = new Map<string, { expire: number; valeur: unknown }>();

  constructor(private readonly options: OptionsClientJson) {}

  /** null si la ressource n'existe pas (404). */
  async lire(chemin: string): Promise<unknown> {
    const enCache = this.cache.get(chemin);
    if (enCache && enCache.expire > Date.now()) return enCache.valeur;
    const { base, nom, delaiMs, tailleCache } = this.options;

    let valeur: unknown;
    try {
      const reponse = await fetch(`${base}${chemin}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(delaiMs) });
      if (reponse.status === 404) return null;
      if (!reponse.ok) throw new Error(`réponse ${reponse.status}`);
      valeur = await reponse.json();
    } catch (erreur) {
      this.logger.warn(`${nom} : ${String(erreur)} pour ${chemin}`);
      throw new ServiceUnavailableException(`${nom} ne répond pas. Réessayez dans un instant.`);
    }
    // Plein : la plus ancienne entrée sort (une Map garde l'ordre d'insertion).
    this.cache.delete(chemin);
    if (this.cache.size >= tailleCache) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(chemin, { expire: Date.now() + DUREE_CACHE_MS, valeur });
    return valeur;
  }
}
